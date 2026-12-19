// Tracking Overlays catalog: what can be tracked, with which options, and the
// defaults the page starts from. Which trackers actually run is decided by
// the engine status (`modes`) from the main process — anything else here is
// shown as "coming soon".

import lipsSample from "@/assets/tracking/lips.mp4";
import handSample from "@/assets/tracking/hand.mp4";
import penSample from "@/assets/tracking/pen.mp4";

export const TRACKERS = [
  {
    id: "lips",
    label: "Lips",
    blurb: "FaceMesh lip contour that follows speech — the “AI lip reading” look.",
    sample: lipsSample,
  },
  {
    id: "hand",
    label: "Hand & fingertip",
    blurb: "Fingertip trail from MediaPipe Hands, with an optional 21-point skeleton.",
    sample: handSample,
  },
  {
    id: "pen",
    label: "Pen tip",
    blurb: "Follows a coloured pen cap and draws its path — handwriting without the paper.",
    sample: penSample,
  },
  { id: "facemesh", label: "Face mesh", blurb: "478-point wireframe over the whole face." },
  { id: "iris", label: "Iris / gaze", blurb: "Pupil rings and a gaze direction line." },
  { id: "blendshapes", label: "Face meters", blurb: "Live jaw-open, smile and blink bars." },
  { id: "pose", label: "Body pose", blurb: "33-point full body skeleton." },
  {
    id: "segmentation",
    label: "Person outline",
    blurb: "Glowing cut-out edge around the subject.",
  },
  { id: "gesture", label: "Gesture labels", blurb: "Thumbs-up, victory, open palm… as tags." },
];

export const TRACKER_BY_ID = Object.fromEntries(TRACKERS.map((t) => [t.id, t]));

export const DEFAULT_STYLE = {
  preset: "white-hex",
  color: null, // null = the preset's own colours
  glow: null, // null = the preset's own glow
  thickness: 1,
  pattern: null, // null = the preset's; "hex" | "none" overrides
  pulse: true,
  markers: true,
  drawon: true,
};

export const DEFAULT_TRACKER_OPTS = {
  lips: { inner: true },
  hand: { landmark: "8", hand: "any", skeleton: false, panel: false, trailSec: 1.5 },
  pen: { pick: null, panel: true, trailSec: 0 },
};

export const LANDMARKS = [
  { value: "8", label: "Index fingertip" },
  { value: "4", label: "Thumb tip" },
  { value: "4,8", label: "Between thumb and index (pinch)" },
];

export const CAPTION_LANGS = [
  { value: "auto", label: "Detect automatically" },
  { value: "en", label: "English" },
  { value: "hi", label: "Hindi" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "pt", label: "Portuguese" },
  { value: "it", label: "Italian" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
  { value: "ar", label: "Arabic" },
  { value: "ru", label: "Russian" },
  { value: "ta", label: "Tamil" },
  { value: "te", label: "Telugu" },
  { value: "bn", label: "Bengali" },
  { value: "mr", label: "Marathi" },
  { value: "ur", label: "Urdu" },
];

export const CAPTION_MODELS = [
  { value: "small", label: "Small — fast, rough (~0.5 GB)" },
  { value: "medium", label: "Medium — balanced (~1.5 GB)" },
  { value: "large-v3", label: "Large v3 — most accurate (~3 GB)" },
];

export const UNMIRROR = [
  { value: "none", label: "As filmed" },
  { value: "h", label: "Flip left↔right (front camera)" },
  { value: "v", label: "Flip upside down (writer faces camera)" },
  { value: "hv", label: "Flip both" },
];

export const rgbCss = (rgb, a = 1) =>
  rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})` : "transparent";

export const rgbHex = (rgb) =>
  rgb ? `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : "#ffffff";

// Swatch fill for a preset chip.
export function swatchBackground(style) {
  if (!style) return "transparent";
  if (style.gradient)
    return `linear-gradient(135deg, ${rgbCss(style.gradient[0])}, ${rgbCss(style.gradient[1])})`;
  return rgbCss(style.core);
}

export function formatBytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
