// License evidence for sound files.
//
// A sound's license cannot be worked out from the audio, so this never claims
// to *know*. It gathers evidence that is actually present — embedded tags,
// license/readme files next to the sounds, patterns in file and folder names,
// — and reports the most cautious reading. Anything without evidence stays "unknown".
//
// Statuses, from safest to most limiting:
//   cleared     explicit CC0 / public domain / royalty-free wording found
//   attribution credit is required (CC BY and similar)
//   restricted  non-commercial, no-derivatives, editorial or personal use only
//   review      a license document or source exists but couldn't be read here
//   unknown     no evidence at all
const fs = require("fs");
const path = require("path");

const STATUSES = ["cleared", "attribution", "restricted", "review", "unknown"];
const RANK = { restricted: 4, attribution: 3, review: 2, cleared: 1, unknown: 0 };

const TEXT_EXT = new Set([".txt", ".md", ".markdown", ".html", ".htm", ".rtf"]);
const DOC_EXT = new Set([".pdf", ".doc", ".docx", ".odt", ".pages"]);
const DOC_NAME = /(licen[sc]e|licensing|readme|read[ _-]?me|credits?|attribution|copying|terms|eula|copyright|usage[ _-]?rights)/i;
const MAX_TEXT_BYTES = 100 * 1024;

// Tags worth keeping from ffprobe; everything else is irrelevant to licensing.
const LICENSE_TAG_KEYS = [
  "copyright", "license", "licence", "publisher", "composer", "artist", "organization", "originator", "encoded_by",
  "comment", "description", "wcop", "woaf", "woas", "wpub", "ixml_user_comment",
];

// Ordered: the first pattern that matches in a block of text decides its
// reading, so the limiting ones come first.
const PATTERNS = [
  { status: "restricted", kind: "CC BY-NC-ND", re: /\bcc[\s_-]*by[\s_-]*nc[\s_-]*nd\b|licenses\/by-nc-nd/i },
  { status: "restricted", kind: "CC BY-NC-SA", re: /\bcc[\s_-]*by[\s_-]*nc[\s_-]*sa\b|licenses\/by-nc-sa/i },
  { status: "restricted", kind: "CC BY-NC", re: /\bcc[\s_-]*by[\s_-]*nc\b|licenses\/by-nc\b|attribution[\s_-]*non[\s_-]?commercial/i },
  { status: "restricted", kind: "CC BY-ND", re: /\bcc[\s_-]*by[\s_-]*nd\b|licenses\/by-nd/i },
  {
    status: "restricted",
    kind: "Limited use",
    re: /non[\s-]?commercial|not for commercial|no commercial use|personal use only|private use only|editorial use only|for personal use|not for (?:public|monetized|monetised)/i,
  },
  { status: "attribution", kind: "CC BY-SA", re: /\bcc[\s_-]*by[\s_-]*sa\b|licenses\/by-sa/i },
  { status: "attribution", kind: "CC BY", re: /\bcc[\s_-]*by\b|licenses\/by\/|creative commons attribution\b/i },
  {
    status: "attribution",
    kind: "Credit required",
    re: /attribution (?:is )?required|credit (?:is )?required|must (?:give |provide )?(?:credit|attribution)|please credit|credit (?:me|us|the author)/i,
  },
  { status: "cleared", kind: "CC0 / public domain", re: /\bcc0\b|creative commons (?:0|zero)|public domain|publicdomain\/zero/i },
  { status: "cleared", kind: "Royalty-free", re: /royalty[\s-]?free|free for commercial use|commercial use (?:is )?(?:allowed|permitted|ok)/i },
];

function excerpt(text, match) {
  const i = match.index || 0;
  const from = Math.max(0, text.lastIndexOf("\n", i) + 1);
  let to = text.indexOf("\n", i);
  if (to === -1) to = text.length;
  const line = text.slice(from, to).trim();
  return line.length > 160 ? `${line.slice(Math.max(0, i - from - 60), i - from + 100).trim()}…` : line;
}

// Reads a block of text and returns the first matching reading, or null.
function readText(text) {
  for (const p of PATTERNS) {
    const m = p.re.exec(text);
    if (m) return { status: p.status, kind: p.kind, text: excerpt(text, m) };
  }
  return null;
}

// ---------- folder evidence (license / readme files) ----------

function stripMarkup(raw, ext) {
  if (ext === ".html" || ext === ".htm") return raw.replace(/<[^>]+>/g, " ");
  if (ext === ".rtf") return raw.replace(/\\[a-z]+-?\d* ?|[{}]/gi, " ");
  return raw;
}

