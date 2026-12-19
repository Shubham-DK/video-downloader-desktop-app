const { app } = require("electron");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const crypto = require("crypto");

const DEFAULT_DOWNLOAD_DIR = path.join(os.homedir(), "Downloads", "yt-dlp-ui");
fs.mkdirSync(DEFAULT_DOWNLOAD_DIR, { recursive: true });

const VIDEO_FORMATS = new Set(["mp4", "mkv", "webm", "mov", "avi"]);
const AUDIO_FORMATS = new Set(["mp3", "m4a", "wav", "flac", "opus"]);

const CONVERT_CODEC_ARGS = {
  mp4: ["-codec:v", "libx264", "-codec:a", "aac"],
  mov: ["-codec:v", "libx264", "-codec:a", "aac"],
  webm: ["-codec:v", "libvpx-vp9", "-codec:a", "libopus"],
  avi: ["-codec:v", "mpeg4", "-codec:a", "libmp3lame"],
  mkv: ["-codec", "copy"],
  mp3: ["-vn", "-codec:a", "libmp3lame", "-b:a", "192k"],
  m4a: ["-vn", "-codec:a", "aac", "-b:a", "192k"],
  wav: ["-vn", "-codec:a", "pcm_s16le"],
  flac: ["-vn", "-codec:a", "flac"],
  opus: ["-vn", "-codec:a", "libopus"],
};

function resolveBinary(name) {
  const candidates = [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return name; // fall back to PATH lookup
}

const YT_DLP = resolveBinary("yt-dlp");
const FFMPEG = resolveBinary("ffmpeg");
const FFPROBE = resolveBinary("ffprobe");

// A GUI-launched app inherits a bare PATH (/usr/bin:/bin:/usr/sbin:/sbin) with
// no Homebrew, so any tool we shell out to must be told where its own helpers
// live. Without this yt-dlp silently skips merging video+audio.
const BIN_DIRS = [...new Set([FFMPEG, FFPROBE, YT_DLP].map((b) => path.dirname(b)).filter((d) => d !== "."))];

function toolEnv(extra) {
  const parts = [...BIN_DIRS, process.env.PATH || ""].filter(Boolean);
  return { ...process.env, PATH: parts.join(":"), ...extra };
}

// ---------- Settings persistence ----------

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function getSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), "utf8");
    return JSON.parse(raw);
  } catch (e) {
    return {};
  }
}

function updateSettings(patch) {
  const current = getSettings();
  const next = { ...current, ...patch };
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2));
  return next;
}

function getDefaultFolder() {
  const settings = getSettings();
  return settings.lastFolder || DEFAULT_DOWNLOAD_DIR;
}

function rememberFolder(folder) {
  if (folder) updateSettings({ lastFolder: folder });
}

// Frame Grabber preferences (crop mode + rect) live alongside the download
// settings so a chosen aspect ratio survives restarts.
function getFramePrefs() {
  return getSettings().frameGrabber || {};
}

function setFramePrefs(patch) {
  const next = { ...getFramePrefs(), ...patch };
  updateSettings({ frameGrabber: next });
  return next;
}

// ---------- Tool versions ----------

function probeVersion(binary, args, parse) {
  try {
    const out = execFileSync(binary, args, { encoding: "utf8", timeout: 10000 });
    return parse(out.trim()) || null;
  } catch (e) {
    return null;
  }
}

// Resolved once per launch — these binaries don't change under a running app,
// and shelling out on every render would be wasteful.
let toolVersionsCache = null;

function getToolVersions() {
  if (toolVersionsCache) return toolVersionsCache;
  toolVersionsCache = {
    ytDlp: probeVersion(YT_DLP, ["--version"], (out) => out.split("\n")[0]),
    ffmpeg: probeVersion(FFMPEG, ["-version"], (out) => {
      const m = /^ffmpeg version (\S+)/.exec(out);
      return m ? m[1] : null;
    }),
    ytDlpPath: YT_DLP,
    ffmpegPath: FFMPEG,
  };
  return toolVersionsCache;
}

// ---------- Job cancellation ----------

// Every child process a job spawns is tracked here so the renderer can kill it
// when the user dismisses the card. Without this, removing a running card would
// leave an orphaned yt-dlp/ffmpeg writing to disk with nothing listening.
const activeJobs = new Map();

function trackProc(jobId, proc) {
  if (!jobId) return proc;
  let entry = activeJobs.get(jobId);
  if (!entry) {
    entry = { procs: new Set(), cancelled: false };
    activeJobs.set(jobId, entry);
  }
  entry.procs.add(proc);
  proc.on("close", () => entry.procs.delete(proc));
  // The user may have hit dismiss between stages of a multi-process job.
  if (entry.cancelled) {
    try {
      proc.kill("SIGKILL");
    } catch (e) {
      /* already gone */
    }
  }
  return proc;
}

