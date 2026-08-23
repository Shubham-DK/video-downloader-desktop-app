// Pure crop geometry. The rect is always normalized (0..1 of the source frame)
// so one setting maps onto any video regardless of its resolution.
import { clamp } from "./utils";

export const RATIOS = {
  "16:9": 16 / 9,
  "4:3": 4 / 3,
  "3:2": 3 / 2,
  "1:1": 1,
  "4:5": 4 / 5,
  "2:3": 2 / 3,
  "9:16": 9 / 16,
  "21:9": 21 / 9,
};

export const CROP_OPTIONS = [
  { value: "off", label: "Off — full frame" },
  { value: "free", label: "Free — any shape" },
  { value: "16:9", label: "16:9 — widescreen" },
  { value: "4:3", label: "4:3 — classic" },
  { value: "3:2", label: "3:2 — photo" },
  { value: "1:1", label: "1:1 — square" },
  { value: "4:5", label: "4:5 — portrait post" },
  { value: "2:3", label: "2:3 — portrait photo" },
  { value: "9:16", label: "9:16 — vertical" },
  { value: "21:9", label: "21:9 — cinemascope" },
];

export const FULL_RECT = { x: 0, y: 0, w: 1, h: 1 };
export const MIN_CROP = 0.04;

// The ratio is expressed in output pixels but the rect lives in normalized frame
// units, so convert through the source dimensions.
export function normalizedRatio(mode, width, height) {
  const ratio = RATIOS[mode];
  if (!ratio || !width || !height) return null;
  return ratio * (height / width);
}

export function clampRect(r, nRatio) {
  let { w, h } = r;
  if (nRatio) {
    // Shrink uniformly so a locked ratio survives being pushed past the edge.
    const scale = Math.min(1, 1 / w, 1 / h);
    w *= scale;
    h *= scale;
  } else {
    w = Math.min(w, 1);
    h = Math.min(h, 1);
  }
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

export function resizeRect(base, handle, px, py, nRatio) {
  const movesLeft = handle.includes("w");
  const movesRight = handle.includes("e");
  const movesTop = handle.includes("n");
  const movesBottom = handle.includes("s");

  let left = base.x;
  let top = base.y;
  let right = base.x + base.w;
  let bottom = base.y + base.h;

  if (movesLeft) left = Math.min(px, right - MIN_CROP);
  if (movesRight) right = Math.max(px, left + MIN_CROP);
  if (movesTop) top = Math.min(py, bottom - MIN_CROP);
  if (movesBottom) bottom = Math.max(py, top + MIN_CROP);

  let w = right - left;
  let h = bottom - top;

  if (nRatio) {
    const horizontal = movesLeft || movesRight;
    const vertical = movesTop || movesBottom;
    if (horizontal && vertical) {
      // Corner drag: follow whichever axis the pointer pushed further.
      const fromW = { w, h: w / nRatio };
      const fromH = { w: h * nRatio, h };
      const pick = fromW.w * fromW.h >= fromH.w * fromH.h ? fromW : fromH;
      w = pick.w;
      h = pick.h;
    } else if (horizontal) {
      h = w / nRatio;
    } else {
      w = h * nRatio;
    }

    if (movesLeft) left = right - w;
    if (movesTop) top = bottom - h;

    // An edge drag grows the other axis symmetrically about the old center.
    if (!horizontal) left = base.x + base.w / 2 - w / 2;
    if (!vertical) top = base.y + base.h / 2 - h / 2;
  }

  return clampRect({ x: left, y: top, w, h }, nRatio);
}

export function largestRectFor(nRatio) {
  let w = 1;
  let h = 1 / nRatio;
  if (h > 1) {
    h = 1;
    w = nRatio;
  }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

// Re-shapes a rect to a ratio while holding its center and area, so switching
// presets nudges the framing instead of throwing it away. Idempotent when the
// rect already matches the ratio.
export function fitRectToRatio(rect, nRatio) {
  if (!nRatio) return rect;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const area = rect.w * rect.h;
  let h = Math.sqrt(area / nRatio);
  let w = h * nRatio;
  const scale = Math.min(1, 1 / w, 1 / h);
  w *= scale;
  h *= scale;
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h }, nRatio);
}

// Mirrors lib/frames.js cropFilter(), including its even-size rounding, so the
// number shown on the overlay is exactly the number the saved file will have.
// (ffmpeg's crop only accepts even sizes/offsets on chroma-subsampled sources.)
export function evenFit(value, max) {
  const evenFloor = (n) => Math.floor(n / 2) * 2;
  return Math.min(evenFloor(max), Math.max(2, evenFloor(Math.round(value))));
}

export function outputSize(rect, mode, width, height) {
  if (!width || !height) return { width: 0, height: 0 };
  if (mode === "off" || (rect.w >= 0.999 && rect.h >= 0.999)) return { width, height };
  return { width: evenFit(rect.w * width, width), height: evenFit(rect.h * height, height) };
}
