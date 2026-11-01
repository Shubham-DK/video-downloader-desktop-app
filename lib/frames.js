const { spawn, execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const { FFMPEG, FFPROBE, uniquePath } = require("./backend");
const { toSdr, isHdrTransfer } = require("./hdr");

const THUMB_WORKERS = 4;

function lastLine(text) {
  const lines = (text || "").trim().split("\n").map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] || "";
}

function parseRate(raw) {
  if (!raw) return null;
  const [num, den] = String(raw).split("/");
  const n = parseFloat(num);
  const d = den === undefined ? 1 : parseFloat(den);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0 || n === 0) return null;
  return n / d;
}

// ---------- probing ----------

function probeVideo(filepath) {
  return new Promise((resolve, reject) => {
    execFile(
      FFPROBE,
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries",
        "stream=width,height,r_frame_rate,avg_frame_rate,codec_name,nb_frames,color_transfer,color_primaries:stream_side_data=rotation:format=duration",
        "-of", "json",
        filepath,
      ],
      { timeout: 30000, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) {
          reject(new Error("Could not read that video."));
          return;
        }
        let data;
        try {
          data = JSON.parse(stdout);
        } catch (e) {
          reject(new Error("Could not read that video."));
          return;
        }
        const stream = (data.streams || [])[0];
        if (!stream) {
          reject(new Error("That file has no video track."));
          return;
        }
        const duration = parseFloat((data.format || {}).duration);
        const fps = parseRate(stream.avg_frame_rate) || parseRate(stream.r_frame_rate);
        const nbFrames = parseInt(stream.nb_frames, 10);
        // Phone clips store landscape pixels plus a rotation tag; ffmpeg and the
        // player both apply it, so report the dimensions as displayed.
        const rot = (stream.side_data_list || []).find((d) => d.rotation !== undefined);
        const turned = rot && Math.abs(Math.round(Number(rot.rotation))) % 180 === 90;
        resolve({
          duration: Number.isFinite(duration) && duration > 0 ? duration : null,
          rotated: !!(rot && Math.round(Number(rot.rotation)) % 360 !== 0),
          width: (turned ? stream.height : stream.width) || null,
          height: (turned ? stream.width : stream.height) || null,
          fps: fps || null,
          codec: stream.codec_name || null,
          transfer: stream.color_transfer || null,
          primaries: stream.color_primaries || null,
          hdr: isHdrTransfer(stream.color_transfer),
          frame_count: Number.isFinite(nbFrames) && nbFrames > 0 ? nbFrames : null,
        });
      }
    );
  });
}

// ---------- ffmpeg image helpers ----------

function ffmpegImageBuffer(args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    const chunks = [];
    let stderr = "";
    const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);

    proc.stdout.on("data", (c) => chunks.push(c));
    proc.stderr.on("data", (d) => {
      stderr += d;
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length === 0) {
        reject(new Error(lastLine(stderr) || "Could not read a frame at that point."));
        return;
      }
      resolve(buf);
    });
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function ffmpegToFile(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    let stderr = "";
    const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
    proc.stderr.on("data", (d) => {
      stderr += d;
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(lastLine(stderr) || "Saving the frame failed."));
        return;
      }
      resolve();
    });
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function jpegDataUri(buf) {
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

// Seeking with -ss *before* -i is the fast path, and ffmpeg still lands on the
// first frame whose pts >= the requested time, so it matches what the player
// shows at that timestamp.
function seekArgs(filepath, time) {
  return ["-hide_banner", "-loglevel", "error", "-ss", String(Math.max(0, time)), "-i", filepath];
}

// ---------- filmstrip ----------

function thumbTimes(duration, count) {
  const times = [];
  const end = Math.max(0, duration - 0.05);
  for (let i = 0; i < count; i += 1) {
    times.push(Math.min((duration * (i + 0.5)) / count, end));
  }
  return times;
}

// Pulls `count` evenly spaced thumbnails, reporting each one as it lands so the
// strip fills in progressively instead of after the whole pass.
async function extractFilmstrip(filepath, { count, duration, height }, onThumb, isCancelled) {
  const times = thumbTimes(duration, count);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const i = cursor;
      cursor += 1;
      if (i >= times.length) return;
      if (isCancelled && isCancelled()) return;
      try {
        const buf = await ffmpegImageBuffer([
          ...seekArgs(filepath, times[i]),
          "-frames:v", "1", "-an", "-sn",
          "-vf", `scale=-2:${height}`,
          "-q:v", "6",
          "-f", "image2", "-vcodec", "mjpeg", "pipe:1",
        ], 30000);
        if (isCancelled && isCancelled()) return;
        onThumb(i, jpegDataUri(buf), times[i]);
      } catch (e) {
        onThumb(i, null, times[i]);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(THUMB_WORKERS, count) }, worker));
}

