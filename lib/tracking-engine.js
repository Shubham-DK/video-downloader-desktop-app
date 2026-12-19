// The ONE place that knows the tracking engine's command line.
//
// The engine is the `mediapipe-tracking-overlay` Python CLI, vendored into
// engine/tracking_overlay/ by scripts/sync-tracking-engine.sh. Everything that
// depends on its flags, output names or log format lives here, so an engine
// update means re-syncing and editing this file, nothing else.

const fs = require("fs");
const path = require("path");

// Packaged builds ship engine/ as an extraResource (Python can't import from
// inside app.asar); in development it is read straight from the repo.
function engineBase() {
  if (process.env.CT_TRACKING_ENGINE) return process.env.CT_TRACKING_ENGINE;
  const packaged = process.resourcesPath ? path.join(process.resourcesPath, "engine") : null;
  if (packaged && fs.existsSync(path.join(packaged, "tracking_overlay", "track_overlay.py"))) return packaged;
  return path.join(__dirname, "..", "engine");
}

const engineRoot = () => path.join(engineBase(), "tracking_overlay");
const engineScript = () => path.join(engineRoot(), "track_overlay.py");
// App-owned helper (single-style still, combined preview). Sits beside the
// vendored engine so a re-sync never overwrites it.
const helperScript = () => path.join(engineBase(), "ct_helpers.py");

function engineInfo() {
  let version = null;
  try {
    version = JSON.parse(fs.readFileSync(path.join(engineRoot(), "ENGINE_VERSION.json"), "utf8"));
  } catch (e) {
    /* unsynced checkout */
  }
  return { dir: engineRoot(), found: fs.existsSync(engineScript()) && fs.existsSync(helperScript()), version };
}

// App tracker id → engine --mode. Trackers not listed here are shown in the UI
// as "coming soon".
const ENGINE_MODES = { lips: "lips", hand: "hand", pen: "pen" };

// ---------- Python packages ----------

// The engine's pinned requirements.txt, split so the speech-to-text stack
// (~250 MB, plus a Whisper model on first use) is only installed when the
// user turns captions on.
const CAPTION_PACKAGES = new Set(["faster-whisper", "ctranslate2", "av", "onnxruntime", "tokenizers"]);
const FALLBACK_CORE = ["mediapipe==0.10.21", "numpy<2", "opencv-contrib-python", "scipy", "pillow", "protobuf<5"];
const FALLBACK_CAPTIONS = ["faster-whisper"];

