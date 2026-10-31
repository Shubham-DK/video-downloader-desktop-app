// Sound Library: scans a folder of sound effects, measures each file with
// ffmpeg, sorts it offline with keyword rules, and (optionally) refines the
// result through lib/ai.js. The index lives in its own file because it is a
// database, not a preference — everything else goes in settings.json.
const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");
const { pathToFileURL } = require("url");
const { app } = require("electron");
const backend = require("./backend");
const ai = require("./ai");
const { taxonomy, CATEGORY_BY_ID, normCategory, findSub, catIdFor } = require("./ucs");
const license = require("./license");
const crypto = require("crypto");

const { FFMPEG, FFPROBE } = backend;

const AUDIO_EXT = new Set([
  ".wav", ".mp3", ".aif", ".aiff", ".flac", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".wma", ".caf",
]);
const SAMPLE_RATE = 16000;
const FRAME = 160; // 10 ms at 16 kHz
const WAVE_BINS = 160;
const MAX_DECODE_SECONDS = 60;
const ANALYZE_CONCURRENCY = 4;
const CLASSIFY_CONCURRENCY = 2;
const MAX_DEPTH = 12;

// Categories used before the library moved to the official UCS table.
const LEGACY = {
  WHOOSH: ["SWOOSHES", "WHOOSH"], MOVEMENT: ["SWOOSHES", "SWISH"], IMPACT: ["DESIGNED", "IMPACT"], EXPLOSION: ["EXPLOSIONS"],
  RISER: ["DESIGNED", "RISER"], DRONE: ["DESIGNED", "DRONE"], STINGER: ["DESIGNED", "STINGER"], HORROR: ["DESIGNED", "EERIE"],
  UI: ["USER INTERFACE"], GLITCH: ["USER INTERFACE", "GLITCH"], FEET: ["FOOTSTEPS"], LOCKS: ["DOORS", "HARDWARE"],
  LIQUID: ["WATER"], FOOD: ["FOOD & DRINK"],
};
const TAXONOMY_VERSION = 2;

// ---------- index persistence ----------

let lib = null;
let saveTimer = null;

function libPath() {
  return path.join(app.getPath("userData"), "sfx-library.json");
}

function migrateTaxonomy(l) {
  for (const root of Object.values(l.roots)) {
    for (const e of Object.values((root && root.files) || {})) {
      const c = e && e.cls;
      if (!c || !c.category) continue;
      const legacy = LEGACY[c.category];
      if (legacy) {
        c.category = legacy[0];
        c.sub = legacy[1] || "";
      } else if (!CATEGORY_BY_ID.has(c.category)) {
        c.category = normCategory(c.category);
        c.sub = "";
      }
      if (c.category) {
        const hit = findSub(c.category, c.sub);
        c.sub = hit ? hit.n : "";
        c.catId = catIdFor(c.category, c.sub);
      } else {
        e.cls = null;
      }
    }
  }
  l.tax = TAXONOMY_VERSION;
}

