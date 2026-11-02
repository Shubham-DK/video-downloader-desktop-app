const { spawn, execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { FFMPEG, uniquePath, getSettings, updateSettings } = require("./backend");

// GIF is left out on purpose: re-encoding through a canvas keeps only the first
// frame, which would silently turn an animation into a still.
const IMAGE_EXTENSIONS = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "avif",
  "bmp",
  "heic",
  "heif",
  "tif",
  "tiff",
];
const IMAGE_EXT = new Set(IMAGE_EXTENSIONS.map((e) => `.${e}`));

// Chromium can't decode these, so macOS's own `sips` turns them into a PNG the
// renderer can draw. The converted copy is cached for the session because the
// same file is read again for its thumbnail, the preview and the final save.
const NEEDS_SIPS = new Set([".heic", ".heif", ".tif", ".tiff"]);
const SIPS = "/usr/bin/sips";
const MAX_FILES = 2000;

const MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
};

const OUTPUT_EXT = { jpg: ".jpg", webp: ".webp", png: ".png" };

// ---------- prefs ----------

function getImagePrefs() {
  return getSettings().imageCompressor || {};
}

function setImagePrefs(patch) {
  const next = { ...getImagePrefs(), ...patch };
  updateSettings({ imageCompressor: next });
  return next;
}

// ---------- listing ----------

function describe(filepath, stat) {
  const ext = path.extname(filepath).toLowerCase();
  return { path: filepath, name: path.basename(filepath), size: stat.size, ext: ext.slice(1) };
}

// Dropped items can be any mix of files and folders; folders are walked
// recursively (hidden entries skipped) so a whole shoot can go in at once.
function expandPaths(paths) {
  const out = [];
  const seen = new Set();
  const visit = (p) => {
    if (out.length >= MAX_FILES) return;
    let stat;
    try {
      stat = fs.statSync(p);
    } catch (e) {
      return;
    }
    if (stat.isDirectory()) {
      let names = [];
      try {
        names = fs.readdirSync(p).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      } catch (e) {
        return;
      }
      for (const name of names) {
        if (!name.startsWith(".")) visit(path.join(p, name));
      }
      return;
    }
    if (!stat.isFile() || !IMAGE_EXT.has(path.extname(p).toLowerCase()) || seen.has(p)) return;
    seen.add(p);
    out.push(describe(p, stat));
  };
  for (const p of paths || []) visit(p);
  return { files: out, truncated: out.length >= MAX_FILES };
}

// ---------- reading ----------

let tempDir = null;
const sipsCache = new Map();

function scratchDir() {
  if (!tempDir) tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "creator-toolkit-images-"));
  return tempDir;
}

function sipsToPng(filepath) {
  const cached = sipsCache.get(filepath);
  if (cached && fs.existsSync(cached)) return Promise.resolve(cached);
  const target = path.join(scratchDir(), `${crypto.randomUUID()}.png`);
  return new Promise((resolve, reject) => {
    execFile(
      SIPS,
      ["-s", "format", "png", filepath, "--out", target],
      { timeout: 120000 },
      (err) => {
        if (err || !fs.existsSync(target)) {
          reject(new Error(`Could not read ${path.basename(filepath)}.`));
          return;
        }
        sipsCache.set(filepath, target);
        resolve(target);
      }
    );
  });
}

async function readImage(filepath) {
  const ext = path.extname(filepath).toLowerCase();
  if (!IMAGE_EXT.has(ext)) throw new Error("That isn't an image this tool can read.");
  if (NEEDS_SIPS.has(ext)) {
    const png = await sipsToPng(filepath);
    return { bytes: fs.readFileSync(png), mime: "image/png" };
  }
  return { bytes: fs.readFileSync(filepath), mime: MIME[ext] || "application/octet-stream" };
}

// ---------- PNG ----------

// Chromium's canvas PNG encoder favours speed over size, so PNGs are always
// re-encoded here at maximum compression. `quantize` maps the picture onto a
// 256-colour palette (the same idea as pngquant), which is where nearly all of
// a PNG's savings come from; transparency survives as a tRNS chunk.
function encodePng(bytes, quantize) {
  const args = ["-v", "error", "-f", "png_pipe", "-i", "pipe:0"];
  if (quantize) {
    args.push(
      "-filter_complex",
      "split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a"
    );
  }
  args.push(
    "-frames:v",
    "1",
    "-c:v",
    "png",
    "-compression_level",
    "9",
    "-pred",
    "mixed",
    "-f",
    "image2pipe",
    "pipe:1"
  );

  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    const chunks = [];
    let stderr = "";
    proc.stdout.on("data", (d) => chunks.push(d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) {
        const lines = stderr.trim().split("\n").filter(Boolean);
        reject(new Error(lines[lines.length - 1] || "PNG compression failed."));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    // EPIPE if ffmpeg dies early; the close handler reports the real error.
    proc.stdin.on("error", () => {});
    proc.stdin.end(Buffer.from(bytes));
  });
}

// ---------- saving ----------

// Never overwrites anything: beside the original the file gets a
// "-compressed" suffix, and in a chosen folder a clash gets " (1)". A redacted
// copy is always named "-redacted", even in a chosen folder, so it can't be
// mistaken for (or confused with) the unmasked original.
function saveCompressed({ source, bytes, format, folder, redacted }) {
  const ext = OUTPUT_EXT[format];
  if (!ext) throw new Error("Unknown output format.");
  const base = path.basename(source, path.extname(source));
  const dir = folder || path.dirname(source);
  fs.mkdirSync(dir, { recursive: true });
  const name = redacted ? `${base}-redacted` : folder ? base : `${base}-compressed`;
  const { filepath } = uniquePath(dir, name, ext);
  if (path.resolve(filepath) === path.resolve(source))
    throw new Error("Refusing to overwrite the original.");
  const buf = Buffer.from(bytes);
  fs.writeFileSync(filepath, buf);
  return { filepath, filename: path.basename(filepath), folder: dir, size: buf.length };
}

function cleanup() {
  if (!tempDir) return;
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (e) {
    /* best effort */
  }
  tempDir = null;
  sipsCache.clear();
}

module.exports = {
  IMAGE_EXTENSIONS,
  getImagePrefs,
  setImagePrefs,
  expandPaths,
  readImage,
  encodePng,
  saveCompressed,
  cleanup,
};
