// HDR -> SDR conversion for captured frames.
//
// An iPhone clip is HLG (or PQ) in BT.2020. Saving its pixels as-is, which is
// what ffmpeg does by default, gives an image whose brightness curve and colour
// primaries only make sense on an HDR display, so any ordinary viewer or editor
// shows it blown out and washed. This converts to what an editor expects:
// sRGB / Rec.709 primaries, with highlights rolled off instead of clipped.
//
// HLG is built to look right on an SDR screen without conversion: its signal is
// read as a BT.2020 picture with an ordinary gamma, so only the primaries need
// converting. PQ has no such fallback, so it gets a proper tone map: undo the
// curve -> light relative to diffuse white -> roll the highlights off on
// luminance (hue holds) -> primaries -> sRGB curve.

const PQ_M1 = 2610 / 16384;
const PQ_M2 = (2523 / 4096) * 128;
const PQ_C1 = 3424 / 4096;
const PQ_C2 = (2413 / 4096) * 32;
const PQ_C3 = (2392 / 4096) * 32;

const DIFFUSE_WHITE_NITS = 203; // BT.2408 reference white for both HLG and PQ
const KNEE = 0.85;

// Linear-light matrices into BT.709 / sRGB primaries.
const M_2020 = [1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187];
const M_P3 = [1.2249, -0.2247, 0, -0.042, 1.0419, 0, -0.0197, -0.0786, 1.0979];
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];


function pqToNits(e) {
  const p = Math.pow(e, 1 / PQ_M2);
  return 10000 * Math.pow(Math.max(p - PQ_C1, 0) / (PQ_C2 - PQ_C3 * p), 1 / PQ_M1);
}

const shoulder = (y) => (y <= KNEE ? y : KNEE + (1 - KNEE) * (1 - Math.exp(-(y - KNEE) / (1 - KNEE))));

const SRGB_SIZE = 4096;
const SRGB = new Uint8Array(SRGB_SIZE + 1);
for (let i = 0; i <= SRGB_SIZE; i += 1) {
  const c = i / SRGB_SIZE;
  SRGB[i] = Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
}

function isHdrTransfer(t) {
  return t === "arib-std-b67" || t === "smpte2084";
}

// `src` is little-endian RGB48 (full range, still in the source's transfer curve
// and primaries). Returns packed 8-bit RGB.
function toSdr(src, pixels, { transfer, primaries }) {
  const pq = transfer === "smpte2084";
  const m = primaries === "bt2020" ? M_2020 : primaries === "smpte432" ? M_P3 : IDENTITY;

  // One lookup per 16-bit code; the per-pixel work is then just arithmetic.
  const lut = new Float32Array(65536);
  for (let i = 0; i < 65536; i += 1) {
    const e = i / 65535;
    lut[i] = pq ? pqToNits(e) / DIFFUSE_WHITE_NITS : e ** 2.4;
  }

  const out = Buffer.allocUnsafe(pixels * 3);
  for (let i = 0, o = 0; i < pixels * 6; i += 6, o += 3) {
    let r = lut[src[i] | (src[i + 1] << 8)];
    let g = lut[src[i + 2] | (src[i + 3] << 8)];
    let b = lut[src[i + 4] | (src[i + 5] << 8)];

    // Rec.2020 luminance weights.
    let y = 0.2627 * r + 0.678 * g + 0.0593 * b;
    if (y > KNEE) {
      const s = shoulder(y) / y;
      r *= s;
      g *= s;
      b *= s;
    }
    let R = m[0] * r + m[1] * g + m[2] * b;
    let G = m[3] * r + m[4] * g + m[5] * b;
    let B = m[6] * r + m[7] * g + m[8] * b;
    R = R < 0 ? 0 : R > 1 ? 1 : R;
    G = G < 0 ? 0 : G > 1 ? 1 : G;
    B = B < 0 ? 0 : B > 1 ? 1 : B;
    out[o] = SRGB[(R * SRGB_SIZE + 0.5) | 0];
    out[o + 1] = SRGB[(G * SRGB_SIZE + 0.5) | 0];
    out[o + 2] = SRGB[(B * SRGB_SIZE + 0.5) | 0];
  }
  return out;
}

module.exports = { toSdr, isHdrTransfer };
