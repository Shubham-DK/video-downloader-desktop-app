// Pure image-adjustment engine for the capture editor. No DOM: everything works
// on RGBA Uint8ClampedArrays, so it runs the same on the downscaled preview and
// on the full-resolution export.
//
// Pipeline per pixel:
//   1. sRGB -> linear, apply exposure and white balance there (that is where
//      light actually adds up)
//   2. back to sRGB, then reshape luma with one tone curve (blacks, shadows,
//      highlights, whites, contrast) and scale RGB by the luma ratio so hue holds
//   3. vibrance / saturation
//   4. optional unsharp mask

export const DEFAULTS = {
  exposure: 0, // stops, -3..3
  contrast: 0, // -100..100
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0, // -100 (cool) .. 100 (warm)
  tint: 0, // -100 (green) .. 100 (magenta)
  vibrance: 0,
  saturation: 0,
  sharpen: 0, // 0..100
};

// Video-levels (broadcast) limits in 8-bit: 16 is black, 235 is white.
export const LEGAL_LOW = 16;
export const LEGAL_HIGH = 235;

export const isNeutral = (p) => Object.keys(DEFAULTS).every((k) => !p[k]);

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const ENC_SIZE = 4096;
const TO_SRGB = new Float32Array(ENC_SIZE + 1);
for (let i = 0; i <= ENC_SIZE; i += 1) {
  const c = i / ENC_SIZE;
  TO_SRGB[i] = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}
const encode = (lin) => TO_SRGB[Math.min(ENC_SIZE, Math.max(0, (lin * ENC_SIZE + 0.5) | 0))];

export const TONE_SIZE = 1024;

// Luma in -> luma out, 0..1. Also what the on-screen curve graph draws.
export function toneCurve(p) {
  const lut = new Float32Array(TONE_SIZE + 1);
  const g = 2 ** ((p.contrast / 100) * 1.1);
  for (let i = 0; i <= TONE_SIZE; i += 1) {
    const x = i / TONE_SIZE;
    let y = x;
    y += 0.3 * (p.shadows / 100) * smooth(0, 0.15, x) * (1 - smooth(0.35, 0.7, x));
    y += 0.3 * (p.highlights / 100) * smooth(0.3, 0.65, x) * (1 - smooth(0.85, 1, x));
    y += 0.22 * (p.blacks / 100) * (1 - smooth(0, 0.3, x));
    y += 0.22 * (p.whites / 100) * smooth(0.7, 1, x);
    y = Math.min(1, Math.max(0, y));
    // S-curve around mid grey; g > 1 steepens the middle, g < 1 flattens it.
    y = y < 0.5 ? 0.5 * (2 * y) ** g : 1 - 0.5 * (2 * (1 - y)) ** g;
    lut[i] = y;
  }
  return lut;
}

// Pre-computed per-adjustment constants, so the pixel loop stays tight.
function prepare(p) {
  const gain = 2 ** p.exposure;
  const t = p.temperature / 100;
  const n = p.tint / 100;
  return {
    gain,
    // Warm: more red, less blue. Tint: magenta pulls green down.
    rm: gain * (1 + 0.25 * t),
    gm: gain * (1 - 0.18 * n),
    bm: gain * (1 - 0.25 * t),
    tone: toneCurve(p),
    sat: 1 + p.saturation / 100,
    vib: p.vibrance / 100,
    wb: p.temperature !== 0 || p.tint !== 0,
    // Fast path for stages that would change nothing.
    toneOn: !!(p.contrast || p.highlights || p.shadows || p.whites || p.blacks),
    colorOn: !!(p.vibrance || p.saturation),
  };
}