function load() {
  if (lib) return lib;
  try {
    lib = JSON.parse(fs.readFileSync(libPath(), "utf8"));
  } catch (e) {
    lib = null;
  }
  if (!lib || typeof lib !== "object" || !lib.roots) lib = { version: 1, root: null, roots: {} };
  if (lib.tax !== TAXONOMY_VERSION) migrateTaxonomy(lib);
  return lib;
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!lib) return;
  try {
    const tmp = `${libPath()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(lib));
    fs.renameSync(tmp, libPath());
  } catch (e) {
    /* a failed save costs a re-analysis, never the user's audio */
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}

function files() {
  const l = load();
  if (!l.root) return {};
  if (!l.roots[l.root]) l.roots[l.root] = { files: {} };
  return l.roots[l.root].files;
}

function toRow(e) {
  const abs = path.join(load().root, e.rel);
  return {
    rel: e.rel,
    name: path.basename(e.rel),
    folder: path.dirname(e.rel) === "." ? "" : path.dirname(e.rel),
    path: abs,
    url: pathToFileURL(abs).href,
    size: e.size,
    a: e.a || null,
    w: e.w || null,
    cls: e.cls || null,
    lic: e.lic || null,
    fav: !!e.fav,
    note: e.note || "",
    missing: !!e.missing,
  };
}

function allRows() {
  return Object.values(files()).map(toRow);
}

function getRoot() {
  return load().root;
}

function setRoot(root) {
  const l = load();
  l.root = root;
  if (!l.roots[root]) l.roots[root] = { files: {} };
  scheduleSave();
}

// ---------- scanning ----------

async function walk(root) {
  const found = [];
  async function visit(dir, depth) {
    if (depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const ent of entries) {
      // Hidden files and macOS "._" resource forks are never real audio.
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await visit(full, depth + 1);
      } else if (ent.isFile() && AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) {
        try {
          const st = await fs.promises.stat(full);
          found.push({ rel: path.relative(root, full), size: st.size, mtimeMs: Math.round(st.mtimeMs) });
        } catch (e) {
          /* vanished mid-scan */
        }
      }
    }
  }
  await visit(root, 0);
  return found;
}

// ---------- ffmpeg analysis ----------

function probe(filepath) {
  return new Promise((resolve) => {
    execFile(
      FFPROBE,
      [
        "-v", "error", "-select_streams", "a:0",
        "-show_entries", "format=duration,bit_rate:format_tags:stream=codec_name,sample_rate,channels:stream_tags",
        "-of", "json", filepath,
      ],
      { timeout: 20000, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          resolve(null);
        }
      }
    );
  });
}

function decodePcm(filepath) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, [
      "-hide_banner", "-loglevel", "error", "-i", filepath, "-vn", "-ac", "1", "-ar", String(SAMPLE_RATE),
      "-t", String(MAX_DECODE_SECONDS), "-f", "f32le", "pipe:1",
    ]);
    const chunks = [];
    const timer = setTimeout(() => proc.kill("SIGKILL"), 60000);
    proc.stdout.on("data", (c) => chunks.push(c));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on("close", () => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      // Copy so the Float32Array view is 4-byte aligned regardless of pooling.
      const bytes = Math.floor(buf.length / 4) * 4;
      const ab = new ArrayBuffer(bytes);
      Buffer.from(ab).set(buf.subarray(0, bytes));
      resolve(new Float32Array(ab));
    });
  });
}

// In-place iterative radix-2 FFT.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const FFT_SIZE = 512;
const HANN = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));

function spectralStats(x, from, to) {
  const span = Math.max(1, to - from - FFT_SIZE);
  const windows = Math.min(24, Math.max(1, Math.floor(span / FFT_SIZE)));
  let centroid = 0;
  let bass = 0;
  let flat = 0;
  let used = 0;
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const hz = SAMPLE_RATE / FFT_SIZE;
  for (let w = 0; w < windows; w += 1) {
    const start = from + Math.floor((span * w) / windows);
    for (let i = 0; i < FFT_SIZE; i += 1) {
      re[i] = (x[start + i] || 0) * HANN[i];
      im[i] = 0;
    }
    fft(re, im);
    let total = 0;
    let weighted = 0;
    let low = 0;
    let logSum = 0;
    const bins = FFT_SIZE / 2;
    for (let k = 1; k < bins; k += 1) {
      const p = re[k] * re[k] + im[k] * im[k] + 1e-12;
      total += p;
      weighted += p * k * hz;
      if (k * hz < 250) low += p;
      logSum += Math.log(p);
    }
    if (total < 1e-9) continue;
    centroid += weighted / total;
    bass += low / total;
    flat += Math.exp(logSum / (bins - 1)) / (total / (bins - 1));
    used += 1;
  }
  if (!used) return { centroid: 0, bass: 0, flat: 0 };
  return { centroid: centroid / used, bass: bass / used, flat: flat / used };
}

function r(v, digits = 0) {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function featuresFromPcm(x) {
  const n = x.length;
  const frames = Math.ceil(n / FRAME);
  if (!frames) return { silent: true, wave: null };

  const env = new Float32Array(frames);
  let peak = 0;
  let sumSq = 0;
  for (let f = 0; f < frames; f += 1) {
    let s = 0;
    const end = Math.min(n, (f + 1) * FRAME);
    for (let i = f * FRAME; i < end; i += 1) {
      const v = x[i];
      s += v * v;
      const av = Math.abs(v);
      if (av > peak) peak = av;
    }
    sumSq += s;
    env[f] = Math.sqrt(s / (end - f * FRAME));
  }

  // Waveform thumbnail: max |sample| per bin, normalised to a byte.
  const wave = new Uint8Array(WAVE_BINS);
  if (peak > 1e-6) {
    for (let b = 0; b < WAVE_BINS; b += 1) {
      const from = Math.floor((b * n) / WAVE_BINS);
      const to = Math.max(from + 1, Math.floor(((b + 1) * n) / WAVE_BINS));
      let m = 0;
      for (let i = from; i < to; i += 1) {
        const av = Math.abs(x[i]);
        if (av > m) m = av;
      }
      wave[b] = Math.min(255, Math.round((m / peak) * 255));
    }
  }
  const waveB64 = Buffer.from(wave).toString("base64");

  let envMax = 0;
  let peakIdx = 0;
  for (let f = 0; f < frames; f += 1) {
    if (env[f] > envMax) {
      envMax = env[f];
      peakIdx = f;
    }
  }
  if (peak < 1e-5 || envMax < 1e-6) return { silent: true, wave: waveB64 };

  let onset = 0;
  while (onset < frames && env[onset] < envMax * 0.1) onset += 1;
  let attackEnd = onset;
  while (attackEnd < frames && env[attackEnd] < envMax * 0.9) attackEnd += 1;
  let last = frames - 1;
  while (last > peakIdx && env[last] < envMax * 0.0316) last -= 1; // -30 dB
  const active = Math.max(1, last - onset + 1);

  const third = Math.max(1, Math.floor(active / 3));
  const mean = (from, to) => {
    let s = 0;
    for (let i = from; i < to; i += 1) s += env[i];
    return s / Math.max(1, to - from);
  };
  const early = mean(onset, onset + third);
  const late = mean(last - third + 1, last + 1);
  const ratio = late / Math.max(early, 1e-9);
  const rel = (peakIdx - onset) / active;
  const midMean = mean(onset, last + 1);
  let variance = 0;
  for (let i = onset; i <= last; i += 1) variance += (env[i] - midMean) ** 2;
  const variation = Math.sqrt(variance / active) / Math.max(midMean, 1e-9);

  const attackMs = (attackEnd - onset) * 10;
  const activeMs = active * 10;
  let shape = "varied";
  if (attackMs <= 60 && rel < 0.2 && ratio < 0.5) shape = "impact";
  else if (rel > 0.6 && ratio > 2 && activeMs >= 800) shape = "riser";
  else if (rel >= 0.2 && rel <= 0.8 && early < envMax * 0.8 && late < envMax * 0.8 && activeMs < 8000) shape = "swell";
  else if (variation < 0.5 && activeMs >= 3000) shape = "sustained";
  else if (activeMs < 1000) shape = "burst";

  const spec = spectralStats(x, onset * FRAME, Math.min(n, (last + 1) * FRAME));
  return {
    silent: false,
    wave: waveB64,
    peakDb: r(20 * Math.log10(peak), 1),
    rmsDb: r(10 * Math.log10(sumSq / n + 1e-12), 1),
    attackMs,
    tailMs: Math.max(0, (last - peakIdx) * 10),
    activeMs,
    centroid: r(spec.centroid),
    bass: r(spec.bass, 2),
    flat: r(spec.flat, 2),
    shape,
  };
}

// The embedded tags that can say something about rights.
function licenseTags(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const key = k.toLowerCase();
    if (v && license.LICENSE_TAG_KEYS.includes(key)) out[key] = String(v).slice(0, 300);
  }
  return out;
}

async function analyzeFile(abs) {
  const info = await probe(abs);
  if (!info) throw new Error("unreadable");
  const stream = (info.streams || [])[0] || {};
  const fmt = info.format || {};
  const dur = parseFloat(fmt.duration);
  const pcm = await decodePcm(abs);
  const f = featuresFromPcm(pcm);

  // Embedded tags (BWF/ID3/iXML) sometimes carry a real description.
  const tags = {};
  for (const [k, v] of Object.entries({ ...(stream.tags || {}), ...(fmt.tags || {}) })) {
    const key = k.toLowerCase();
    if (["title", "comment", "description", "genre", "keywords", "album", "artist"].includes(key) && v) {
      tags[key] = String(v).slice(0, 120);
    }
  }

  const a = {
    dur: Number.isFinite(dur) ? r(dur, 3) : r(pcm.length / SAMPLE_RATE, 3),
    sr: parseInt(stream.sample_rate, 10) || null,
    ch: stream.channels || null,
    codec: stream.codec_name || null,
    shape: f.silent ? "silent" : f.shape,
  };
  if (!f.silent) {
    Object.assign(a, {
      peakDb: f.peakDb, rmsDb: f.rmsDb, attackMs: f.attackMs, tailMs: f.tailMs,
      activeMs: f.activeMs, centroid: f.centroid, bass: f.bass, flat: f.flat,
    });
  }
  if (Object.keys(tags).length) a.tags = tags;
  return { a, w: f.wave, lt: licenseTags({ ...(stream.tags || {}), ...(fmt.tags || {}) }) };
}

// ---------- offline rules classifier ----------

// Keyed "CATEGORY/SUB" first, then "CATEGORY".
const SCENES_BY = {
  "SWOOSHES": ["transition", "jump cut"],
  "DESIGNED/IMPACT": ["dramatic reveal", "title reveal"],
  "DESIGNED/BOOM": ["dramatic reveal", "title reveal"],
  "DESIGNED/RISER": ["tension build", "dramatic reveal"],
  "DESIGNED/DRONE": ["tension build", "b-roll bed"],
  "DESIGNED/STINGER": ["logo sting", "intro"],
  "DESIGNED/BRAAM": ["title reveal", "dramatic reveal"],
  "DESIGNED/EERIE": ["jump scare", "tension build"],
  "DESIGNED/WHOOSH": ["transition", "jump cut"],
  "USER INTERFACE": ["text pop-up", "notification", "tech / UI demo"],
  "USER INTERFACE/GLITCH": ["transition", "tech / UI demo"],
  EXPLOSIONS: ["fight / action", "dramatic reveal"],
  DESTRUCTION: ["fight / action"],
  FIGHT: ["fight / action"],
  GAMES: ["success / win", "gaming"],
  COMPUTERS: ["tech / UI demo"],
  COMMUNICATIONS: ["notification"],
  SCIFI: ["tech / UI demo"],
  MAGIC: ["product reveal", "title reveal"],
  FOOTSTEPS: ["footsteps / walking"],
  DOORS: ["entrance / door"],
  AMBIENCE: ["scene ambience", "b-roll bed"],
  CROWDS: ["scene ambience"],
  WEATHER: ["scene ambience", "b-roll bed"],
  RAIN: ["scene ambience", "b-roll bed"],
  CLOCKS: ["countdown"],
  CARTOON: ["comedic beat", "fail / oops"],
  FARTS: ["comedic beat"],
  "FOOD & DRINK": ["cooking"],
  VEHICLES: ["travel"],
  AIRCRAFT: ["travel"],
};

const MOOD_BY = {
  "DESIGNED/EERIE": "eerie", "DESIGNED/RISER": "tense", "DESIGNED/DRONE": "dark", "DESIGNED/STINGER": "epic", "DESIGNED/IMPACT": "epic",
  CARTOON: "comedic", FARTS: "comedic", GAMES: "playful", AMBIENCE: "calm", MAGIC: "uplifting", EXPLOSIONS: "aggressive",
  FIGHT: "aggressive", SWOOSHES: "energetic",
};

const pick = (table, cat, sub) => table[`${cat}/${sub}`] || table[cat];

function tokenize(text) {
  return String(text)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t && !/^\d+$/.test(t));
}

// Only plural/tense endings may follow the keyword, so "wind" matches "winds"
// and "windy" but not "window", and "rain" not "train".
const INFLECTIONS = new Set(["s", "es", "ed", "d", "ing", "er", "ers", "y", "ies"]);

// Prefix match handles plurals and tenses (footsteps, whooshes, exploding).
function keywordHits(tokens, text, kw) {
  const words = kw.split(" ");
  if (words.length > 1) return text.includes(` ${kw} `) ? 1 : 0;
  if (kw.length <= 2) return tokens.includes(kw) ? 1 : 0;
  return tokens.some((t) => t === kw || (kw.length >= 4 && t.startsWith(kw) && INFLECTIONS.has(t.slice(kw.length)))) ? 1 : 0;
}

// Best official SubCategory for a file inside a known category, from the UCS
// names and synonyms. Returns the sub's name, or "" when nothing matches.
function pickSub(category, nameTokens, folderTokens, hint) {
  const list = taxonomy.subs[category] || [];
  const nameText = ` ${nameTokens.join(" ")} `;
  const folderText = ` ${folderTokens.join(" ")} `;
  let best = null;
  for (const s of list) {
    if (s.n === "MISC") continue;
    let score = hint && s.n === hint ? 4 : 0;
    const words = s.n.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w.length > 1);
    for (const w of words) {
      score += keywordHits(nameTokens, nameText, w) * 3 + keywordHits(folderTokens, folderText, w);
    }
    for (const syn of s.syn) {
      if (syn.length < 3 || syn.includes(" ")) continue;
      score += nameTokens.includes(syn) ? 1.5 : 0;
    }
    if (score > 0 && (!best || score > best.score)) best = { s, score };
  }
  return best && best.score >= 3 ? best.s.n : "";
}

function ruleClassify(e) {
  const nameTokens = tokenize(path.basename(e.rel, path.extname(e.rel)));
  const folderTokens = tokenize(path.dirname(e.rel) === "." ? "" : path.dirname(e.rel));
  const nameText = ` ${nameTokens.join(" ")} `;
  const folderText = ` ${folderTokens.join(" ")} `;

  let best = null;
  for (const rule of taxonomy.rules) {
    let score = 0;
    const matched = [];
    for (const kw of rule.kw) {
      const inName = keywordHits(nameTokens, nameText, kw);
      const inFolder = keywordHits(folderTokens, folderText, kw);
      if (inName || inFolder) {
        score += inName * 3 * (kw.includes(" ") ? 2 : 1) + inFolder * 1.5;
        matched.push(kw);
      }
    }
    // DESIGNED is the catch-all for synthetic sounds; on a tie the concrete
    // category ("door slam" -> DOORS) is the better guess.
    if (rule.cat !== "DESIGNED") score += 0.1;
    if (score > 0.1 && (!best || score > best.score)) best = { rule, score, matched };
  }

  const a = e.a || {};
  let category = null;
  let hint = "";
  let conf = 0;
  let tags = [];
  if (best) {
    category = best.rule.cat;
    hint = best.rule.sub || "";
    conf = Math.min(0.75, 0.45 + best.score * 0.06);
    tags = best.matched.slice(0, 5);
  } else if (a.shape === "riser") {
    category = "DESIGNED";
    hint = "RISER";
    conf = 0.3;
  } else if (a.shape === "impact" && (a.activeMs || 0) < 3000) {
    category = "DESIGNED";
    hint = "IMPACT";
    conf = 0.3;
  } else if (a.shape === "swell" && (a.centroid || 0) > 1500 && (a.activeMs || 0) < 4000) {
    category = "SWOOSHES";
    hint = "WHOOSH";
    conf = 0.3;
  } else if (a.shape === "sustained" && (a.dur || 0) > 8) {
    category = "AMBIENCE";
    conf = 0.3;
  }
  if (!category) return null;
  const sub = pickSub(category, nameTokens, folderTokens, hint);
  return {
    category,
    sub,
    catId: catIdFor(category, sub),
    tags,
    scenes: pick(SCENES_BY, category, sub) || [],
    mood: pick(MOOD_BY, category, sub) || null,
    desc: "",
    conf,
    src: "rules",
  };
}

// ---------- background work ----------

let analysisToken = 0;
let classifyToken = 0;
let classifyAbort = null;

function throttle(fn, ms) {
  let pending = [];
  let timer = null;
  const flush = () => {
    timer = null;
    const batch = pending;
    pending = [];
    if (batch.length) fn(batch);
  };
  const push = (item) => {
    pending.push(item);
    if (!timer) timer = setTimeout(flush, ms);
  };
  push.flush = () => {
    clearTimeout(timer);
    flush();
  };
  return push;
}

async function pool(items, concurrency, worker, isCancelled = () => false) {
  let cursor = 0;
  const run = async () => {
    while (!isCancelled()) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
}

// Walks the folder, reconciles the index, and returns every row. Analysis of
// new files then continues in the background, reporting through the callbacks.
async function scan({ onProgress, onRows }) {
  const root = getRoot();
  if (!root) return { rows: [] };
  try {
    await fs.promises.access(root);
  } catch (e) {
    return { error: "That folder isn't available any more.", rows: allRows() };
  }

  analysisToken += 1;
  const myToken = analysisToken;
  onProgress({ task: "scan", done: 0, total: 0 });
  const found = await walk(root);
  const idx = files();
  const seen = new Set();

  for (const f of found) {
    seen.add(f.rel);
    const cur = idx[f.rel];
    if (!cur) {
      idx[f.rel] = { rel: f.rel, size: f.size, mtimeMs: f.mtimeMs, a: null, w: null, cls: null, fav: false, note: "" };
    } else {
      cur.missing = false;
      if (cur.size !== f.size || cur.mtimeMs !== f.mtimeMs) {
        // The file changed on disk: re-measure it, but keep the user's labels.
        cur.size = f.size;
        cur.mtimeMs = f.mtimeMs;
        cur.a = null;
        cur.w = null;
        if (cur.cls && cur.cls.src !== "user") cur.cls = null;
      }
    }
  }
  for (const [rel, e] of Object.entries(idx)) {
    if (seen.has(rel)) continue;
    // Keep anything the user touched so a temporarily unmounted drive doesn't
    // wipe their favourites; drop untouched entries.
    if (e.fav || e.note || (e.cls && e.cls.src === "user")) e.missing = true;
    else delete idx[rel];
  }
  scheduleSave();
  onProgress({ task: "scan", done: found.length, total: found.length });

  const todo = Object.values(idx).filter((e) => !e.a && !e.missing);
  const analysis = todo.length ? runAnalysis(todo, myToken, onProgress, onRows) : Promise.resolve();
  // License evidence is read once the new files have been measured.
  analysis.then(() => (myToken === analysisToken ? licenseScan({ onProgress, onRows }) : null)).catch(() => {});
  return { rows: allRows() };
}

async function runAnalysis(todo, myToken, onProgress, onRows) {
  const cancelled = () => myToken !== analysisToken;
  const emit = throttle((entries) => onRows(entries.map(toRow)), 300);
  let done = 0;
  onProgress({ task: "analyze", done, total: todo.length });

  await pool(
    todo,
    ANALYZE_CONCURRENCY,
    async (e) => {
      try {
        const res = await analyzeFile(path.join(getRoot(), e.rel));
        if (cancelled()) return;
        e.a = res.a;
        e.w = res.w;
        e.lt = res.lt;
        if (!e.cls) e.cls = ruleClassify(e);
      } catch (err) {
        if (cancelled()) return;
        e.a = { dur: 0, shape: "unreadable" };
        e.w = null;
      }
      done += 1;
      emit(e);
      if (done % 5 === 0 || done === todo.length) onProgress({ task: "analyze", done, total: todo.length });
    },
    cancelled
  );
  emit.flush();
  if (!cancelled()) {
    scheduleSave();
    onProgress({ task: "analyze", done: todo.length, total: todo.length, finished: true });
  }
}

// ---------- license evidence ----------

let licenseRunning = false;

function probeTags(abs) {
  return new Promise((resolve) => {
    execFile(FFPROBE, ["-v", "error", "-select_streams", "a:0", "-show_entries", "format_tags:stream_tags", "-of", "json", abs], { timeout: 15000 }, (err, stdout) => {
      if (err) return resolve({});
      try {
        const j = JSON.parse(stdout);
        resolve(licenseTags({ ...(j.streams?.[0]?.tags || {}), ...(j.format?.tags || {}) }));
      } catch (e) {
        resolve({});
      }
    });
  });
}

// Reads embedded rights tags for files that haven't been checked, then (re)builds
// the license reading of every entry the user hasn't settled.
async function licenseScan({ onProgress, onRows, force = false }) {
  if (licenseRunning) return { ok: false, busy: true };
  licenseRunning = true;
  try {
    const root = getRoot();
    if (!root) return { ok: true, total: 0 };
    const entries = Object.values(files()).filter((e) => !e.missing);

    const needTags = entries.filter((e) => e.lt === undefined || force);
    let done = 0;
    onProgress({ task: "license", done, total: needTags.length });
    await pool(needTags, ANALYZE_CONCURRENCY, async (e) => {
      e.lt = await probeTags(path.join(root, e.rel));
      done += 1;
      if (done % 20 === 0) onProgress({ task: "license", done, total: needTags.length });
    });

    const cache = new Map();
    const changed = [];
    for (const e of entries) {
      if (e.lic && e.lic.src === "user") continue;
      const next = license.detect(e, root, cache);
      if (JSON.stringify(next) !== JSON.stringify(e.lic || null)) {
        e.lic = next;
        changed.push(e);
      }
    }
    scheduleSave();
    if (changed.length) onRows(changed.map(toRow));
    onProgress({ task: "license", done: needTags.length, total: needTags.length, finished: true });
    return { ok: true, total: entries.length, changed: changed.length };
  } finally {
    licenseRunning = false;
  }
}

// ---------- writing tags into the files ----------

const TAG_MARK = "[CT] ";
const TAG_WRITABLE = new Set([".wav", ".mp3", ".flac", ".m4a", ".mp4", ".aif", ".aiff", ".ogg", ".opus", ".caf"]);

function titleCase(s) {
  return String(s || "").toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

// What gets embedded: standard fields that Finder, editors and sound-library
// apps show. Our own comment is marked so a rerun replaces it instead of
// stacking, and an existing comment of the user's is kept.
function tagFields(e) {
  const c = e.cls;
  const cat = CATEGORY_BY_ID.get(c.category);
  const genre = [cat ? cat.label : titleCase(c.category), c.sub ? titleCase(c.sub) : ""].filter(Boolean).join(" / ");
  const ours = [c.catId ? `UCS ${c.catId}` : "", (c.tags || []).join(", "), (c.scenes || []).join(", "), c.desc]
    .filter(Boolean)
    .join(" | ");
  const old = String((e.lt && e.lt.comment) || "");
  const keep = old.startsWith(TAG_MARK) ? (old.split(" || ")[1] || "") : old;
  const comment = `${TAG_MARK}${ours}${keep ? ` || ${keep}` : ""}`.slice(0, 1000);
  return { genre, comment, description: ours.slice(0, 250), keywords: (c.tags || []).join(", ") };
}

function runFfmpeg(args) {
  return new Promise((resolve) => {
    execFile(FFMPEG, args, { timeout: 120000, maxBuffer: 1 << 20 }, (err, _out, stderr) => {
      resolve(err ? String(stderr || err.message).trim().split("\n").pop() : null);
    });
  });
}

async function writeOneTag(e, root) {
  const abs = path.join(root, e.rel);
  const ext = path.extname(abs).toLowerCase();
  if (!TAG_WRITABLE.has(ext)) return { skipped: "This format can't carry tags." };
  const st = await fs.promises.lstat(abs).catch(() => null);
  if (!st || !st.isFile()) return { skipped: "Not a regular file." };
  try {
    await fs.promises.access(abs, fs.constants.W_OK);
  } catch (e) {
    return { failed: "The file is read-only, so it was left alone." };
  }
  const before = await probe(abs);
  const dur0 = parseFloat(before?.format?.duration);
  if (!Number.isFinite(dur0)) return { failed: "Couldn't read the file." };

  const f = tagFields(e);
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs, ext)}.ct-tmp${ext}`);
  const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", abs, "-map", "0", "-map_metadata", "0", "-c", "copy"];
  for (const [k, v] of Object.entries(f)) {
    if (!v) continue;
    // "description" feeds the BWF header, which only WAV has.
    if (k === "description" && ext !== ".wav") continue;
    // Vorbis-style containers keep tags on the stream; clear ours first so a
    // rerun replaces instead of stacking.
    if (ext === ".ogg" || ext === ".opus" || ext === ".flac") args.push("-metadata:s:a:0", `${k}=`);
    args.push("-metadata", `${k}=${v}`);
  }
  if (ext === ".wav") args.push("-write_bext", "1");
  if (ext === ".mp3") args.push("-id3v2_version", "3", "-write_id3v2", "1");
  args.push(tmp);
  const err = await runFfmpeg(args);
  try {
    if (err) return { failed: err };
    const after = await probe(tmp);
    const dur1 = parseFloat(after?.format?.duration);
    if (!Number.isFinite(dur1) || Math.abs(dur1 - dur0) > 0.05) return { failed: "The rewritten copy didn't verify, so the original was left alone." };
    await fs.promises.chmod(tmp, st.mode).catch(() => {});
    await fs.promises.rename(tmp, abs);
    const now = await fs.promises.stat(abs);
    e.size = now.size;
    e.mtimeMs = now.mtimeMs;
    e.lt = { ...(e.lt || {}), comment: f.comment };
    return { written: true };
  } catch (ex) {
    return { failed: ex.code === "EACCES" || ex.code === "EPERM" ? "The file or folder is read-only." : ex.message };
  } finally {
    fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

let tagRunning = false;

async function writeTags({ rels }, { onProgress, onRows }) {
  if (tagRunning) return { error: "Already writing tags." };
  const root = getRoot();
  if (!root) return { error: "Choose a sound folder first." };
  const idx = files();
  const targets = (rels && rels.length ? rels : Object.keys(idx))
    .map((r) => idx[r])
    .filter((e) => e && !e.missing && e.cls && e.cls.category);
  tagRunning = true;
  const result = { written: 0, skipped: 0, failed: [], total: targets.length };
  let done = 0;
  const changed = [];
  onProgress({ task: "tags", done, total: targets.length });
  try {
    await pool(targets, 2, async (e) => {
      const r = await writeOneTag(e, root);
      if (r.written) {
        result.written += 1;
        changed.push(e);
      } else if (r.skipped) result.skipped += 1;
      else result.failed.push({ rel: e.rel, reason: r.failed });
      done += 1;
      if (done % 3 === 0) onProgress({ task: "tags", done, total: targets.length });
    });
  } finally {
    tagRunning = false;
    scheduleSave();
    if (changed.length) onRows(changed.map(toRow));
    onProgress({ task: "tags", done: targets.length, total: targets.length, finished: true });
  }
  return result;
}

// ---------- classification ----------

function pickEntries({ scope, rels }) {
  const all = Object.values(files()).filter((e) => !e.missing && e.a && e.a.shape !== "unreadable");
  if (scope === "selected") {
    const set = new Set(rels || []);
    return all.filter((e) => set.has(e.rel));
  }
  if (scope === "all") return all.filter((e) => !e.cls || e.cls.src !== "user");
  // "pending": nothing yet, or only the offline guess.
  return all.filter((e) => !e.cls || e.cls.src === "rules");
}

function estimateRun(opts) {
  const entries = pickEntries(opts);
  return { ...ai.estimate(entries.length), pendingAnalysis: Object.values(files()).filter((e) => !e.a && !e.missing).length };
}

async function classifyRun(opts, { onProgress, onRows }) {
  classifyToken += 1;
  const myToken = classifyToken;
  const abort = new AbortController();
  classifyAbort = abort;
  const cancelled = () => myToken !== classifyToken;

  const entries = pickEntries(opts);
  const batches = [];
  for (let i = 0; i < entries.length; i += ai.BATCH_SIZE) batches.push(entries.slice(i, i + ai.BATCH_SIZE));

  let done = 0;
  let failed = 0;
  let fatal = null;
  onProgress({ task: "classify", done, total: entries.length });

  await pool(
    batches,
    CLASSIFY_CONCURRENCY,
    async (batch) => {
      if (fatal) return;
      try {
        const results = await ai.classifyBatch(
          batch.map((e) => ({ ...e, name: path.basename(e.rel), folder: path.dirname(e.rel) === "." ? "" : path.dirname(e.rel) })),
          abort.signal
        );
        if (cancelled()) return;
        const changed = [];
        batch.forEach((e, i) => {
          const cls = results.get(i);
          if (cls) {
            e.cls = cls;
            changed.push(toRow(e));
          } else {
            failed += 1;
          }
        });
        if (changed.length) onRows(changed);
      } catch (err) {
        if (cancelled()) return;
        if (err.fatal) fatal = err.message;
        else failed += batch.length;
      }
      done += batch.length;
      onProgress({ task: "classify", done: Math.min(done, entries.length), total: entries.length });
    },
    () => cancelled() || !!fatal
  );

  scheduleSave();
  const wasCancelled = cancelled();
  if (classifyToken === myToken) classifyAbort = null;
  onProgress({ task: "classify", done: entries.length, total: entries.length, finished: true });
  if (fatal) return { error: fatal };
  return { ok: true, cancelled: wasCancelled, total: entries.length, failed };
}

function cancelClassify() {
  classifyToken += 1;
  if (classifyAbort) classifyAbort.abort();
  classifyAbort = null;
}

// ---------- user edits ----------

function cleanTags(v, max) {
  return Array.isArray(v) ? [...new Set(v.map((s) => String(s).trim().toLowerCase()).filter(Boolean))].slice(0, max) : [];
}

function updateEntry(rel, patch) {
  const e = files()[rel];
  if (!e) return null;
  if (typeof patch.fav === "boolean") e.fav = patch.fav;
  if (typeof patch.note === "string") e.note = patch.note.slice(0, 500);
  if (patch.lic) {
    const base = e.lic || { status: "unknown", kind: "", evidence: [] };
    const next = { ...base, src: "user" };
    if ("status" in patch.lic) next.status = license.STATUSES.includes(patch.lic.status) ? patch.lic.status : "unknown";
    if ("kind" in patch.lic) next.kind = String(patch.lic.kind || "").slice(0, 60);
    if ("attribution" in patch.lic) next.attribution = String(patch.lic.attribution || "").slice(0, 300);
    if ("note" in patch.lic) next.note = String(patch.lic.note || "").slice(0, 300);
    e.lic = next;
  }
  if (patch.cls) {
    const base = e.cls || { category: null, sub: "", tags: [], scenes: [], mood: null, desc: "", conf: 1 };
    const next = { ...base };
    if ("category" in patch.cls) {
      next.category = normCategory(patch.cls.category);
      // A subcategory only means something inside its own category.
      if (!("sub" in patch.cls)) next.sub = "";
    }
    if ("sub" in patch.cls) next.sub = next.category && findSub(next.category, patch.cls.sub) ? findSub(next.category, patch.cls.sub).n : "";
    next.catId = next.category ? catIdFor(next.category, next.sub) : null;
    if ("tags" in patch.cls) next.tags = cleanTags(patch.cls.tags, 12);
    if ("scenes" in patch.cls) next.scenes = cleanTags(patch.cls.scenes, 6);
    if ("mood" in patch.cls) next.mood = taxonomy.moods.includes(patch.cls.mood) ? patch.cls.mood : null;
    if ("desc" in patch.cls) next.desc = String(patch.cls.desc || "").slice(0, 140);
    next.src = "user";
    next.conf = 1;
    e.cls = next.category || next.tags.length || next.scenes.length || next.mood || next.desc ? next : null;
  }
  scheduleSave();
  return toRow(e);
}

// ---------- preview + export ----------

// Chromium can't decode every container (AIFF, WMA, CAF...), so those get a
// short WAV proxy in the cache. The original is never touched.
function previewFor(rel) {
  return new Promise((resolve, reject) => {
    const abs = path.join(getRoot(), rel);
    const dir = path.join(app.getPath("userData"), "sfx-preview");
    fs.mkdirSync(dir, { recursive: true });
    const key = crypto.createHash("sha1").update(`${abs}:${files()[rel]?.mtimeMs || 0}`).digest("hex").slice(0, 16);
    const out = path.join(dir, `${key}.wav`);
    if (fs.existsSync(out)) return resolve(pathToFileURL(out).href);
    const proc = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", abs, "-vn", "-t", "180", "-ac", "2", "-ar", "44100", "-y", out]);
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve(pathToFileURL(out).href) : reject(new Error("Couldn't decode that file."))));
  });
}