// Unmerged streams land beside the target as "<base>.f<id>.<ext>".
function findStreamLeftovers(filepath) {
  const dir = path.dirname(filepath);
  const base = path.basename(filepath, path.extname(filepath));
  try {
    return fs.readdirSync(dir).filter((name) => new RegExp(`^${escapeRegExp(base)}\\.f\\d+\\.`).test(name));
  } catch (e) {
    return [];
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// yt-dlp leaves .part / .ytdl scratch files behind when killed mid-transfer,
// plus any already-finished stream of a merged download.
function removePartials(filepath) {
  if (!filepath) return;
  for (const candidate of [filepath, `${filepath}.part`, `${filepath}.ytdl`]) {
    try {
      if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
    } catch (e) {
      /* best effort */
    }
  }
}

function jobCancelled(jobId) {
  const entry = activeJobs.get(jobId);
  return Boolean(entry && entry.cancelled);
}

function finishJob(jobId) {
  if (jobId) activeJobs.delete(jobId);
}

function cancelJob(jobId) {
  if (!jobId) return { ok: false };
  let entry = activeJobs.get(jobId);
  if (!entry) {
    // Cancel can arrive before the first process spawns; record the intent so
    // trackProc kills it on arrival. finishJob() clears this either way.
    entry = { procs: new Set(), cancelled: true };
    activeJobs.set(jobId, entry);
    setTimeout(() => finishJob(jobId), 60000).unref?.();
    return { ok: true };
  }
  entry.cancelled = true;
  for (const proc of entry.procs) {
    try {
      proc.kill("SIGKILL");
    } catch (e) {
      /* already exited */
    }
  }
  // Deliberately NOT deleted here — the close handlers still need to read the
  // cancelled flag to skip their error reporting and clean up partial output.
  // finishJob() in the job's .finally() does the removal.
  return { ok: true };
}

// ---------- Path safety ----------

function safeFolder(raw) {
  const folder = path.normalize((raw || "").trim() || DEFAULT_DOWNLOAD_DIR);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function safeFilename(raw) {
  let name = path.basename((raw || "").trim());
  name = name.replace(/[/\\:*?"<>|]/g, "");
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

function uniquePath(folder, filenameBase, ext) {
  let candidate = path.join(folder, `${filenameBase}${ext}`);
  if (!fs.existsSync(candidate)) return { filepath: candidate, filenameBase };
  let n = 1;
  while (true) {
    const base = `${filenameBase} (${n})`;
    candidate = path.join(folder, `${base}${ext}`);
    if (!fs.existsSync(candidate)) return { filepath: candidate, filenameBase: base };
    n += 1;
  }
}

// ---------- Quality labelling ----------

// YouTube encodes every rung at a standard width and labels it by that rung, so
// a 1.9:1 cinemascope trailer's "2160p" is really 3840x2026. Labelling by raw
// pixel height would show "2026p", which matches nothing the user saw on the
// site. Width identifies the rung regardless of aspect ratio.
const QUALITY_LADDER = [
  [7680, 4320],
  [3840, 2160],
  [2560, 1440],
  [1920, 1080],
  [1280, 720],
  [854, 480],
  [640, 360],
  [426, 240],
  [256, 144],
];

function qualityTier(format) {
  // yt-dlp already carries the site's own label ("2160p60") when it knows it.
  const note = /^(\d{3,4})p/.exec(String(format.format_note || ""));
  if (note) return parseInt(note[1], 10);

  if (format.width) {
    let best = null;
    let bestDiff = Infinity;
    for (const [width, tier] of QUALITY_LADDER) {
      const diff = Math.abs(format.width - width);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = tier;
      }
    }
    // Only trust the ladder for a close match; otherwise fall back to height.
    if (best !== null && bestDiff <= format.width * 0.06) return best;
  }
  return format.height || null;
}

function qualityTag(tier) {
  if (tier >= 4320) return "8K";
  if (tier >= 2160) return "4K";
  if (tier >= 1080) return "HD";
  return null;
}

function buildResolutions(formats) {
  // Keep the tallest real height per rung: that height is what the format
  // selector filters on, while the tier is what we show.
  const byTier = new Map();
  for (const f of formats || []) {
    if (!f.vcodec || f.vcodec === "none" || !f.height) continue;
    const tier = qualityTier(f) || f.height;
    const existing = byTier.get(tier);
    if (!existing || f.height > existing.height) {
      byTier.set(tier, { tier, height: f.height });
    }
  }
  return [...byTier.values()]
    .sort((a, b) => b.tier - a.tier)
    .map(({ tier, height }) => ({ height, tier, label: `${tier}p`, tag: qualityTag(tier) }));
}

// ---------- yt-dlp info ----------

function fetchInfo(url) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YT_DLP, ["--dump-json", "--no-warnings", "--skip-download", "--no-playlist", url]);
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("close", (code) => {
      if (code !== 0) {
        const lines = stderr.trim().split("\n");
        reject(new Error(lines[lines.length - 1] || "Could not read that link."));
        return;
      }
      try {
        const data = JSON.parse(stdout.split("\n")[0]);
        const resolutions = buildResolutions(data.formats);
        const hasAudioOnly = (data.formats || []).some(
          (f) => (!f.vcodec || f.vcodec === "none") && f.acodec && f.acodec !== "none"
        );
        resolve({
          title: data.title,
          thumbnail: data.thumbnail,
          duration: data.duration,
          uploader: data.uploader,
          site: data.extractor_key || data.extractor,
          resolutions,
          has_audio_only: hasAudioOnly,
          suggested_filename: safeFilename(data.title || "video"),
        });
      } catch (e) {
        reject(new Error("Could not parse video info."));
      }
    });
    proc.on("error", (e) => reject(e));
  });
}

// ---------- Format selectors ----------

function videoFormatArgs(choice, container) {
  const heightFilter = choice === "best" ? "" : `[height<=${parseInt(choice, 10)}]`;
  let selector;
  if (container === "mp4") {
    selector =
      `bestvideo${heightFilter}[ext=mp4]+bestaudio[ext=m4a]` +
      `/best${heightFilter}[ext=mp4]` +
      `/bestvideo${heightFilter}+bestaudio/best${heightFilter}`;
  } else if (container === "webm") {
    selector = `bestvideo${heightFilter}[ext=webm]+bestaudio[ext=webm]/bestvideo${heightFilter}+bestaudio/best${heightFilter}`;
  } else {
    selector = `bestvideo${heightFilter}+bestaudio/best${heightFilter}`;
  }
  return { args: ["-f", selector, "--merge-output-format", container], ext: `.${container}` };
}

function audioFormatArgs(codec) {
  const args = ["-f", "bestaudio/best", "-x", "--audio-format", codec];
  if (codec === "mp3") args.push("--audio-quality", "192K");
  return { args, ext: `.${codec}` };
}

// ---------- ffprobe helpers ----------

function probeDurationSeconds(filepath) {
  try {
    const out = execFileSync(FFPROBE, [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", filepath,
    ], { encoding: "utf8", timeout: 30000 });
    const n = parseFloat(out.trim());
    return Number.isFinite(n) ? n : null;
  } catch (e) {
    return null;
  }
}

function probeVideoCodec(filepath) {
  try {
    const out = execFileSync(FFPROBE, [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name",
      "-of", "default=noprint_wrappers=1:nokey=1", filepath,
    ], { encoding: "utf8", timeout: 30000 });
    return out.trim().toLowerCase() || null;
  } catch (e) {
    return null;
  }
}

const FFMPEG_TIME_RE = /^out_time_ms=(\d+)$/;
const FFMPEG_SPEED_RE = /^speed=\s*([\d.]+)x$/;

function ensureH264(filepath, container, onUpdate, jobId) {
  return new Promise((resolve) => {
    const codec = probeVideoCodec(filepath);
    if (codec === null || codec === "h264" || codec === "mjpeg") {
      resolve();
      return;
    }

    onUpdate({ status: "converting", label: `Re-encoding from ${codec} for compatibility…` });
    const duration = probeDurationSeconds(filepath);
    const tmpPath = `${filepath}.tmp.${container}`;
    const proc = trackProc(jobId, spawn(FFMPEG, [
      "-y", "-i", filepath,
      "-codec:v", "libx264", "-codec:a", "aac",
      "-progress", "pipe:1", "-nostats",
      tmpPath,
    ]));
    let speed = null;
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      const m = FFMPEG_TIME_RE.exec(line);
      if (m && duration) {
        const outSeconds = parseInt(m[1], 10) / 1_000_000;
        const pct = Math.min(Math.round((outSeconds / duration) * 1000) / 10, 99.9);
        onUpdate({
          percent: pct,
          label: `Re-encoding from ${codec} for compatibility… ${pct}%` + (speed ? ` (${speed}x)` : ""),
        });
      }
      const sm = FFMPEG_SPEED_RE.exec(line);
      if (sm) speed = sm[1];
    });
    proc.on("close", () => {
      // A cancelled re-encode leaves a partial temp file; discard it rather
      // than swapping it over the good download.
      if (jobCancelled(jobId)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch (e) {
          /* nothing written yet */
        }
        resolve();
        return;
      }
      if (fs.existsSync(tmpPath)) {
        fs.renameSync(tmpPath, filepath);
      }
      resolve();
    });
    proc.on("error", () => resolve());
  });
}

