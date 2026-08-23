import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// shadcn/ui's standard class combiner: clsx for conditionals, tailwind-merge to
// let later utility classes win over earlier conflicting ones.
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function formatTime(seconds, withMs) {
  const total = Math.max(0, seconds || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const pad = (n) => String(n).padStart(2, "0");
  const head = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  if (!withMs) return head;
  return `${head}.${String(Math.round((total - Math.floor(total)) * 1000)).padStart(3, "0")}`;
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

// Keeps the tail of a path, which carries the useful part (the folder you'd
// actually look for), and marks the elided head with an ellipsis.
export function shortPath(filepath, segments = 2) {
  if (!filepath) return "";
  const parts = filepath.split("/").filter(Boolean);
  if (parts.length <= segments) return filepath;
  return `…/${parts.slice(-segments).join("/")}`;
}

export function folderOf(filepath) {
  const idx = filepath.lastIndexOf("/");
  return idx > 0 ? filepath.slice(0, idx) : filepath;
}