// Applies the adjustments in place to `data` (RGBA). width/height are needed
// only for sharpening.
export function applyAdjustments(data, width, height, params) {
  const p = { ...DEFAULTS, ...params };
  const k = prepare(p);
  const { tone, rm, gm, bm, sat, vib } = k;
  const tMax = TONE_SIZE;

  if (p.exposure || k.wb || k.toneOn || k.colorOn) {
    for (let i = 0; i < data.length; i += 4) {
      let r = encode(TO_LINEAR[data[i]] * rm);
      let g = encode(TO_LINEAR[data[i + 1]] * gm);
      let b = encode(TO_LINEAR[data[i + 2]] * bm);

      if (k.toneOn) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const li = Math.min(tMax, Math.max(0, (l * tMax + 0.5) | 0));
        const target = tone[li];
        // Additive near black (a ratio explodes there), multiplicative above.
        if (l < 0.02) {
          const d = target - l;
          r += d;
          g += d;
          b += d;
        } else {
          const s = target / l;
          r *= s;
          g *= s;
          b *= s;
        }
      }

      if (k.colorOn) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let s = sat;
        if (vib) {
          // Vibrance lifts muted colours more than ones that are already vivid.
          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          const chroma = mx > 0 ? (mx - mn) / mx : 0;
          s *= 1 + vib * (1 - chroma);
        }
        r = l + (r - l) * s;
        g = l + (g - l) * s;
        b = l + (b - l) * s;
      }

      data[i] = r * 255;
      data[i + 1] = g * 255;
      data[i + 2] = b * 255;
    }
  }

  if (p.sharpen > 0) unsharp(data, width, height, p.sharpen / 100);
  return data;
}

// Unsharp mask with a separable box blur. The radius follows the image size so
// the preview and the full-size export look alike.
function unsharp(data, w, h, amount) {
  const radius = Math.max(1, Math.min(6, Math.round(Math.max(w, h) / 1500)));
  const src = new Uint8ClampedArray(data);
  const tmp = new Uint16Array(w * h * 3);
  const win = radius * 2 + 1;

  // horizontal pass
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let x = -radius; x <= radius; x += 1) sum += src[(row + Math.min(w - 1, Math.max(0, x))) * 4 + c];
      for (let x = 0; x < w; x += 1) {
        tmp[(row + x) * 3 + c] = sum;
        const add = Math.min(w - 1, x + radius + 1);
        const rem = Math.max(0, x - radius);
        sum += src[(row + add) * 4 + c] - src[(row + rem) * 4 + c];
      }
    }
  }
  // vertical pass + mix
  const amt = amount * 1.5;
  for (let x = 0; x < w; x += 1) {
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let y = -radius; y <= radius; y += 1) sum += tmp[(Math.min(h - 1, Math.max(0, y)) * w + x) * 3 + c];
      for (let y = 0; y < h; y += 1) {
        const o = (y * w + x) * 4 + c;
        const blur = sum / (win * win);
        data[o] = src[o] + (src[o] - blur) * amt;
        const add = Math.min(h - 1, y + radius + 1);
        const rem = Math.max(0, y - radius);
        sum += tmp[(add * w + x) * 3 + c] - tmp[(rem * w + x) * 3 + c];
      }
    }
  }
}

// ---------- analysis ----------

