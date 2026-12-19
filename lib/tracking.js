// Tracking Overlays — main-process side.
//
// Owns the private Python environment the engine runs in, a queue that runs
// several trackers/clips in parallel, cancellation, and verification. Output
// goes to "<clip>-overlays/<tracker>/" next to the clip (the same
// one-folder-per-video convention as Frame Grabber's "-frames").
// What the engine's flags look like is lib/tracking-engine.js's business.

const { spawn, execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const { FFMPEG, FFPROBE, toolEnv, getSettings, updateSettings } = require("./backend");
const engine = require("./tracking-engine");

// ---------- locations ----------

function homeDir() {
  if (process.env.CT_TRACKING_HOME) return process.env.CT_TRACKING_HOME;
  const { app } = require("electron");
  return path.join(app.getPath("userData"), "tracking-engine");
}

const venvDir = () => path.join(homeDir(), "venv");
const venvPython = () => path.join(venvDir(), "bin", "python");
const markerPath = () => path.join(homeDir(), "engine.json");

function readMarker() {
  try {
    return JSON.parse(fs.readFileSync(markerPath(), "utf8"));
  } catch (e) {
    return null;
  }
}

function overlayFolderFor(videoPath) {
  const base = path.basename(videoPath, path.extname(videoPath));
  return path.join(path.dirname(videoPath), `${base}-overlays`);
}

// ---------- Python discovery ----------

// mediapipe 0.10.21 publishes macOS wheels for CPython 3.9–3.12 only.
const PY_MIN = [3, 9];
const PY_MAX = [3, 12];

function pythonCandidates() {
  // An explicit interpreter is used as-is (and only it), so a bad one fails
  // loudly instead of silently falling back.
  if (process.env.CT_TRACKING_PYTHON) return [process.env.CT_TRACKING_PYTHON];
  const list = [];
  for (const v of ["3.12", "3.11", "3.10", "3.9"]) {
    list.push(
      `/opt/homebrew/bin/python${v}`,
      `/opt/homebrew/opt/python@${v}/bin/python${v}`,
      `/usr/local/bin/python${v}`,
      `/Library/Frameworks/Python.framework/Versions/${v}/bin/python${v}`,
      path.join(os.homedir(), ".pyenv", "shims", `python${v}`)
    );
  }
  list.push("/opt/homebrew/bin/python3", "/usr/local/bin/python3");
  // /usr/bin/python3 is a stub that pops an "install developer tools" dialog
  // when the Command Line Tools are missing — only touch it when they exist.
  if (fs.existsSync("/Library/Developer/CommandLineTools/usr/bin/python3") || fs.existsSync("/Applications/Xcode.app")) {
    list.push("/usr/bin/python3");
  }
  return [...new Set(list)];
}

function pythonVersion(bin) {
  return new Promise((resolve) => {
    execFile(
      bin,
      ["-I", "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"],
      { timeout: 15000 },
      (err, stdout) => resolve(err ? null : String(stdout).trim() || null)
    );
  });
}

function versionOk(v) {
  const [a, b] = String(v).split(".").map(Number);
  const cmp = (x, y) => (x[0] - y[0]) || (x[1] - y[1]);
  return cmp([a, b], PY_MIN) >= 0 && cmp([a, b], PY_MAX) <= 0;
}

async function findPython() {
  const rejected = [];
  for (const bin of pythonCandidates()) {
    if (!fs.existsSync(bin)) continue;
    const version = await pythonVersion(bin);
    if (!version) continue;
    if (versionOk(version)) return { path: bin, version, rejected };
    rejected.push({ path: bin, version });
  }
  return { path: null, version: null, rejected };
}

// ---------- status ----------

async function engineStatus() {
  const info = engine.engineInfo();
  const marker = readMarker();
  const venvOk = fs.existsSync(venvPython());
  const py = await findPython();
  return {
    engine: info,
    home: homeDir(),
    python: py.path ? { path: py.path, version: py.version } : null,
    pythonRejected: py.rejected,
    venv: venvOk,
    ready: Boolean(venvOk && marker && marker.core && info.found),
    captions: Boolean(venvOk && marker && marker.captions),
    installed: marker,
    ffmpeg: fs.existsSync(FFMPEG) ? FFMPEG : null,
    modes: Object.keys(engine.ENGINE_MODES),
  };
}

function listStyles() {
  return engine.readStyles();
}

// ---------- ffmpeg capabilities ----------

// Probed once per launch. ProRes 4444 is required; VP9 only for WebM copies,
// x264 only for the preview, lut3d only for HDR (HLG/PQ) sources.
let capsCache = null;

function ffmpegCaps() {
  if (capsCache) return capsCache;
  capsCache = new Promise((resolve) => {
    const out = { prores: false, vp9: false, x264: false, lut3d: false, found: fs.existsSync(FFMPEG) };
    if (!out.found) return resolve(out);
    execFile(FFMPEG, ["-hide_banner", "-encoders"], { timeout: 20000, maxBuffer: 1 << 22 }, (err, enc) => {
      const e = String(enc || "");
      out.prores = / prores_ks /.test(e);
      out.vp9 = / libvpx-vp9 /.test(e);
      out.x264 = / libx264 /.test(e);
      execFile(FFMPEG, ["-hide_banner", "-filters"], { timeout: 20000, maxBuffer: 1 << 22 }, (err2, flt) => {
        out.lut3d = / lut3d /.test(String(flt || ""));
        resolve(out);
      });
    });
  });
  return capsCache;
}

async function fullStatus() {
  const [status, caps] = await Promise.all([engineStatus(), ffmpegCaps()]);
  return { ...status, encoders: caps, concurrency: getConcurrency(), cores: os.cpus().length };
}

// ---------- processes ----------

// Every engine process runs in its own process group (spawned detached), so a
// cancel reaches the engine's multiprocessing workers and its ffmpeg encoders,
// not just the Python parent — no orphans left writing to disk.
class Cancelled extends Error {}

function newOwner() {
  return { procs: new Set(), cancelled: false };
}

function killGroup(proc, signal) {
  try {
    process.kill(-proc.pid, signal);
  } catch (e) {
    try {
      proc.kill(signal);
    } catch (e2) {
      /* already gone */
    }
  }
}

function killOwner(owner) {
  owner.cancelled = true;
  for (const proc of owner.procs) {
    killGroup(proc, "SIGTERM");
    setTimeout(() => killGroup(proc, "SIGKILL"), 1500).unref?.();
  }
}

function engineEnv() {
  // No .pyc next to the engine: in a packaged build it lives inside the
  // signed .app bundle, which must not be modified.
  return toolEnv({ PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1", PYTHONWARNINGS: "ignore", PYTHONDONTWRITEBYTECODE: "1" });
}

// Runs a command, streaming every \r- or \n-terminated line to onLine.
// Rejects with Cancelled if its owner was cancelled, else with the engine's
// structured ERROR (when it printed one) or the last meaningful line.
function run(owner, bin, args, onLine = () => {}, opts = {}) {
  if (owner.cancelled) return Promise.reject(new Cancelled());
  return new Promise((resolve, reject) => {
    const cwd = opts.cwd || (fs.existsSync(homeDir()) ? homeDir() : os.tmpdir());
    let proc;
    try {
      proc = spawn(bin, args, { env: engineEnv(), detached: true, cwd });
    } catch (e) {
      reject(e);
      return;
    }
    owner.procs.add(proc);
    const tail = [];
    let structured = null;
    const feed = (stream) => {
      let buf = "";
      const take = (line) => {
        if (!line.trim()) return;
        tail.push(line);
        if (tail.length > 60) tail.shift();
        const parsed = engine.parseLine(line);
        if (parsed && parsed.error) structured = parsed.error;
        onLine(line, parsed);
      };
      stream.on("data", (chunk) => {
        buf += chunk.toString();
        const parts = buf.split(/[\r\n]+/);
        buf = parts.pop();
        parts.forEach(take);
      });
      stream.on("end", () => take(buf));
    };
    feed(proc.stdout);
    feed(proc.stderr);
    proc.on("error", (e) => {
      owner.procs.delete(proc);
      reject(e);
    });
    proc.on("close", (code) => {
      owner.procs.delete(proc);
      if (owner.cancelled) return reject(new Cancelled());
      if (code === 0) return resolve(tail);
      if (structured) {
        const err = new Error(structured.message);
        err.code = structured.code;
        return reject(err);
      }
      const meaningful = tail
        .map((l) => l.replace(/\s+$/, ""))
        .filter((l) => engine.parseLine(l) && !/^\s*(PROGRESS|tracking \d|\w+ \d+\/\d+)/.test(l));
      const last =
        [...meaningful].reverse().find((l) => /error|exit|failed|not found|no |unknown|denied|space/i.test(l)) ||
        meaningful[meaningful.length - 1];
      reject(new Error(last ? last.trim() : `${path.basename(bin)} exited with code ${code}`));
    });
  });
}

// ---------- setup ----------

// One setup at a time. pip skips what is already installed, so pressing
// Set up / Repair again after a failure (network drop, cancel) carries on
// from where it stopped; the marker is only written once everything imports.
const setups = new Map();

async function venvWorks() {
  if (!fs.existsSync(venvPython())) return false;
  return Boolean(await pythonVersion(venvPython()));
}

async function setupEngine({ captions = false } = {}, onUpdate, jobId) {
  const owner = newOwner();
  if ([...setups.values()].length) {
    onUpdate({ status: "error", error: "The tracking engine is already being set up." });
    return;
  }
  setups.set(jobId, owner);
  const steps = captions ? 5 : 4;
  let step = 0;
  const say = (label) => {
    step += 1;
    onUpdate({ status: "running", step, steps, label });
  };
  const log = (line) => onUpdate({ log: line.trim() });
  try {
    if (!engine.engineInfo().found) throw new Error("The tracking engine files are missing from this build.");
    const py = await findPython();
    if (!py.path) {
      const err = new Error(
        "Python 3.9–3.12 is required (MediaPipe has no build for newer versions). Install it with `brew install python@3.12` or from python.org, then press Set up again."
      );
      err.code = "NO_PYTHON";
      throw err;
    }
    fs.mkdirSync(homeDir(), { recursive: true });

    // Rebuild a venv that no longer runs (its Python was upgraded or removed)
    // or that came from a different interpreter, rather than patching it.
    const marker = readMarker();
    const stale = marker && marker.python && marker.python !== py.path;
    if (fs.existsSync(venvDir()) && (stale || !(await venvWorks()))) {
      fs.rmSync(venvDir(), { recursive: true, force: true });
      try {
        fs.rmSync(markerPath(), { force: true });
      } catch (e) {
        /* fine */
      }
    }

    say(`Creating a private Python ${py.version} environment`);
    if (!fs.existsSync(venvPython())) await run(owner, py.path, ["-m", "venv", venvDir()], log);

    const pip = ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "--retries", "5", "--timeout", "60"];
    say("Updating pip");
    await run(owner, venvPython(), [...pip, "--upgrade", "pip"], log);

    const reqs = engine.requirements();
    say("Installing MediaPipe, OpenCV, NumPy and SciPy (about 150 MB)");
    await run(owner, venvPython(), [...pip, ...reqs.core], log);

    if (captions) {
      say("Installing faster-whisper for captions (about 250 MB)");
      await run(owner, venvPython(), [...pip, ...reqs.captions], log);
    }

    say("Checking the install");
    const out = await run(owner, venvPython(), ["-I", "-c", engine.CORE_IMPORT_CHECK], log);
    let captionsOk = false;
    try {
      await run(owner, venvPython(), ["-I", "-c", engine.CAPTION_IMPORT_CHECK], captions ? log : () => {});
      captionsOk = true;
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      if (captions) throw new Error("faster-whisper did not install correctly. Press Set up to retry.");
    }

    const next = {
      core: true,
      captions: captionsOk,
      python: py.path,
      pythonVersion: py.version,
      mediapipe: (out[out.length - 1] || "").trim(),
      engine: (engine.engineInfo().version || {}).hash || null,
      installedAt: new Date().toISOString(),
    };
    fs.writeFileSync(markerPath(), JSON.stringify(next, null, 2));
    onUpdate({ status: "done", label: "Tracking engine is ready", installed: next });
  } catch (e) {
    if (e instanceof Cancelled) onUpdate({ status: "cancelled", label: "Setup cancelled — press Set up to continue." });
    else onUpdate({ status: "error", error: e.message || String(e), code: e.code });
  } finally {
    setups.delete(jobId);
  }
}

// ---------- probing & verification ----------

function ffprobeJson(args) {
  return new Promise((resolve, reject) => {
    execFile(FFPROBE, ["-v", "error", ...args, "-of", "json"], { timeout: 180000, maxBuffer: 1 << 22 }, (err, out) => {
      if (err) return reject(err);
      try {
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// Packet count, not the container's nb_frames: it is what an editor will
// actually see, and it is exact for intra-only ProRes.
async function countFrames(file) {
  const data = await ffprobeJson([
    "-select_streams", "v:0", "-count_packets",
    "-show_entries", "stream=nb_read_packets,width,height,r_frame_rate,pix_fmt",
    file,
  ]);
  const s = (data.streams || [])[0] || {};
  return {
    frames: Number(s.nb_read_packets) || 0,
    width: Number(s.width) || 0,
    height: Number(s.height) || 0,
    fps: s.r_frame_rate || null,
    pixFmt: s.pix_fmt || null,
  };
}

// Displayed size: phone clips store landscape pixels plus a rotation, and the
// rotation can sit in any side_data entry (iPhone: [{}, {rotation:-90}, {}]).
async function probeSource(file) {
  const data = await ffprobeJson([
    "-select_streams", "v:0", "-count_packets",
    "-show_entries",
    "stream=nb_read_packets,width,height,r_frame_rate,avg_frame_rate,color_transfer:stream_side_data=rotation:format=duration",
    file,
  ]);
  const s = (data.streams || [])[0];
  if (!s) throw new Error("That file has no video track.");
  const rot = (s.side_data_list || []).find((d) => d && d.rotation !== undefined);
  const turned = rot && Math.abs(Math.round(Number(rot.rotation))) % 180 === 90;
  const duration = parseFloat((data.format || {}).duration);
  return {
    width: turned ? s.height : s.width,
    height: turned ? s.width : s.height,
    fps: s.r_frame_rate,
    frames: Number(s.nb_read_packets) || 0,
    duration: Number.isFinite(duration) ? duration : null,
    hdr: ["arib-std-b67", "smpte2084"].includes(s.color_transfer),
    transfer: s.color_transfer || null,
    rotation: rot ? Math.round(Number(rot.rotation)) : 0,
  };
}

function snapshotDir(dir) {
  const map = new Map();
  try {
    for (const name of fs.readdirSync(dir)) {
      try {
        map.set(name, fs.statSync(path.join(dir, name)).mtimeMs);
      } catch (e) {
        /* raced */
      }
    }
  } catch (e) {
    /* not created yet */
  }
  return map;
}

function changedFiles(dir, before) {
  const out = [];
  for (const [name, mtime] of snapshotDir(dir)) {
    if (before.has(name) && before.get(name) === mtime) continue;
    const kind = engine.classifyOutput(name);
    if (kind) out.push({ name, kind });
  }
  return out;
}

function describeFile(dir, name, kind, extra = {}) {
  const filepath = path.join(dir, name);
  let size = 0;
  try {
    size = fs.statSync(filepath).size;
  } catch (e) {
    /* gone */
  }
  return { filepath, filename: name, kind, size, url: pathToFileURL(filepath).href, ...extra };
}

// Media a run writes. The tracking cache (track_*.npz) and a hand-edited
// captions.json are never deleted: they are what makes a re-run fast/right.
const MEDIA_RE = /\.(mov|webm|mp4|srt|png)$/i;

function removeMedia(dir, names) {
  for (const name of names) {
    if (!MEDIA_RE.test(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch (e) {
      /* best effort */
    }
  }
}

// ---------- planning (before a run is queued) ----------

// ProRes 4444 with alpha at 4K/60, per second of clip, measured on real
// runs and rounded up: thin lines (lip outline, fading trail, skeleton,
// captions) ~15 MB/s; the trajectory panel ~35 MB/s; a permanent ink trail,
// which keeps more and more of the frame covered, ~100 MB/s.
const LAYER_BYTES_PER_SEC_4K60 = { light: 15e6, panel: 35e6, ink: 100e6 };

function layerRate(mode, renderer, opts = {}) {
  if (renderer === "panel") return LAYER_BYTES_PER_SEC_4K60.panel;
  if (renderer === "trail") {
    const sec = opts.trailSec !== undefined && opts.trailSec !== null ? Number(opts.trailSec) : mode === "pen" ? 0 : 1.5;
    if (sec === 0) return LAYER_BYTES_PER_SEC_4K60.ink;
  }
  return LAYER_BYTES_PER_SEC_4K60.light;
}

function canWrite(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (e) {
    return false;
  }
}

function freeBytes(dir) {
  let probe = dir;
  while (probe && !fs.existsSync(probe)) probe = path.dirname(probe);
  try {
    const st = fs.statfsSync(probe);
    return st.bavail * st.bsize;
  } catch (e) {
    return null;
  }
}

function layersFor(payload) {
  const trackers = (payload.trackers || []).filter((t) => engine.ENGINE_MODES[t]);
  const opts = payload.opts || {};
  let tracked = 0;
  let rate = 0; // bytes per second of 4K/60 clip, all tracked layers
  for (const t of trackers) {
    for (const r of engine.renderersFor(t, opts[t])) {
      tracked += 1;
      rate += layerRate(t, r, opts[t]);
    }
  }
  const captions = payload.captions && payload.captions.mode === "auto" ? 1 : 0;
  return { trackers, tracked, captions, rate };
}

// What the app needs to decide before queueing: where to write, whether that
// would replace earlier overlays, and whether it fits on the disk.
async function planRun(payload) {
  const src = payload.path;
  if (!src || !fs.existsSync(src)) throw new Error("That video is no longer there.");
  const source = await probeSource(src);
  const defaultRoot = overlayFolderFor(src);
  const root = payload.outRoot || defaultRoot;
  let probe = root;
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  const writable = canWrite(probe);
  const { trackers, tracked, captions, rate } = layersFor(payload);
  const existing = trackers.filter((t) =>
    [...snapshotDir(path.join(root, t)).keys()].some((n) => /\.(mov|webm)$/i.test(n))
  );
  const scale = ((source.width || 3840) * (source.height || 2160)) / (3840 * 2160);
  const [num, den] = String(source.fps || "30").split("/").map(Number);
  const fps = den ? num / den : num || 30;
  const perSec = scale * Math.max(0.6, Math.min(1.2, fps / 60)) * (source.duration || 0);
  const layerBytes = rate + captions * LAYER_BYTES_PER_SEC_4K60.light + (payload.combined && tracked > 1 ? rate : 0);
  const estimate = Math.round(perSec * layerBytes * (payload.webm ? 1.1 : 1) + (payload.preview ? 1.5e6 * (source.duration || 0) : 0));
  return {
    root,
    defaultRoot,
    writable,
    existing,
    estimate,
    free: freeBytes(root),
    source,
    caps: await ffmpegCaps(),
  };
}

function uniqueRoot(base) {
  if (!fs.existsSync(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})`;
    if (!fs.existsSync(candidate)) return candidate;
  }
}

// decision: "replace" clears the old layers of the selected trackers (cache
// kept); "keep" writes to "<clip>-overlays (2)" and copies the tracking cache
// (and captions.json) over so nothing is tracked twice.
function prepareRoot(root, trackers, decision) {
  if (decision === "keep") {
    const next = uniqueRoot(root);
    for (const t of trackers) {
      const from = path.join(root, t);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(path.join(next, t), { recursive: true });
      for (const name of fs.readdirSync(from)) {
        if (/^track_.*\.npz$/.test(name) || name === "captions.json") {
          fs.copyFileSync(path.join(from, name), path.join(next, t, name));
        }
      }
    }
    return next;
  }
  if (decision === "replace") {
    for (const t of trackers) {
      const dir = path.join(root, t);
      removeMedia(dir, [...snapshotDir(dir).keys()]);
    }
    removeMedia(root, ["combined_overlay.mov", "preview.mp4"]);
  }
  return root;
}

// ---------- the run queue ----------

// Every selected tracker of every queued clip is a separate engine process.
// Up to `concurrency` run at once — each is itself multi-threaded (MediaPipe,
// a pool of render workers, ffmpeg), so the default is min(3, cores / 4) and
// the render workers are split between the slots.
const runs = new Map();
const runOrder = [];
let concurrencyOverride = null;

function defaultConcurrency() {
  return Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4)));
}

function getConcurrency() {
  return concurrencyOverride || Number(process.env.CT_TRACKING_CONCURRENCY) || defaultConcurrency();
}

function setConcurrency(n) {
  const v = Math.round(Number(n));
  concurrencyOverride = Number.isFinite(v) && v >= 1 ? Math.min(8, v) : null;
  pump();
  return getConcurrency();
}

// Render workers for a unit that is starting now: the cores (less two for
// the UI and ffmpeg) are split between the units that can actually run side
// by side, so a lone tracker gets the whole machine.
function workersPerSlot() {
  let pending = 0;
  for (const job of runs.values()) {
    if (isTerminal(job.status) || job.cancelled) continue;
    pending += job.units.filter((u) => u.status === "running" || u.status === "queued").length;
  }
  const sharing = Math.max(1, Math.min(getConcurrency(), pending));
  return Math.max(1, Math.floor((os.cpus().length - 2) / sharing));
}

const UNIT_WEIGHTS = { track: 0.5, render: 0.42, encode: 0.08 };

function stageFraction(st) {
  if (!st || !st.total) return 0;
  return Math.min(1, st.done / st.total);
}

function unitFraction(u) {
  if (u.status === "done") return 1;
  if (u.status === "queued") return 0;
  return (
    UNIT_WEIGHTS.track * stageFraction(u.stages.track) +
    UNIT_WEIGHTS.render * stageFraction(u.stages.render) +
    UNIT_WEIGHTS.encode * stageFraction(u.stages.encode)
  );
}

function jobOverall(job) {
  const units = job.units.reduce((a, u) => a + unitFraction(u), 0);
  const fin = job.finish.status === "done" || job.finish.status === "skipped" ? 1 : job.finish.fraction || 0;
  return (units + 0.5 * fin) / (job.units.length + 0.5);
}

function snapshot(job) {
  return {
    id: job.id,
    clip: job.clip,
    name: job.name,
    root: job.root,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    source: job.source,
    overall: jobOverall(job),
    units: job.units.map((u) => ({
      mode: u.mode,
      status: u.status,
      stage: u.stage,
      stages: u.stages,
      renderers: u.renderers,
      error: u.error,
      line: u.line,
    })),
    finish: job.finish,
    outputs: job.outputs,
    warning: job.warning,
    error: job.error,
    log: job.log.slice(-120),
  };
}

function emit(job, force = false) {
  const now = Date.now();
  if (!force && now - job.lastEmit < 200) {
    if (!job.emitTimer) {
      job.emitTimer = setTimeout(() => {
        job.emitTimer = null;
        emit(job, true);
      }, 200);
    }
    return;
  }
  job.lastEmit = now;
  if (job.emitTimer) {
    clearTimeout(job.emitTimer);
    job.emitTimer = null;
  }
  try {
    job.onUpdate(snapshot(job));
  } catch (e) {
    /* window closed */
  }
}

const isTerminal = (s) => s === "done" || s === "error" || s === "cancelled";

function slotsInUse() {
  let n = 0;
  for (const job of runs.values()) {
    n += job.units.filter((u) => u.status === "running").length;
    if (job.finish.status === "running") n += 1;
  }
  return n;
}

function pump() {
  for (const id of runOrder) {
    const job = runs.get(id);
    if (!job || isTerminal(job.status)) continue;
    for (const unit of job.units) {
      if (slotsInUse() >= getConcurrency()) return;
      if (unit.status === "queued" && !job.cancelled) startUnit(job, unit);
    }
    if (job.units.every((u) => isTerminal(u.status)) && job.finish.status === "waiting") {
      if (job.cancelled) {
        finalizeCancel(job);
        continue;
      }
      if (slotsInUse() >= getConcurrency()) return;
      startFinish(job);
    }
  }
}

function addLog(job, mode, line) {
  job.log.push(`[${mode}] ${line}`);
  if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
}

function startUnit(job, unit) {
  unit.status = "running";
  unit.stage = "track";
  if (job.status === "queued") {
    job.status = "running";
    job.startedAt = Date.now();
  }
  fs.mkdirSync(unit.dir, { recursive: true });
  unit.before = snapshotDir(unit.dir);
  const p = job.payload;
  const args = engine.runArgs({
    input: job.clip,
    mode: unit.mode,
    outDir: unit.dir,
    style: (p.styles || {})[unit.mode] || (p.styles || {}).shared || {},
    opts: (p.opts || {})[unit.mode] || {},
    captions: unit.captions ? p.captions : null,
    unmirror: p.unmirror,
    webm: p.webm,
    workers: workersPerSlot(),
  });
  emit(job, true);
  run(job.owner, venvPython(), ["-I", ...args], (line, parsed) => {
    if (!parsed) return;
    const pr = parsed.progress;
    if (pr) {
      if (pr.stage === "plan") {
        unit.passes = pr.passes || 1;
        unit.renderers = pr.renderers || unit.renderers;
        unit.stages.encode.total = pr.outputs || unit.stages.encode.total;
      } else if (pr.stage === "track") {
        const passes = Math.max(unit.passes, pr.pass || 1);
        const total = pr.total * passes;
        unit.stages.track = {
          done: ((pr.pass || 1) - 1) * pr.total + pr.done,
          total,
          frames: pr.total,
          pass: pr.pass || 1,
          passes,
          fps: pr.fps,
          eta: pr.eta,
        };
        unit.stage = "track";
      } else if (pr.stage === "transcribe") {
        unit.stage = "transcribe";
      } else if (pr.stage === "render") {
        const list = unit.renderers.length ? unit.renderers : [pr.renderer];
        const idx = Math.max(0, list.indexOf(pr.renderer));
        unit.stages.track = { ...unit.stages.track, done: unit.stages.track.total || 1, total: unit.stages.track.total || 1 };
        unit.stages.render = {
          done: idx * pr.total + pr.done,
          total: list.length * pr.total,
          frames: pr.total,
          frame: pr.done,
          renderer: pr.renderer,
          index: idx,
          count: list.length,
          fps: pr.fps,
          eta: pr.eta,
        };
        unit.stage = "render";
      } else if (pr.stage === "encode") {
        unit.stages.render = { ...unit.stages.render, done: unit.stages.render.total || 1, total: unit.stages.render.total || 1 };
        unit.stages.encode = { done: pr.done, total: Math.max(pr.total, pr.done), file: pr.file };
        unit.stage = "encode";
      }
      emit(job);
      return;
    }
    if (parsed.error) return;
    // Plain engine output: keep it for the log, skip the \r counters.
    if (/^\s*[A-Za-z_]+ \d+\/\d+/.test(parsed.text)) return;
    unit.line = parsed.text;
    addLog(job, unit.mode, parsed.text);
    emit(job);
  })
    .then(() => {
      unit.status = "done";
      unit.stage = "done";
      unit.files = changedFiles(unit.dir, unit.before);
    })
    .catch((e) => {
      if (e instanceof Cancelled || job.cancelled) {
        unit.status = "cancelled";
        removeMedia(unit.dir, changedFiles(unit.dir, unit.before).map((f) => f.name));
      } else {
        unit.status = "error";
        unit.error = engine.friendlyError(unit.mode, e);
        // A crash mid-render leaves a truncated .mov/.webm behind.
        removeMedia(
          unit.dir,
          changedFiles(unit.dir, unit.before)
            .map((f) => f.name)
            .filter((n) => /\.(mov|webm)$/i.test(n))
        );
        addLog(job, unit.mode, `ERROR ${e.message || e}`);
      }
    })
    .finally(() => {
      emit(job, true);
      pump();
    });
}

async function startFinish(job) {
  job.finish = { status: "running", label: "Verifying layers", fraction: 0 };
  emit(job, true);
  const say = (label, fraction) => {
    job.finish = { status: "running", label, fraction };
    emit(job);
  };
  const p = job.payload;
  const source = job.source;
  const matches = (info) =>
    info.width === source.width && info.height === source.height && info.frames === source.frames;
  const finishOwner = job.owner;
  try {
    const results = [];
    for (const u of job.units.filter((x) => x.status === "done")) {
      for (const f of u.files || []) results.push({ ...f, tracker: u.mode, dir: u.dir });
    }
    const overlays = results.filter((r) => r.kind === "overlay");
    for (let k = 0; k < overlays.length; k += 1) {
      const r = overlays[k];
      say(`Verifying ${r.tracker}/${r.name}`, 0.25 * (k / Math.max(1, overlays.length)));
      Object.assign(r, await countFrames(path.join(r.dir, r.name)));
      r.ok = matches(r);
    }

    // Captions/HUD stay out of the combined layer: in an editor they must not
    // ride along when the tracked layers are zoomed with the plate.
    const tracked = overlays.filter((o) => !/^captions/.test(o.name));
    if (p.combined && tracked.length > 1) {
      say("Combining tracked layers", 0.3);
      const target = path.join(job.root, "combined_overlay.mov");
      await run(finishOwner, FFMPEG, combineArgs(tracked.map((o) => path.join(o.dir, o.name)), target, source.fps));
      const info = await countFrames(target);
      results.push({ name: "combined_overlay.mov", kind: "overlay", tracker: "combined", dir: job.root, ...info, ok: matches(info) });
    }

    if (p.preview && overlays.length) {
      say("Rendering preview.mp4", 0.6);
      const layers = overlays.map((o) => path.join(o.dir, o.name));
      await run(finishOwner, venvPython(), ["-I", ...engine.previewArgs({ input: job.clip, out: path.join(job.root, "preview.mp4"), layers })]);
      results.push({ name: "preview.mp4", kind: "preview", tracker: "preview", dir: job.root });
    }

    job.outputs = results
      .filter((r) => fs.existsSync(path.join(r.dir, r.name)))
      .map((r) =>
        describeFile(r.dir, r.name, r.kind, {
          tracker: r.tracker,
          frames: r.frames,
          width: r.width,
          height: r.height,
          fps: r.fps,
          ok: r.ok,
          rel: path.relative(job.root, path.join(r.dir, r.name)),
        })
      );
    const bad = job.outputs.filter((o) => o.kind === "overlay" && o.ok === false);
    const failed = job.units.filter((u) => u.status === "error");
    job.warning = [
      bad.length ? `${bad.map((b) => b.rel).join(", ")} doesn't match the clip's size or frame count.` : null,
      failed.length && failed.length < job.units.length ? `${failed.map((u) => u.mode).join(", ")} failed — the other layers were saved.` : null,
    ]
      .filter(Boolean)
      .join(" ") || null;
    job.finish = { status: "done", label: "Done", fraction: 1 };
    if (failed.length === job.units.length) {
      job.status = "error";
      job.error = failed.map((u) => u.error).join(" ");
    } else {
      job.status = "done";
    }
  } catch (e) {
    if (e instanceof Cancelled || job.cancelled) {
      removeMedia(job.root, ["combined_overlay.mov", "preview.mp4"]);
      finalizeCancel(job);
      return;
    }
    job.finish = { status: "error", label: e.message || String(e), fraction: 1 };
    job.status = "error";
    job.error = `Finishing failed: ${e.message || e}`;
  } finally {
    if (!isTerminal(job.status)) job.status = "error";
    job.endedAt = job.endedAt || Date.now();
    emit(job, true);
    pump();
  }
}

function finalizeCancel(job) {
  job.status = "cancelled";
  job.finish = { status: "skipped", label: "Cancelled", fraction: 0 };
  job.endedAt = Date.now();
  emit(job, true);
}

// payload: { path, trackers, styles, opts, captions, unmirror, webm, preview,
// combined, outRoot? } — outRoot comes from planning (replace / keep both /
// a different folder for a read-only source).
function enqueueRun(payload, onUpdate, jobId) {
  const src = payload.path;
  const dup = [...runs.values()].find((j) => j.clip === src && !isTerminal(j.status));
  if (dup) throw new Error(`${path.basename(src)} is already in the queue.`);
  const { trackers } = layersFor(payload);
  if (!trackers.length) throw new Error("Pick at least one tracker.");
  const root = payload.outRoot || overlayFolderFor(src);
  const captionsWanted = Boolean(payload.captions && payload.captions.mode === "auto");
  const captionsOn = captionsWanted ? (trackers.includes("lips") ? "lips" : trackers[0]) : null;
  const job = {
    id: jobId,
    clip: src,
    name: path.basename(src),
    root,
    payload,
    source: payload.source || null,
    status: "queued",
    createdAt: Date.now(),
    owner: newOwner(),
    cancelled: false,
    units: trackers.map((mode) => ({
      mode,
      dir: path.join(root, mode),
      status: "queued",
      stage: "queued",
      captions: mode === captionsOn,
      passes: 1,
      renderers: [...engine.renderersFor(mode, (payload.opts || {})[mode]), ...(mode === captionsOn ? ["captions"] : [])],
      stages: { track: { done: 0, total: 0 }, render: { done: 0, total: 0 }, encode: { done: 0, total: 0 } },
    })),
    finish: { status: "waiting", label: "Waiting", fraction: 0 },
    outputs: [],
    log: [],
    lastEmit: 0,
    onUpdate,
  };
  runs.set(jobId, job);
  runOrder.push(jobId);
  emit(job, true);
  pump();
  return job;
}

function cancelRun(jobId) {
  const job = runs.get(jobId);
  if (!job || isTerminal(job.status)) return { ok: false };
  job.cancelled = true;
  for (const u of job.units) if (u.status === "queued") u.status = "cancelled";
  killOwner(job.owner);
  if (!job.units.some((u) => u.status === "running") && job.finish.status !== "running") finalizeCancel(job);
  else emit(job, true);
  pump();
  return { ok: true };
}

function clearFinished() {
  for (const [id, job] of runs) {
    if (isTerminal(job.status)) {
      runs.delete(id);
      const i = runOrder.indexOf(id);
      if (i >= 0) runOrder.splice(i, 1);
    }
  }
  return { ok: true };
}

function listRuns() {
  return runOrder.map((id) => runs.get(id)).filter(Boolean).map(snapshot);
}

// Promise wrapper (used by tests and scripts): queue a run and resolve with
// its final snapshot.
function runTracking(payload, onUpdate = () => {}, jobId = `run-${Date.now()}`) {
  return new Promise((resolve, reject) => {
    try {
      enqueueRun(payload, (snap) => {
        onUpdate(snap);
        if (isTerminal(snap.status)) resolve(snap);
      }, jobId);
    } catch (e) {
      reject(e);
    }
  });
}

// Stacks straight-alpha ProRes 4444 layers into one ProRes 4444 with alpha.
function combineArgs(layers, target, fps) {
  const inputs = layers.flatMap((l) => ["-i", l]);
  const chain = [];
  let last = "[0:v]";
  for (let i = 1; i < layers.length; i += 1) {
    const label = i === layers.length - 1 ? "[out]" : `[m${i}]`;
    chain.push(`${last}[${i}:v]overlay=format=yuv444p10:alpha=straight:eof_action=pass${label}`);
    last = label;
  }
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    ...inputs,
    "-filter_complex", chain.join(";"),
    "-map", "[out]",
    ...(fps ? ["-r", fps] : []),
    "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p12le", "-alpha_bits", "16",
    "-vendor", "apl0", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    target,
  ];
}

// ---------- style still ----------

// One composited frame in the chosen style. The first still for a clip and
// tracker has to track the whole clip (cached in that tracker's folder and
// reused by the real render); after that a still takes a couple of seconds.
const stills = new Map();

async function styleStill(payload, onUpdate, jobId) {
  const { path: src, tracker, style, opts = {}, frame, unmirror, outRoot } = payload;
  const owner = newOwner();
  stills.set(jobId, owner);
  try {
    if (!src || !fs.existsSync(src)) throw new Error("That video is no longer there.");
    const status = await engineStatus();
    if (!status.ready) throw new Error("Set up the tracking engine first.");
    if (!engine.ENGINE_MODES[tracker]) throw new Error("That tracker isn't available yet.");
    let root = outRoot || overlayFolderFor(src);
    // A read-only source folder: track into the app's cache instead.
    if (!(fs.existsSync(root) ? canWrite(root) : canWrite(path.dirname(root)))) {
      root = path.join(homeDir(), "still-cache", path.basename(root));
    }
    const dir = path.join(root, tracker);
    const img = path.join(dir, ".cache", "style_still.jpg");
    fs.mkdirSync(path.dirname(img), { recursive: true });
    let stage = "track";
    let fraction = 0;
    let shownFrame = null;
    await run(
      owner,
      venvPython(),
      ["-I", ...engine.stillArgs({ input: src, mode: tracker, outDir: dir, png: img, frame, style, opts, unmirror })],
      (line, p) => {
        if (!p) return;
        if (p.progress && p.progress.stage === "track") {
          stage = "track";
          fraction = p.progress.total ? p.progress.done / p.progress.total : 0;
        } else if (p.result && Number.isFinite(p.result.frame)) {
          shownFrame = p.result.frame;
        } else if (/^rendering still/.test(p.text)) {
          stage = "render";
        } else if (!p.progress) {
          return;
        }
        onUpdate({ status: "running", stage, fraction, line: p.text });
      }
    );
    const bytes = fs.readFileSync(img);
    onUpdate({ status: "done", frame: shownFrame, dataUri: `data:image/jpeg;base64,${bytes.toString("base64")}` });
  } catch (e) {
    if (e instanceof Cancelled) onUpdate({ status: "cancelled" });
    else onUpdate({ status: "error", error: engine.friendlyError(tracker, e) });
  } finally {
    stills.delete(jobId);
  }
}

// ---------- cancel ----------

function cancelJob(jobId) {
  if (runs.has(jobId)) return cancelRun(jobId);
  const owner = setups.get(jobId) || stills.get(jobId);
  if (owner) killOwner(owner);
  return { ok: Boolean(owner) };
}

function cancelAll() {
  for (const id of runs.keys()) cancelRun(id);
  for (const owner of [...setups.values(), ...stills.values()]) killOwner(owner);
  return { ok: true };
}

// ---------- prefs ----------

function getPrefs() {
  return getSettings().trackingOverlays || {};
}

function setPrefs(patch) {
  const next = { ...getPrefs(), ...patch };
  updateSettings({ trackingOverlays: next });
  return next;
}

// What a previous run left in "<clip>-overlays/" (top level + one folder per
// tracker), so reopening a clip shows its existing layers.
function listOutputs(videoPath, rootOverride) {
  const root = rootOverride || overlayFolderFor(videoPath);
  const files = [];
  const scan = (dir, tracker) => {
    for (const name of snapshotDir(dir).keys()) {
      const full = path.join(dir, name);
      let isDir = false;
      try {
        isDir = fs.statSync(full).isDirectory();
      } catch (e) {
        continue;
      }
      if (isDir) {
        if (!tracker && engine.ENGINE_MODES[name]) scan(full, name);
        continue;
      }
      const kind = engine.classifyOutput(name);
      if (kind && kind !== "image") {
        files.push(describeFile(dir, name, kind, { tracker: tracker || kind, rel: path.relative(root, full) }));
      }
    }
  };
  scan(root, null);
  return { outDir: root, exists: fs.existsSync(root), outputs: files };
}

module.exports = {
  overlayFolderFor,
  engineStatus: fullStatus,
  listStyles,
  setupEngine,
  planRun,
  prepareRoot,
  enqueueRun,
  runTracking,
  listRuns,
  clearFinished,
  setConcurrency,
  getConcurrency,
  styleStill,
  cancelJob,
  cancelAll,
  getPrefs,
  setPrefs,
  listOutputs,
  combineArgs,
};