// ---------- Download ----------

function startDownload({ url, choice, format, folder, filename }, onUpdate, jobId) {
  const container = (format || "").toLowerCase();
  const safeFolderPath = safeFolder(folder);
  const filenameBase = safeFilename(filename);

  runDownload(url, choice, container, safeFolderPath, filenameBase, onUpdate, jobId)
    .catch((e) => {
      if (!jobCancelled(jobId)) onUpdate({ status: "error", error: e.message || String(e) });
    })
    .finally(() => finishJob(jobId));
}

async function runDownload(url, choice, container, folder, filenameBase, onUpdate, jobId) {
  let formatArgs, finalExt, resolvedContainer;
  if (choice === "audio") {
    resolvedContainer = null;
    const codec = AUDIO_FORMATS.has(container) ? container : "mp3";
    ({ args: formatArgs, ext: finalExt } = audioFormatArgs(codec));
  } else {
    resolvedContainer = VIDEO_FORMATS.has(container) ? container : "mp4";
    ({ args: formatArgs, ext: finalExt } = videoFormatArgs(choice, resolvedContainer));
  }

  let outtmpl, filepath;
  if (filenameBase) {
    const unique = uniquePath(folder, filenameBase, finalExt);
    filepath = unique.filepath;
    filenameBase = unique.filenameBase;
    outtmpl = path.join(folder, `${filenameBase}.%(ext)s`);
  } else {
    outtmpl = path.join(folder, "%(title).200B [%(id)s].%(ext)s");
    filepath = null;
    try {
      const probeOut = execFileSync(
        YT_DLP,
        ["--no-warnings", "--no-playlist", "--skip-download", "--print", "filename", "-o", outtmpl, ...formatArgs, url],
        { encoding: "utf8", timeout: 30000 }
      );
      const base = probeOut.trim().split("\n")[0];
      if (base) filepath = base.replace(/\.[^./]+$/, "") + finalExt;
    } catch (e) {
      // fall through with filepath unknown; we'll still report basename "file"
    }
  }

  await new Promise((resolve, reject) => {
    const proc = trackProc(jobId, spawn(
      YT_DLP,
      [
        "--no-warnings", "--no-playlist", "--newline",
        // Explicit location so the merge never depends on PATH.
        "--ffmpeg-location", FFMPEG,
        "-o", outtmpl,
        "--progress-template",
        "download:PROGRESS %(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.speed)s|%(progress.eta)s",
        ...formatArgs,
        url,
      ],
      { env: toolEnv({ PYTHONUNBUFFERED: "1" }) }
    ));

    const progressRe = /^PROGRESS (\S+)\|(\S+)\|(\S+)\|(\S+)$/;
    let lastPercent = 0;
    const stderrLines = [];

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      const m = progressRe.exec(line);
      if (m) {
        const downloaded = parseFloat(m[1]);
        const total = parseFloat(m[2]);
        const speed = parseFloat(m[3]);
        const pct = downloaded && total ? Math.round((downloaded / total) * 1000) / 10 : lastPercent;
        lastPercent = pct;
        const speedStr = speed ? `${(speed / 1024 / 1024).toFixed(1)} MB/s` : "";
        onUpdate({ status: "downloading", percent: pct, label: `Downloading… ${pct || 0}% ${speedStr}`.trim() });
      } else if (line.startsWith("[Merger]") || line.startsWith("[ExtractAudio]")) {
        onUpdate({ status: "merging", label: "Merging audio + video…" });
      }
    });

    proc.stderr.on("data", (d) => stderrLines.push(...d.toString().split("\n")));

    proc.on("close", async (code) => {
      // A killed process reports a non-zero code; that is the user dismissing
      // the card, not a failure worth surfacing.
      if (jobCancelled(jobId)) {
        removePartials(filepath);
        resolve();
        return;
      }
      if (code !== 0) {
        const trimmed = stderrLines.map((l) => l.trim()).filter(Boolean);
        reject(new Error(trimmed[trimmed.length - 1] || "Download failed."));
        return;
      }

      // yt-dlp exits 0 even when it skips merging video+audio (it only warns,
      // and --no-warnings hides that), which would otherwise have us report a
      // file that was never written. Trust the filesystem, not the exit code.
      if (filepath && !fs.existsSync(filepath)) {
        const leftovers = findStreamLeftovers(filepath);
        if (leftovers.length) {
          reject(
            new Error(
              "Downloaded the video and audio streams but couldn't merge them — ffmpeg wasn't usable. " +
                "Install it with `brew install ffmpeg`, then retry."
            )
          );
        } else {
          reject(new Error("Download finished but no output file was produced."));
        }
        return;
      }

      if (resolvedContainer && (resolvedContainer === "mp4" || resolvedContainer === "mov") && filepath && fs.existsSync(filepath)) {
        await ensureH264(filepath, resolvedContainer, onUpdate, jobId);
      }
      if (jobCancelled(jobId)) {
        resolve();
        return;
      }

      onUpdate({
        status: "done",
        percent: 100,
        filename: filepath ? path.basename(filepath) : "file",
        filepath,
        folder,
      });
      resolve();
    });
    proc.on("error", reject);
  });
}