// ---------- single-frame preview (used when Chromium can't decode the file) ----------

async function snapshot(filepath, time, maxWidth = 1280) {
  const buf = await ffmpegImageBuffer([
    ...seekArgs(filepath, time),
    "-frames:v", "1", "-an", "-sn",
    "-vf", `scale='min(${maxWidth},iw)':-2`,
    "-q:v", "4",
    "-f", "image2", "-vcodec", "mjpeg", "pipe:1",
  ], 30000);
  return jpegDataUri(buf);
}

// ---------- capture ----------

function timecodeSlug(seconds) {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}-${pad(m)}-${pad(s)}-${pad(ms, 3)}`;
}

function evenFloor(n) {
  return Math.floor(n / 2) * 2;
}

function clampInt(n, lo, hi) {
  return Math.min(Math.max(Math.round(n), lo), hi);
}

// Largest even size that fits both the request and the source extent.
function evenFit(value, max) {
  return Math.min(evenFloor(max), Math.max(2, evenFloor(Math.round(value))));
}

// Turns a normalized {x,y,w,h} (0..1 of the frame) into an ffmpeg crop filter in
// source pixels. Returns null when the rect covers the whole frame.
function cropFilter(crop, width, height) {
  if (!crop || !width || !height) return null;
  if (!(crop.w > 0) || !(crop.h > 0)) return null;
  if (crop.w >= 0.999 && crop.h >= 0.999) return null;

  // Chroma-subsampled sources (yuv420p and friends) only accept even crop sizes
  // and offsets. ffmpeg would quietly round them itself, which would leave us
  // reporting dimensions the file doesn't have — so round here and report truth.
  const cw = evenFit(crop.w * width, width);
  const ch = evenFit(crop.h * height, height);
  const cx = evenFloor(clampInt(crop.x * width, 0, width - cw));
  const cy = evenFloor(clampInt(crop.y * height, 0, height - ch));
  return { filter: `crop=${cw}:${ch}:${cx}:${cy}`, width: cw, height: ch };
}

// Writes the frame at its native resolution, straight from the source stream —
// no scaling, and PNG by default so nothing is re-compressed lossily. A crop is
// a plain pixel selection on the decoded frame, so it stays just as lossless.
// Runs ffmpeg with raw pixels piped in; resolves once the image is written.
function ffmpegFromRaw(args, raw, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    let stderr = "";
    const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
    proc.stderr.on("data", (d) => {
      stderr += d;
    });
    proc.stdin.on("error", () => {});
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(lastLine(stderr) || "Saving the frame failed."));
      else resolve();
    });
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.stdin.end(raw);
  });
}

// hdr: "sdr" converts HLG/PQ footage to a normal sRGB picture; "keep" writes
// the pixels exactly as decoded.
async function captureFrame(filepath, time, format = "png", crop = null, hdr = "sdr") {
  if (!filepath || !fs.existsSync(filepath)) throw new Error("That video is no longer there.");
  const fmt = format === "jpg" ? "jpg" : "png";
  const folder = captureFolderFor(filepath);
  fs.mkdirSync(folder, { recursive: true });

  const info = await probeVideo(filepath);
  const cropped = crop ? cropFilter(crop, info.width, info.height) : null;

  const base = path.basename(filepath, path.extname(filepath));
  const { filepath: outPath } = uniquePath(folder, `${base}_${timecodeSlug(time)}`, `.${fmt}`);
  // 4:4:4 keeps full chroma and, unlike 4:2:0, imposes no even-dimension
  // constraint — so an odd-sized crop still writes exactly as framed.
  const encodeArgs = fmt === "jpg" ? ["-q:v", "1", "-pix_fmt", "yuvj444p"] : ["-compression_level", "3"];
  const width = cropped ? cropped.width : info.width;
  const height = cropped ? cropped.height : info.height;

  if (info.hdr && hdr !== "keep") {
    const raw = await ffmpegImageBuffer(
      [
        ...seekArgs(filepath, time),
        "-frames:v", "1", "-an", "-sn",
        ...(cropped ? ["-vf", cropped.filter] : []),
        "-pix_fmt", "rgb48le", "-f", "rawvideo", "-",
      ],
      120000
    );
    if (raw.length !== width * height * 6) throw new Error("That frame came back at an unexpected size.");
    const rgb = toSdr(raw, width * height, { transfer: info.transfer, primaries: info.primaries });
    await ffmpegFromRaw(
      [
        "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "-",
        "-frames:v", "1", ...encodeArgs, "-y", outPath,
      ],
      rgb
    );
  } else {
    await ffmpegToFile([
      ...seekArgs(filepath, time),
      "-frames:v", "1", "-an", "-sn",
      ...(cropped ? ["-vf", cropped.filter] : []),
      ...encodeArgs,
      "-y", outPath,
    ]);
  }

  return {
    filepath: outPath,
    filename: path.basename(outPath),
    folder,
    width: cropped ? cropped.width : null,
    height: cropped ? cropped.height : null,
    // The renderer previews the written file directly off disk.
    url: pathToFileURL(outPath).href,
  };
}

// Writes an edited image beside its source as "<name>_edit.<ext>", never over it.
function saveEdited(source, buffer, format) {
  if (!source || !fs.existsSync(source)) throw new Error("The original capture is no longer there.");
  const ext = format === "jpg" ? ".jpg" : ".png";
  const dir = path.dirname(source);
  const base = path.basename(source, path.extname(source)).replace(/_edit(?: \(\d+\))?$/, "");
  const { filepath } = uniquePath(dir, `${base}_edit`, ext);
  fs.writeFileSync(filepath, buffer);
  return {
    filepath,
    filename: path.basename(filepath),
    folder: dir,
    url: pathToFileURL(filepath).href,
  };
}

// ---------- Capture gallery ----------

const CAPTURE_EXT = new Set([".png", ".jpg", ".jpeg"]);
const LEGACY_CAPTURE_DIR = "frames";

// One folder per video: a single "frames" directory would mix the captures of
// every video that happens to share a parent folder.
function captureFolderFor(videoPath) {
  const base = path.basename(videoPath, path.extname(videoPath));
  return path.join(path.dirname(videoPath), `${base}-frames`);
}

// Recovers the capture time from the "<basename>_HH-MM-SS-mmm.ext" filename.
function timeFromCaptureName(filename) {
  const m = /_(\d{2})-(\d{2})-(\d{2})-(\d{3})\.[^.]+$/.exec(filename);
  if (!m) return null;
  const [, h, min, s, ms] = m;
  return Number(h) * 3600 + Number(min) * 60 + Number(s) + Number(ms) / 1000;
}

function readCaptureDir(folder, prefix) {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((name) => {
      if (!CAPTURE_EXT.has(path.extname(name).toLowerCase())) return false;
      return prefix ? name.startsWith(prefix) : true;
    })
    .map((name) => {
      const filepath = path.join(folder, name);
      let stat;
      try {
        stat = fs.statSync(filepath);
      } catch (e) {
        return null;
      }
      // pathToFileURL handles the encoding a raw "file://" + path would get
      // wrong (spaces, #, ? in filenames) — the renderer shows these directly.
      return {
        filepath,
        filename: name,
        folder,
        size: stat.size,
        mtime: stat.mtimeMs,
        time: timeFromCaptureName(name),
        url: pathToFileURL(filepath).href,
      };
    })
    .filter(Boolean);
}

// Every capture taken from this video, newest first. Also sweeps the old shared
// "frames" folder so captures taken before the per-video rename still show up.
function listCaptures(videoPath) {
  const prefix = `${path.basename(videoPath, path.extname(videoPath))}_`;
  const current = readCaptureDir(captureFolderFor(videoPath), null);
  const legacy = readCaptureDir(path.join(path.dirname(videoPath), LEGACY_CAPTURE_DIR), prefix);

  const seen = new Set(current.map((c) => c.filepath));
  return [...current, ...legacy.filter((c) => !seen.has(c.filepath))].sort((a, b) => b.mtime - a.mtime);
}

// Grid thumbnails. Pointing the grid at the originals means Chromium decodes
// dozens of 4K PNGs at once — ~30MB of bitmap each — which is what made the
// gallery crawl. These are a few KB apiece and arrive progressively.
async function buildCaptureThumbs(paths, height, onThumb, isCancelled) {
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const i = cursor;
      cursor += 1;
      if (i >= paths.length) return;
      if (isCancelled && isCancelled()) return;
      let thumb = null;
      try {
        const buf = await ffmpegImageBuffer(
          [
            "-hide_banner", "-loglevel", "error",
            "-i", paths[i],
            "-vf", `scale=-2:${height || 300}`,
            "-frames:v", "1", "-q:v", "4",
            "-f", "image2", "-vcodec", "mjpeg", "pipe:1",
          ],
          20000
        );
        thumb = jpegDataUri(buf);
      } catch (e) {
        /* one unreadable file shouldn't stall the rest of the grid */
      }
      if (isCancelled && isCancelled()) return;
      onThumb(i, thumb);
    }
  };
  await Promise.all(Array.from({ length: Math.min(THUMB_WORKERS, paths.length || 1) }, worker));
}

module.exports = {
  listCaptures,
  buildCaptureThumbs,
  captureFolderFor,
  probeVideo,
  extractFilmstrip,
  snapshot,
  captureFrame,
  saveEdited,
};
