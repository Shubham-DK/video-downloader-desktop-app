import raw from "../../../CHANGELOG.md?raw";

const VERSION_HEADING = /^##\s+\[(.+?)\](?:\s*-\s*(.+))?\s*$/;
const SECTION_HEADING = /^###\s+(.+?)\s*$/;
const ITEM_START = /^-\s+(.*)$/;
// Wrapped bullet continuations are indented (2 spaces in this repo's
// CHANGELOG.md); require at least one leading space to avoid swallowing
// unrelated top-level lines.
const CONTINUATION = /^\s{2,}(\S.*)$/;
const REF_DEFINITION = /^\[.+\]:\s/;

function stripMarkdown(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`(.+?)`/g, "$1")
    .replace(/\[(.+?)\]\((.+?)\)/g, "$1")
    .trim();
}

export function parseChangelog(markdown) {
  try {
    const releases = [];
    let currentRelease = null;
    let currentSection = null;
    let itemBuffer = null;

    const flushItem = () => {
      if (itemBuffer !== null && currentSection) {
        currentSection.items.push(stripMarkdown(itemBuffer));
      }
      itemBuffer = null;
    };

    for (const line of (markdown || "").split("\n")) {
      if (REF_DEFINITION.test(line)) {
        flushItem();
        continue;
      }

      const versionMatch = line.match(VERSION_HEADING);
      if (versionMatch) {
        flushItem();
        const [, version, date] = versionMatch;
        currentRelease = { version, date: date ? date.trim() : null, sections: [] };
        currentSection = null;
        releases.push(currentRelease);
        continue;
      }

      const sectionMatch = line.match(SECTION_HEADING);
      if (sectionMatch && currentRelease) {
        flushItem();
        currentSection = { title: sectionMatch[1].trim(), items: [] };
        currentRelease.sections.push(currentSection);
        continue;
      }

      const itemMatch = line.match(ITEM_START);
      if (itemMatch && currentSection) {
        flushItem();
        itemBuffer = itemMatch[1].trim();
        continue;
      }

      const continuationMatch = line.match(CONTINUATION);
      if (continuationMatch && itemBuffer !== null) {
        itemBuffer += ` ${continuationMatch[1].trim()}`;
        continue;
      }

      // Blank lines and intro prose (before the first "## [" heading, or
      // between a heading and its list) close out whatever item was open.
      flushItem();
    }
    flushItem();

    // An "Unreleased" heading with nothing under it yet is a placeholder,
    // not a release — drop it so the UI never shows an empty entry.
    return releases.filter((release) => {
      if (release.version !== "Unreleased") return true;
      return release.sections.some((section) => section.items.length > 0);
    });
  } catch {
    return [];
  }
}

export const releases = parseChangelog(raw);

export const latestRelease = releases.find((r) => r.version !== "Unreleased") || releases[0] || null;