function requirements() {
  let lines = [];
  try {
    lines = fs
      .readFileSync(path.join(engineRoot(), "requirements.txt"), "utf8")
      .split("\n")
      .map((l) => l.replace(/#.*/, "").trim())
      .filter(Boolean);
  } catch (e) {
    return { core: FALLBACK_CORE, captions: FALLBACK_CAPTIONS };
  }
  const name = (spec) => spec.split(/[=<>!~ ;[]/)[0].toLowerCase();
  return {
    core: lines.filter((l) => !CAPTION_PACKAGES.has(name(l))),
    captions: lines.filter((l) => CAPTION_PACKAGES.has(name(l))),
  };
}

// opencv-contrib is required, not just opencv: the pen tracker's point mode
// uses the CSRT tracker that only ships in contrib.
const CORE_IMPORT_CHECK =
  "import mediapipe, cv2, numpy, scipy, PIL; cv2.TrackerCSRT_create; print(mediapipe.__version__)";
const CAPTION_IMPORT_CHECK = "import faster_whisper; print(faster_whisper.__version__)";

// ---------- styles ----------

function readStyles() {
  const raw = JSON.parse(fs.readFileSync(path.join(engineRoot(), "styles.json"), "utf8"));
  return Object.entries(raw)
    .filter(([key]) => !key.startsWith("_"))
    .map(([id, s]) => ({
      id,
      desc: s.desc || "",
      core: s.core || s.accent || [118, 255, 96],
      accent: s.accent || s.core || null,
      gradient: Array.isArray(s.gradient) ? s.gradient : null,
      glow: typeof s.glow_mult === "number" ? s.glow_mult : 1,
      pattern: s.pattern || "none",
      pulse: s.pulse_on !== false,
    }));
}

// ---------- arguments ----------

const hexArg = (hex) => String(hex || "").replace(/^#/, "").toUpperCase();
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v)));
const isSet = (v) => v !== null && v !== undefined && v !== "";

// style: { preset, color, glow, thickness, pulse, markers, drawon, pattern }
// color/glow null = use the preset's own; pattern "hex"|"none".
function styleArgs(style = {}) {
  const args = ["--style", style.preset || "neon-green"];
  if (style.color) args.push("--color", hexArg(style.color));
  if (isSet(style.glow)) args.push("--glow", String(clampNum(style.glow, 0, 2)));
  if (isSet(style.thickness)) args.push("--thickness", String(clampNum(style.thickness, 0.25, 4)));
  if (style.pattern === "hex" || style.pattern === "none") args.push("--pattern", style.pattern);
  if (style.pulse === false) args.push("--no-pulse");
  if (style.markers === false) args.push("--no-markers");
  if (style.drawon === false) args.push("--no-drawon");
  return args;
}

// Which transparent layers a tracker produces.
function renderersFor(mode, opts = {}) {
  if (mode === "lips") return ["lip_outline"];
  const list = ["trail"];
  if (mode === "hand" && opts.skeleton) list.push("skeleton");
  if (opts.panel) list.push("panel");
  return list;
}

// Flags that shape tracking and drawing for one tracker. Used by both the
// render and the style still, so the still reuses (and seeds) the same
// tracking cache the render will hit.
// opts: lips { inner } · hand { landmark, hand, skeleton, panel, trailSec }
//       pen { pick: {x, y, t} | null, panel, trailSec }
function trackerArgs(mode, opts = {}, { unmirror } = {}) {
  const args = ["--render", renderersFor(mode, opts).join(",")];
  const mirrored = Boolean(unmirror && unmirror.includes("h"));
  if (mode === "lips" && opts.inner === false) args.push("--no-inner");
  if (mode === "hand") {
    if (opts.landmark) args.push("--landmark", String(opts.landmark));
    if (opts.hand && opts.hand !== "any") args.push("--hand", opts.hand);
    if (mirrored) args.push("--mirrored");
  }
  if (mode === "pen" && opts.pick && Number.isFinite(opts.pick.x) && Number.isFinite(opts.pick.y)) {
    // 0–1 fractions of the displayed frame; the engine treats values <= 1 as fractions.
    const f = (v) => clampNum(v, 0.0005, 0.9995).toFixed(4);
    args.push("--pen-pick", `${f(opts.pick.x)},${f(opts.pick.y)},${Math.max(0, Number(opts.pick.t) || 0).toFixed(3)}`);
  }
  if (mode !== "lips" && isSet(opts.trailSec)) args.push("--trail-sec", String(clampNum(opts.trailSec, 0, 10)));
  if (opts.panel && unmirror && unmirror !== "none") args.push("--unmirror", unmirror);
  return args;
}

// Runs go through ct_helpers.py `run`, which calls the engine's own main()
// but adds PROGRESS/ERROR lines (see parseLine).
function runArgs({ input, mode, outDir, style, opts, captions, unmirror, webm, workers }) {
  const args = [helperScript(), "run", "--engine", engineRoot(), "--"];
  args.push("--input", input, "--mode", ENGINE_MODES[mode], "--out", outDir);
  if (workers) args.push("--workers", String(Math.max(1, Math.round(workers))));
  args.push(...trackerArgs(mode, opts, { unmirror }), ...styleArgs(style));
  if (captions && captions.mode === "auto") {
    args.push("--captions", "auto");
    // Without this the engine reuses an existing captions.json, which is what
    // lets a hand-corrected transcript survive a re-render.
    if (captions.retranscribe) args.push("--retranscribe");
    if (captions.lang && captions.lang !== "auto") args.push("--lang", captions.lang);
    if (captions.model) args.push("--model", captions.model);
  }
  if (webm) args.push("--webm");
  return args;
}

function stillArgs({ input, mode, outDir, png, frame, style, opts, unmirror }) {
  return [
    helperScript(), "still",
    "--engine", engineRoot(),
    "--src", input, "--mode", ENGINE_MODES[mode], "--out-dir", outDir, "--png", png,
    ...(Number.isFinite(frame) ? ["--frame", String(Math.max(0, Math.round(frame)))] : []),
    "--",
    ...trackerArgs(mode, opts, { unmirror }),
    ...styleArgs(style),
  ];
}

function previewArgs({ input, out, layers }) {
  return [helperScript(), "preview", "--engine", engineRoot(), "--src", input, "--out", out, ...layers];
}

// ---------- log parsing ----------

// stdout carries stage headlines ("tracking (lips)...", "transcribing …",
// "rendering trail  style=…", "  OK  trail_overlay.mov …"); stderr carries
// \r-refreshed counters ("  tracking 120/614", "  trail 240/614  38 fps  eta 5s").
const COUNTER_RE = /^\s*([A-Za-z_]+)\s+(\d+)\/(\d+)\b/;

// MediaPipe's C++ side logs through glog/absl ("W0000 00:00:… file.cc:186] …"),
// sometimes glued onto the end of a counter line.
const NATIVE_LOG_RE = /\s*(?:[WIEF]\d{4} \d\d:\d\d:|WARNING: All log messages before absl|INFO: Created TensorFlow).*$/;

function parseLine(line) {
  const text = line.replace(NATIVE_LOG_RE, "").trim();
  if (!text) return null;
  // Structured lines from ct_helpers.py — preferred over everything below.
  let m = /^(PROGRESS|ERROR) (\{.*\})$/.exec(text);
  if (m) {
    try {
      const data = JSON.parse(m[2]);
      return m[1] === "PROGRESS" ? { progress: data, text } : { error: data, text };
    } catch (e) {
      /* fall through */
    }
  }
  const counter = COUNTER_RE.exec(text);
  if (counter) {
    const done = Number(counter[2]);
    const total = Number(counter[3]);
    const fraction = total > 0 ? Math.min(1, done / total) : 0;
    if (counter[1] === "tracking") return { stage: "tracking", fraction, text };
    return { stage: "rendering", renderer: counter[1], fraction, text };
  }
  if (/^tracking \(/.test(text)) return { stage: "tracking", fraction: 0, text };
  if (/cache hit/.test(text)) return { stage: "tracking", fraction: 1, text };
  if (/^transcribing/.test(text)) return { stage: "transcribing", text };
  m = /^rendering (\S+)/.exec(text);
  if (m) return { stage: "rendering", renderer: m[1], fraction: 0, text };
  if (/^(OK|BAD)\s/.test(text)) return { stage: "verifying", text };
  m = /^\{.*\}$/.exec(text);
  if (m) {
    try {
      return { result: JSON.parse(text), text };
    } catch (e) {
      /* not ours */
    }
  }
  return { text };
}

// Output kinds, by file name. Outputs are found by diffing the folder rather
// than predicting names, so a renamed engine output never goes missing.
function classifyOutput(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith(".")) return null;
  if (lower.endsWith(".mov")) return "overlay";
  if (lower.endsWith(".webm")) return "webm";
  if (lower.endsWith(".mp4")) return "preview";
  if (lower.endsWith(".srt")) return "subtitles";
  if (lower === "captions.json") return "captions";
  if (lower.endsWith(".png") || lower.endsWith(".jpg")) return "image";
  return null;
}

// Engine failures worded for the person using the app, not for a log.
const NOTHING_TRACKED = {
  lips: "No face was found in this clip, so there are no lips to track. Lips needs a face that's visible and reasonably front-on.",
  hand: "No hand was found in this clip. Try “Either hand”, or a clip where the hand is larger and not hidden.",
  pen: "The pen couldn't be followed. Use “Pick pen colour” on a frame where the cap is clearly visible.",
};

function friendlyError(mode, err) {
  const msg = String((err && err.message) || err || "");
  const code = err && err.code;
  if (code === "nothing-tracked" || /nothing was tracked/i.test(msg)) return NOTHING_TRACKED[mode] || msg;
  if (/no audio/i.test(msg)) return "This clip has no audio track, so there's nothing to transcribe. Turn captions off.";
  if (/prores_ks|Unknown encoder/i.test(msg)) return "Your ffmpeg can't write ProRes 4444. Reinstall it with: brew reinstall ffmpeg";
  if (/No space left/i.test(msg)) return "The disk filled up while writing the overlays. Free some space and try again.";
  if (/Permission denied|Read-only file system/i.test(msg)) return "The app can't write to that folder. Choose another place to save.";
  return msg;
}

module.exports = {
  friendlyError,
  engineRoot,
  engineScript,
  helperScript,
  engineInfo,
  ENGINE_MODES,
  requirements,
  CORE_IMPORT_CHECK,
  CAPTION_IMPORT_CHECK,
  readStyles,
  renderersFor,
  styleArgs,
  trackerArgs,
  runArgs,
  stillArgs,
  previewArgs,
  parseLine,
  classifyOutput,
};