function csvEscape(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv() {
  const head = ["file", "folder", "category", "category_label", "subcategory", "ucs_catid", "mood", "tags", "scenes", "description", "duration_s", "favorite", "source", "confidence", "note", "license_status", "license_kind", "license_attribution", "path"];
  const lines = [head.join(",")];
  for (const row of allRows().filter((r2) => !r2.missing)) {
    const c = row.cls || {};
    const cat = CATEGORY_BY_ID.get(c.category);
    lines.push(
      [
        row.name, row.folder, c.category || "", cat ? cat.label : "", c.sub || "", c.catId || "", c.mood || "",
        (c.tags || []).join("; "), (c.scenes || []).join("; "), c.desc || "", row.a ? row.a.dur : "",
        row.fav ? "yes" : "", c.src || "", c.conf != null ? Math.round(c.conf * 100) / 100 : "", row.note,
        row.lic ? row.lic.status : "", row.lic ? row.lic.kind : "", row.lic ? row.lic.attribution || "" : "", row.path,
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\n");
}

module.exports = {
  licenseScan,
  writeTags,
  getRoot,
  setRoot,
  allRows,
  scan,
  estimateRun,
  classifyRun,
  cancelClassify,
  updateEntry,
  previewFor,
  toCsv,
  analyzeFile,
  ruleClassify,
  flush: saveNow,
  taxonomy,
};