// ---------- Convert ----------

function startConvert({ input_path: inputPath, format, folder, filename }, onUpdate, jobId) {
  const fmt = (format || "mp4").toLowerCase();
  if (!inputPath || !fs.existsSync(inputPath)) {
    onUpdate({ status: "error", error: "Pick a valid file first." });
    return;
  }
  if (!CONVERT_CODEC_ARGS[fmt]) {
    onUpdate({ status: "error", error: `Unsupported format: ${fmt}` });
    return;
  }

  let safeFolderPath;
  try {
    safeFolderPath = safeFolder(folder || path.dirname(inputPath));
  } catch (e) {
    onUpdate({ status: "error", error: `Can't use that folder: ${e.message}` });
    return;
  }

  const defaultName = path.basename(inputPath, path.extname(inputPath));
  let filenameBase = safeFilename(filename) || defaultName;
  const unique = uniquePath(safeFolderPath, filenameBase, `.${fmt}`);
  filenameBase = unique.filenameBase;

  runConvert(inputPath, fmt, safeFolderPath, filenameBase, onUpdate, jobId)
    .catch((e) => {
      if (!jobCancelled(jobId)) onUpdate({ status: "error", error: e.message || String(e) });
    })
    .finally(() => finishJob(jobId));
}

async function runConvert(inputPath, fmt, folder, filenameBase, onUpdate, jobId) {
  const outputPath = path.join(folder, `${filenameBase}.${fmt}`);
  const duration = probeDurationSeconds(inputPath);

  await new Promise((resolve, reject) => {
    const proc = trackProc(jobId, spawn(
      FFMPEG,
      ["-y", "-i", inputPath, ...CONVERT_CODEC_ARGS[fmt], "-progress", "pipe:1", "-nostats", outputPath],
      { env: toolEnv({ PYTHONUNBUFFERED: "1" }) }
    ));
    let speed = null;
    const stderrLines = [];

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      const m = FFMPEG_TIME_RE.exec(line);
      if (m && duration) {
        const outSeconds = parseInt(m[1], 10) / 1_000_000;
        const pct = Math.min(Math.round((outSeconds / duration) * 1000) / 10, 99.9);
        onUpdate({
          status: "converting",
          percent: pct,
          label: `Converting… ${pct}%` + (speed ? ` (${speed}x realtime)` : ""),
        });
      }
      const sm = FFMPEG_SPEED_RE.exec(line);
      if (sm) speed = sm[1];
    });
    proc.stderr.on("data", (d) => stderrLines.push(...d.toString().split("\n")));

    proc.on("close", (code) => {
      if (jobCancelled(jobId)) {
        // Drop the half-written output so a cancelled convert leaves nothing.
        try {
          fs.unlinkSync(outputPath);
        } catch (e) {
          /* nothing written yet */
        }
        resolve();
        return;
      }
      if (code !== 0) {
        const trimmed = stderrLines.map((l) => l.trim()).filter(Boolean);
        reject(new Error(trimmed[trimmed.length - 1] || "Conversion failed."));
        return;
      }
      onUpdate({ status: "done", percent: 100, filename: path.basename(outputPath), filepath: outputPath, folder });
      resolve();
    });
    proc.on("error", reject);
  });
}

module.exports = {
  DEFAULT_DOWNLOAD_DIR,
  FFMPEG,
  FFPROBE,
  toolEnv,
  uniquePath,
  getSettings,
  updateSettings,
  getDefaultFolder,
  rememberFolder,
  getFramePrefs,
  setFramePrefs,
  getToolVersions,
  cancelJob,
  fetchInfo,
  startDownload,
  startConvert,
  newJobId: () => crypto.randomUUID(),
};