// 256-bin histograms plus a few numbers worth showing next to them.
export function analyze(data) {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  let sum = 0;
  let lo = 0;
  let hi = 0;
  let below = 0;
  let above = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i];
    const G = data[i + 1];
    const B = data[i + 2];
    r[R] += 1;
    g[G] += 1;
    b[B] += 1;
    const l = (0.2126 * R + 0.7152 * G + 0.0722 * B + 0.5) | 0;
    luma[l] += 1;
    sum += l;
    if (l < LEGAL_LOW) below += 1;
    else if (l > LEGAL_HIGH) above += 1;
    if (R <= 2 && G <= 2 && B <= 2) lo += 1;
    if (R >= 253 || G >= 253 || B >= 253) hi += 1;
  }
  const percentile = (q) => {
    let acc = 0;
    const target = n * q;
    for (let i = 0; i < 256; i += 1) {
      acc += luma[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };
  return {
    r,
    g,
    b,
    luma,
    mean: sum / Math.max(1, n) / 255,
    clipLow: lo / Math.max(1, n),
    clipHigh: hi / Math.max(1, n),
    belowLegal: below / Math.max(1, n),
    aboveLegal: above / Math.max(1, n),
    p01: percentile(0.01),
    p50: percentile(0.5),
    p99: percentile(0.99),
  };
}

// Waveform: for each screen column, how many pixels sit at each brightness.
// mode "luma" gives one trace; "parade" gives R, G, B side by side.
// Returns { cols, rows, bins: Float32Array[] } with counts normalised to 0..1.
export function waveform(data, width, height, mode, cols = 240, rows = 128) {
  const planes = mode === "parade" ? 3 : 1;
  const colsPer = mode === "parade" ? Math.floor(cols / 3) : cols;
  const out = Array.from({ length: planes }, () => new Float32Array(colsPer * rows));
  const stepX = Math.max(1, Math.floor(width / (colsPer * 2)));
  const stepY = Math.max(1, Math.floor(height / 240));
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const o = (y * width + x) * 4;
      const col = Math.min(colsPer - 1, Math.floor((x / width) * colsPer));
      if (planes === 1) {
        const l = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
        out[0][Math.min(rows - 1, Math.floor((l / 256) * rows)) * colsPer + col] += 1;
      } else {
        for (let c = 0; c < 3; c += 1) {
          out[c][Math.min(rows - 1, Math.floor((data[o + c] / 256) * rows)) * colsPer + col] += 1;
        }
      }
    }
  }
  for (const plane of out) {
    let mx = 0;
    for (let i = 0; i < plane.length; i += 1) if (plane[i] > mx) mx = plane[i];
    // sqrt keeps faint traces visible next to dense ones.
    if (mx) for (let i = 0; i < plane.length; i += 1) plane[i] = Math.sqrt(plane[i] / mx);
  }
  return { cols: colsPer, rows, planes: out };
}

// Paints clipped pixels over `data`: crushed blacks blue, blown highlights red.
// With `legal`, flags luma outside the broadcast-safe 16-235 range instead.
export function paintClipping(data, legal = false) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (legal) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (l > LEGAL_HIGH) {
        data[i] = 255;
        data[i + 1] = 40;
        data[i + 2] = 40;
      } else if (l < LEGAL_LOW) {
        data[i] = 30;
        data[i + 1] = 110;
        data[i + 2] = 255;
      }
    } else if (r >= 253 || g >= 253 || b >= 253) {
      data[i] = 255;
      data[i + 1] = 40;
      data[i + 2] = 40;
    } else if (r <= 2 && g <= 2 && b <= 2) {
      data[i] = 30;
      data[i + 1] = 110;
      data[i + 2] = 255;
    }
  }
}

// ---------- presets ----------

// A reasonable one-click starting point from the picture's own histogram.
export function autoParams(stats) {
  const mid = Math.min(0.9, Math.max(0.05, stats.p50));
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const ev = Math.log2(lin(0.45) / lin(mid));
  const exposure = Math.max(-1.5, Math.min(1.5, ev * 0.7));
  const whites = stats.p99 < 0.97 ? Math.min(60, (0.97 - stats.p99) * 220) : 0;
  const blacks = stats.p01 > 0.03 ? -Math.min(60, (stats.p01 - 0.02) * 220) : 0;
  return {
    ...DEFAULTS,
    exposure: Math.round(exposure * 20) / 20,
    whites: Math.round(whites),
    blacks: Math.round(blacks),
    contrast: 8,
    vibrance: 12,
  };
}

export const PRESETS = [
  { id: "punchy", label: "Punchy", params: { contrast: 28, vibrance: 30, saturation: 8, highlights: -15, shadows: 15, sharpen: 25 } },
  { id: "soft", label: "Soft", params: { contrast: -18, highlights: -20, shadows: 25, saturation: -8, blacks: 12 } },
  { id: "moody", label: "Moody", params: { exposure: -0.3, contrast: 24, highlights: -30, shadows: -10, blacks: -20, saturation: -15, temperature: -12 } },
  { id: "warm", label: "Warm", params: { temperature: 28, tint: 6, vibrance: 14, contrast: 8 } },
  { id: "bw", label: "B&W", params: { saturation: -100, contrast: 22, sharpen: 20 } },
];
