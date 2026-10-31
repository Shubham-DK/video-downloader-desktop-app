// Lookups over the official Universal Category System table (see
// sfx-taxonomy.json). Shared by the classifier, the AI layer and the library.

const taxonomy = require("./sfx-taxonomy.json");

const CATEGORY_BY_ID = new Map(taxonomy.categories.map((c) => [c.id, c]));
const LABEL_TO_ID = new Map(taxonomy.categories.map((c) => [c.label.toUpperCase(), c.id]));
const SUB_BY_NAME = new Map(); // category -> Map(NAME -> sub)
const SUB_BY_SYNONYM = new Map(); // category -> Map(synonym -> sub)

for (const [cat, list] of Object.entries(taxonomy.subs)) {
  const byName = new Map();
  const bySyn = new Map();
  for (const s of list) {
    byName.set(s.n.toUpperCase(), s);
    for (const syn of s.syn) if (!bySyn.has(syn)) bySyn.set(syn, s);
  }
  SUB_BY_NAME.set(cat, byName);
  SUB_BY_SYNONYM.set(cat, bySyn);
}

// "doors", "Dirt & Sand", "DIRT & SAND" -> the official category id, or null.
function normCategory(value) {
  const key = String(value || "").trim().toUpperCase();
  if (CATEGORY_BY_ID.has(key)) return key;
  return LABEL_TO_ID.get(key) || null;
}

// Free text -> an official SubCategory of `category`, or null. Exact name first,
// then UCS's own synonym list ("hoover" -> AIR/SUCTION).
function findSub(category, value) {
  const byName = SUB_BY_NAME.get(category);
  if (!byName) return null;
  const key = String(value || "").trim();
  if (!key) return null;
  return byName.get(key.toUpperCase()) || SUB_BY_SYNONYM.get(category).get(key.toLowerCase()) || null;
}

// The CatID a file would carry in a UCS filename: its subcategory's id, or the
// category's MISC entry when no subcategory fits.
function catIdFor(category, sub) {
  const hit = findSub(category, sub);
  if (hit) return hit.id;
  const misc = SUB_BY_NAME.get(category) && SUB_BY_NAME.get(category).get("MISC");
  return misc ? misc.id : null;
}

module.exports = { taxonomy, CATEGORY_BY_ID, normCategory, findSub, catIdFor };