// One folder's worth of evidence: every license-looking file in it, read once.
function folderEvidence(dir, cache) {
  if (cache.has(dir)) return cache.get(dir);
  const out = { findings: [], docs: [], names: [] };
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    /* unreadable folder: no evidence */
  }
  out.names = names;
  for (const name of names) {
    if (name.startsWith(".") || !DOC_NAME.test(name)) continue;
    const ext = path.extname(name).toLowerCase();
    const abs = path.join(dir, name);
    if (TEXT_EXT.has(ext) || ext === "") {
      let text = "";
      try {
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size > MAX_TEXT_BYTES) continue;
        text = stripMarkup(fs.readFileSync(abs, "utf8"), ext);
      } catch (e) {
        continue;
      }
      const hit = readText(text);
      if (hit) out.findings.push({ ...hit, src: "file", file: abs });
      else if (/licen[sc]e|terms|usage/i.test(name)) out.docs.push(abs);
    } else if (DOC_EXT.has(ext) && /licen[sc]e|terms|eula|usage|copyright/i.test(name)) {
      out.docs.push(abs);
    }
  }
  cache.set(dir, out);
  return out;
}

// Evidence from every folder between the file and the library root.
function ancestorEvidence(root, rel, cache) {
  const findings = [];
  const docs = [];
  let dir = path.dirname(path.join(root, rel));
  const stop = path.resolve(root);
  for (let i = 0; i < 16; i += 1) {
    const ev = folderEvidence(dir, cache);
    findings.push(...ev.findings);
    docs.push(...ev.docs);
    if (path.resolve(dir) === stop) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { findings, docs };
}

// ---------- name + tag evidence ----------

function tagFindings(tags) {
  const out = [];
  for (const [k, v] of Object.entries(tags || {})) {
    const hit = readText(String(v));
    if (hit) out.push({ ...hit, src: "metadata", text: `${k}: ${hit.text}` });
  }
  return out;
}

function nameFindings(rel) {
  const text = rel.replace(/[/\\_]+/g, " ");
  const hit = readText(text);
  return hit ? [{ ...hit, src: "name", text: hit.text }] : [];
}

// ---------- combining ----------

function decide(findings, docs) {
  const strong = findings.filter((f) => f.src !== "name");
  const considered = strong.length ? strong : findings;
  let status = "unknown";
  let kind = "";
  for (const f of considered) {
    if (RANK[f.status] > RANK[status]) {
      status = f.status;
      kind = f.kind;
    }
  }
  if (status === "unknown" && docs.length) status = "review";
  return { status, kind };
}

// A note that sits next to one sound: "door.txt" or "door.wav.txt" beside "door.wav".
const SIDECAR_EXT = [".txt", ".md", ".license", ".licence", ".lic"];

function sidecarFindings(root, rel, cache) {
  const abs = path.join(root, rel);
  const dir = path.dirname(abs);
  const base = path.basename(abs, path.extname(abs));
  const names = new Set(folderEvidence(dir, cache).names);
  const out = [];
  const docs = [];
  for (const stem of [base, path.basename(abs)]) {
    for (const ext of SIDECAR_EXT) {
      const name = stem + ext;
      if (!names.has(name)) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (!st.isFile() || st.size > MAX_TEXT_BYTES) continue;
        const hit = readText(stripMarkup(fs.readFileSync(file, "utf8"), ext));
        if (hit) out.push({ ...hit, src: "file", file });
        else docs.push(file);
      } catch (e) {
        /* unreadable note: ignore */
      }
    }
  }
  return { findings: out, docs };
}

// `e` is a library entry ({ rel, lt }). Returns the license block to store.
function detect(e, root, cache) {
  const findings = [...tagFindings(e.lt), ...nameFindings(e.rel)];
  const own = sidecarFindings(root, e.rel, cache);
  const anc = ancestorEvidence(root, e.rel, cache);
  findings.push(...own.findings, ...anc.findings);
  const docs = [...own.docs, ...anc.docs];
  const { status, kind } = decide(findings, docs);

  const evidence = findings.slice(0, 6).map((f) => ({ src: f.src, text: f.text, file: f.file || null }));
  for (const d of [...new Set(docs)].slice(0, 3)) {
    evidence.push({ src: "doc", text: `Note or license file: ${path.basename(d)}`, file: d });
  }
  return { status, kind, evidence, src: "auto" };
}

module.exports = {
  STATUSES,
  LICENSE_TAG_KEYS,
  detect,
  readText,
};
