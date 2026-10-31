import taxonomy from "../../../lib/sfx-taxonomy.json";

export const { groups: GROUPS, categories: CATEGORIES, moods: MOODS, scenes: SCENES } = taxonomy;
export const UCS_VERSION = taxonomy.ucs.version;

// Official UCS subcategories of a category: [{ n, id, x, syn }].
export const subsOf = (category) => taxonomy.subs[category] || [];
export const subOf = (category, name) => subsOf(category).find((s) => s.n === name) || null;

// "HYDRAULIC & PNEUMATIC" -> "Hydraulic & Pneumatic"
export const titleCase = (s) => String(s || "").toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

const CATEGORY_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));
const GROUP_BY_ID = new Map(GROUPS.map((g) => [g.id, g]));

export const categoryOf = (id) => CATEGORY_BY_ID.get(id) || null;
export const groupOf = (id) => GROUP_BY_ID.get(id) || null;

export const DURATION_BUCKETS = [
  { id: "any", label: "Any length", test: () => true },
  { id: "short", label: "Under 1 s", test: (d) => d < 1 },
  { id: "medium", label: "1 – 3 s", test: (d) => d >= 1 && d < 3 },
  { id: "long", label: "3 – 10 s", test: (d) => d >= 3 && d < 10 },
  { id: "extra", label: "Over 10 s", test: (d) => d >= 10 },
];

// Below this the guess is shaky enough that a human should look at it.
export const LOW_CONFIDENCE = 0.5;

export function formatDuration(sec) {
  if (sec == null || !Number.isFinite(sec)) return "—";
  if (sec < 10) return `${sec.toFixed(2)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${sec.toFixed(1)}s`;
}

export function formatBytes(n) {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function decodeWave(b64) {
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch (e) {
    return null;
  }
}

// Everything a search can hit, lower-cased once per row.
export function searchText(row) {
  const c = row.cls || {};
  const cat = categoryOf(c.category);
  return [
    row.name,
    row.folder,
    cat && cat.label,
    c.category,
    c.sub,
    c.catId,
    (subOf(c.category, c.sub)?.syn || []).join(" "),
    (c.tags || []).join(" "),
    (c.scenes || []).join(" "),
    c.mood,
    c.desc,
    row.note,
    LICENSE[licenseOf(row)].label,
    row.lic?.kind,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

// Every word must appear (as a word prefix) — "door slam" finds a door slam
// whichever order the words sit in.
export function matchesQuery(haystack, terms) {
  for (const t of terms) {
    if (!haystack.includes(t)) return false;
  }
  return true;
}

export function confidenceLabel(cls) {
  if (!cls) return null;
  if (cls.src === "user") return "Set by you";
  const pct = Math.round((cls.conf || 0) * 100);
  return `${cls.src === "ai" ? "AI" : "Keyword guess"} · ${pct}%`;
}

// How a sound's license evidence reads. Evidence, not legal advice.
export const LICENSE = {
  cleared: { label: "Cleared", tone: "text-ok", hint: "Explicit CC0 / public-domain / royalty-free wording was found." },
  attribution: { label: "Credit required", tone: "text-crop", hint: "You must credit the creator (CC BY and similar)." },
  restricted: { label: "Restricted", tone: "text-destructive", hint: "Non-commercial, no-derivatives, editorial or personal use only — check before monetising." },
  review: { label: "Check license", tone: "text-crop", hint: "A license document or source exists but couldn't be read automatically." },
  unknown: { label: "Unknown", tone: "text-muted-foreground/60", hint: "No license information found. Assume it is not free to use." },
};
export const LICENSE_ORDER = ["restricted", "attribution", "review", "unknown", "cleared"];
export const licenseOf = (row) => (row.lic && LICENSE[row.lic.status] ? row.lic.status : "unknown");
