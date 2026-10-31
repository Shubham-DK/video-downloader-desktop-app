// AI provider layer for the Sound Library. Everything here runs in the main
// process: API keys never reach the renderer, and are stored encrypted with the
// OS keychain via Electron's safeStorage.
const { safeStorage } = require("electron");
const { execFile, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const backend = require("./backend");
const { taxonomy, normCategory, findSub, catIdFor } = require("./ucs");

const PROVIDERS = {
  anthropic: {
    label: "Claude (Anthropic)",
    needsKey: true,
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 — fastest, cheapest" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 — balanced" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5 — most capable" },
    ],
  },
  // Drive a CLI the user already signed in to with their Claude / ChatGPT
  // account, so no API key is needed. We never see or store their credentials:
  // the CLI holds the session and we only hand it a prompt.
  "claude-cli": {
    label: "Claude app login (Claude Code)",
    kind: "cli",
    bin: "claude",
    needsKey: false,
    defaultModel: "haiku",
    models: [
      { id: "haiku", label: "Haiku — fastest, lightest on your plan limits" },
      { id: "sonnet", label: "Sonnet — balanced" },
      { id: "opus", label: "Opus — most capable" },
    ],
  },
  "codex-cli": {
    label: "ChatGPT login (Codex)",
    kind: "cli",
    bin: "codex",
    needsKey: false,
    defaultModel: "",
    models: [],
  },
  // Both speak the OpenAI chat-completions dialect, so they share its code path
  // and differ only in address, default model and where the key comes from.
  groq: {
    label: "Groq",
    needsKey: true,
    fixedUrl: true,
    keyHint: "gsk_…",
    keyHelp: "Create one at console.groq.com/keys.",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    models: [],
  },
  huggingface: {
    label: "Hugging Face",
    needsKey: true,
    fixedUrl: true,
    keyHint: "hf_…",
    keyHelp: "Create a fine-grained token at huggingface.co/settings/tokens with the “Make calls to Inference Providers” permission.",
    defaultBaseUrl: "https://router.huggingface.co/v1",
    defaultModel: "openai/gpt-oss-120b",
    models: [],
  },
  openai: {
    label: "OpenAI-compatible",
    // Local servers (Ollama, LM Studio) accept any or no key.
    needsKey: false,
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: [],
  },
};

const BATCH_SIZE = 25;

// ---------- config + key storage ----------

function readPrefs() {
  const sfx = backend.getSettings().sfx || {};
  return sfx.ai || {};
}

function writePrefs(patch) {
  const settings = backend.getSettings();
  const sfx = settings.sfx || {};
  backend.updateSettings({ sfx: { ...sfx, ai: { ...(sfx.ai || {}), ...patch } } });
}

function providerId(prefs) {
  return PROVIDERS[prefs.provider] ? prefs.provider : "anthropic";
}

function decryptKey(prefs, id) {
  const enc = prefs.keys && prefs.keys[id];
  if (!enc) return "";
  try {
    return safeStorage.decryptString(Buffer.from(enc, "base64"));
  } catch (e) {
    return "";
  }
}

function getConfig() {
  const prefs = readPrefs();
  const id = providerId(prefs);
  const meta = PROVIDERS[id];
  return {
    provider: id,
    model: (prefs.models && prefs.models[id]) || meta.defaultModel,
    baseUrl: (prefs.baseUrls && prefs.baseUrls[id]) || meta.defaultBaseUrl,
    kind: meta.kind || "api",
    hasKey: !!(prefs.keys && prefs.keys[id]),
    secureStorage: safeStorage.isEncryptionAvailable(),
    providers: Object.entries(PROVIDERS).map(([pid, p]) => ({
      id: pid,
      label: p.label,
      needsKey: p.needsKey,
      kind: p.kind || "api",
      fixedUrl: !!p.fixedUrl,
      keyHint: p.keyHint || "sk-…",
      keyHelp: p.keyHelp || "",
      bin: p.bin || null,
      defaultBaseUrl: p.defaultBaseUrl,
      defaultModel: p.defaultModel,
      models: p.models,
      hasKey: !!(prefs.keys && prefs.keys[pid]),
    })),
  };
}

// `key`: a string saves it, null clears it, undefined leaves it alone.
function setConfig({ provider, model, baseUrl, key }) {
  const prefs = readPrefs();
  const id = PROVIDERS[provider] ? provider : providerId(prefs);
  const patch = { provider: id };
  if (typeof model === "string") patch.models = { ...(prefs.models || {}), [id]: model.trim() };
  if (typeof baseUrl === "string") patch.baseUrls = { ...(prefs.baseUrls || {}), [id]: baseUrl.trim() };
  if (typeof key === "string" && key.trim()) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Secure key storage isn't available on this system, so the key was not saved.");
    }
    const enc = safeStorage.encryptString(key.trim()).toString("base64");
    patch.keys = { ...(prefs.keys || {}), [id]: enc };
  } else if (key === null) {
    const keys = { ...(prefs.keys || {}) };
    delete keys[id];
    patch.keys = keys;
  }
  writePrefs(patch);
  return getConfig();
}

// ---------- HTTP ----------

class AiError extends Error {
  constructor(message, { fatal = false, retryAfter = 0, retryable = false } = {}) {
    super(message);
    this.fatal = fatal;
    this.retryAfter = retryAfter;
    this.retryable = retryable;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function post(url, headers, body, signal) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal && signal.aborted) throw new AiError("Cancelled.", { fatal: true });
    throw new AiError(`Couldn't reach the provider (${e.cause?.code || e.message}).`, { retryable: true });
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {
    /* non-JSON error body */
  }
  if (res.ok) return json;

  const detail = (json && (json.error?.message || json.message)) || text.slice(0, 200) || res.statusText;
  if (res.status === 401 || res.status === 403) {
    throw new AiError(`The provider rejected the API key (${res.status}). ${detail}`, { fatal: true });
  }
  if (res.status === 404) {
    throw new AiError(`Not found (404) — check the model name and base URL. ${detail}`, { fatal: true });
  }
  if (res.status === 400) throw new AiError(`The provider rejected the request: ${detail}`, { fatal: true });
  const retryAfter = Number(res.headers.get("retry-after")) || 0;
  throw new AiError(`Provider error ${res.status}: ${detail}`, { retryable: true, retryAfter });
}

// ---------- local CLI sign-ins ----------

const CLI_TIMEOUT_MS = 180000;
const binCache = new Map();

// A GUI app on macOS inherits a minimal PATH, so look where these CLIs usually
// live, then ask the user's login shell as a last resort.
function candidateDirs() {
  const home = os.homedir();
  return [
    ...(process.env.PATH || "").split(path.delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, "bin"),
  ].filter(Boolean);
}

function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch (e) {
    return false;
  }
}

function shellLookup(name) {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || "/bin/zsh";
    execFile(shell, ["-ilc", `command -v ${name}`], { timeout: 6000 }, (err, stdout) => {
      const line = String(stdout || "").split("\n").map((l) => l.trim()).filter(Boolean).pop();
      resolve(!err && line && path.isAbsolute(line) && isExecutable(line) ? line : null);
    });
  });
}

async function findBin(name, { fresh = false } = {}) {
  if (!fresh && binCache.has(name)) return binCache.get(name);
  let found = null;
  for (const dir of candidateDirs()) {
    const file = path.join(dir, name);
    if (isExecutable(file)) {
      found = file;
      break;
    }
  }
  if (!found) found = await shellLookup(name);
  if (found) binCache.set(name, found);
  else binCache.delete(name);
  return found;
}

// Runs a CLI to completion. `input` goes to stdin (never argv, so a long prompt
// can't hit the argument-size limit or show up in a process listing).
function runCli(bin, args, { input = "", signal, timeoutMs = CLI_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      // Run from a scratch folder so the CLI doesn't pick up a project's config.
      child = spawn(bin, args, { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"], env: process.env, detached: true });
    } catch (e) {
      reject(new AiError(`Couldn't start ${path.basename(bin)}: ${e.message}`, { fatal: true }));
      return;
    }
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(v);
    };
    // Own process group, so cancelling also stops anything the CLI spawned.
    const stop = () => {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (e) {
        child.kill("SIGTERM");
      }
    };
    const onAbort = () => {
      stop();
      finish(reject, new AiError("Cancelled.", { fatal: true }));
    };
    const timer = setTimeout(() => {
      stop();
      finish(reject, new AiError("The CLI took too long to answer.", { retryable: true }));
    }, timeoutMs);
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) =>
      finish(reject, new AiError(`Couldn't run ${path.basename(bin)}: ${e.message}`, { fatal: true }))
    );
    child.on("close", (code) => finish(resolve, { code, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const AUTH_RE = /not logged in|log ?in|login|sign ?in|unauthori[sz]ed|authentication|credential|expired/i;
const LIMIT_RE = /usage limit|rate limit|too many requests|overloaded|quota|limit reached/i;

function cliFailure(label, text) {
  const msg = String(text || "").trim().split("\n").filter(Boolean).slice(0, 3).join(" ").slice(0, 300) || "no details";
  if (AUTH_RE.test(msg) && !LIMIT_RE.test(msg)) {
    return new AiError(`${label} isn't signed in. Open it once and sign in, then try again. (${msg})`, { fatal: true });
  }
  // A plan limit resets in hours, not seconds — retrying would only burn time.
  if (LIMIT_RE.test(msg)) return new AiError(`${label} hit a plan usage limit. Try again later. (${msg})`, { fatal: true });
  return new AiError(`${label} failed: ${msg}`, { retryable: true });
}

async function completeViaClaudeCli({ system, user, model, signal }) {
  const bin = await findBin("claude");
  if (!bin) throw new AiError("Claude Code isn't installed (no `claude` command found).", { fatal: true });
  const args = [
    "-p",
    "--output-format", "json",
    "--tools", "",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--system-prompt", system,
  ];
  if (model) args.push("--model", model);
  const r = await runCli(bin, args, { input: user, signal });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch (e) {
    /* fall through to the failure path */
  }
  if (!json) throw cliFailure("Claude", r.stderr || r.stdout);
  if (json.is_error) throw cliFailure("Claude", json.result || json.error || r.stderr);
  return typeof json.result === "string" ? json.result : "";
}

async function completeViaCodexCli({ system, user, model, signal }) {
  const bin = await findBin("codex");
  if (!bin) throw new AiError("Codex isn't installed (no `codex` command found).", { fatal: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-codex-"));
  const outFile = path.join(dir, "reply.txt");
  const args = ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "-o", outFile];
  if (model) args.push("-m", model);
  args.push("-");
  try {
    const r = await runCli(bin, args, { input: `${system}\n\n---\n\n${user}`, signal });
    let reply = "";
    try {
      reply = fs.readFileSync(outFile, "utf8");
    } catch (e) {
      /* no reply file */
    }
    if (r.code !== 0 || !reply.trim()) throw cliFailure("Codex", r.stderr || r.stdout);
    return reply;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// What the settings dialog shows next to each CLI provider.
async function cliStatus() {
  const out = {};
  for (const [id, p] of Object.entries(PROVIDERS)) {
    if (p.kind !== "cli") continue;
    const bin = await findBin(p.bin, { fresh: true });
    if (!bin) {
      out[id] = { found: false, signedIn: null, detail: `${p.bin} isn't installed.` };
      continue;
    }
    let signedIn = null;
    let detail = "";
    try {
      const args = id === "claude-cli" ? ["auth", "status"] : ["login", "status"];
      const r = await runCli(bin, args, { timeoutMs: 15000 });
      if (id === "claude-cli") {
        try {
          const j = JSON.parse(r.stdout);
          signedIn = !!j.loggedIn;
          detail = signedIn ? `Signed in${j.authMethod ? ` (${j.authMethod})` : ""}` : "Not signed in";
        } catch (e) {
          signedIn = r.code === 0 ? null : false;
        }
      } else {
        const text = `${r.stdout}\n${r.stderr}`;
        signedIn = r.code === 0 && !/not logged in/i.test(text);
        detail = signedIn ? "Signed in" : "Not signed in";
      }
    } catch (e) {
      detail = "Couldn't check sign-in status.";
    }
    out[id] = { found: true, signedIn, detail, path: bin };
  }
  return out;
}

async function complete({ system, user, maxTokens = 4096, signal }) {
  const prefs = readPrefs();
  const id = providerId(prefs);
  const cfg = getConfig();
  if (id === "claude-cli") return completeViaClaudeCli({ system, user, model: cfg.model, signal });
  if (id === "codex-cli") return completeViaCodexCli({ system, user, model: cfg.model, signal });
  const key = decryptKey(prefs, id);
  if (PROVIDERS[id].needsKey && !key) {
    throw new AiError("Add an API key in AI settings first.", { fatal: true });
  }

  if (id === "anthropic") {
    const json = await post(
      `${cfg.baseUrl.replace(/\/+$/, "")}/v1/messages`,
      { "x-api-key": key, "anthropic-version": "2023-06-01" },
      { model: cfg.model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] },
      signal
    );
    const block = (json.content || []).find((b) => b.type === "text");
    return block ? block.text : "";
  }

  // OpenAI-style servers disagree on parameters: newer models want
  // max_completion_tokens and only the default temperature. Start with the
  // widely supported form and adapt when the server says it won't take one.
  const body = {
    model: cfg.model,
    max_tokens: maxTokens,
    temperature: 0.2,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  let json;
  for (let attempt = 0; ; attempt += 1) {
    try {
      json = await post(
        `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`,
        key ? { authorization: `Bearer ${key}` } : {},
        body,
        signal
      );
      break;
    } catch (e) {
      const msg = String(e.message || "");
      if (!(e instanceof AiError) || !e.fatal || attempt >= 2) throw e;
      if ("max_tokens" in body && /max_completion_tokens/i.test(msg)) {
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
      } else if ("temperature" in body && /temperature/i.test(msg)) {
        delete body.temperature;
      } else {
        throw e;
      }
    }
  }
  return json.choices?.[0]?.message?.content || "";
}

// Models the current provider says it serves (OpenAI-style GET /models).
async function listModels() {
  const prefs = readPrefs();
  const id = providerId(prefs);
  if (PROVIDERS[id].kind === "cli") return PROVIDERS[id].models.map((m) => m.id);
  const cfg = getConfig();
  const key = decryptKey(prefs, id);
  if (PROVIDERS[id].needsKey && !key) throw new AiError("Add an API key first.", { fatal: true });
  const base = cfg.baseUrl.replace(/\/+$/, "");
  let res;
  try {
    res = await fetch(`${base}/models`, {
      headers: id === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    throw new AiError(`Couldn't reach the provider (${e.cause?.code || e.message}).`);
  }
  if (res.status === 401 || res.status === 403) throw new AiError(`The provider rejected the API key (${res.status}).`, { fatal: true });
  if (!res.ok) throw new AiError(`Couldn't list models (${res.status}).`);
  const json = await res.json().catch(() => ({}));
  const list = (json.data || json.models || []).map((m) => (typeof m === "string" ? m : m.id)).filter(Boolean);
  return [...new Set(list)].sort();
}

async function withRetry(fn, signal) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (!(e instanceof AiError) || !e.retryable || attempt === 3) throw e;
      await sleep(Math.max(e.retryAfter * 1000, 1500 * 2 ** attempt));
      if (signal && signal.aborted) throw new AiError("Cancelled.", { fatal: true });
    }
  }
  throw lastErr;
}

async function test() {
  const text = await withRetry(() =>
    complete({ system: "Reply with the single word OK.", user: "ping", maxTokens: 16 })
  );
  return { ok: true, reply: text.trim().slice(0, 40) };
}

// ---------- classification ----------

function systemPrompt() {
  const lines = taxonomy.groups.map((g) => {
    const cats = taxonomy.categories
      .filter((c) => c.group === g.id)
      .map((c) => `${c.id} [${taxonomy.subs[c.id].map((x) => x.n).join(" | ")}]`)
      .join(", ");
    return `- ${g.label}: ${cats}`;
  });
  return [
    "You classify sound-effect files for video editors and content creators.",
    "You cannot hear the audio. Infer what each sound is from its filename, its folder names, embedded metadata, and measured acoustic features.",
    "If the filename is uninformative (e.g. 'SFX_0042'), lean on the acoustic features and lower your confidence.",
    "",
    "Acoustic feature meanings:",
    "- shape: impact (sharp start, decays), riser (builds up), swell (rises then falls, typical whoosh), sustained (steady, drone/ambience), burst (very short), varied.",
    "- attackMs: time from onset to peak. tailMs: time from peak until it fades to silence. activeMs: audible length.",
    "- brightnessHz: spectral centroid (low = dark/bassy, high = bright/airy). bass: share of energy below 250 Hz (0-1). noisy: 0 tonal to 1 noise-like.",
    "",
    "Use the official Universal Category System (UCS v8.2.1). Pick `category` ONLY from the names below and `sub` ONLY from that category's bracketed list (use MISC when nothing fits):",
    ...lines,
    "",
    `Moods (pick one): ${taxonomy.moods.join(", ")}.`,
    `Preferred scene tags (pick up to 3 that fit; you may add a short custom one if clearly better): ${taxonomy.scenes.join("; ")}.`,
    "",
    "Reply with ONLY a JSON array, no prose, no code fences. One object per input item, same `i` value:",
    '{"i":0,"category":"SWOOSHES","sub":"WHOOSH","tags":["whoosh","fast","airy"],"scenes":["transition","jump cut"],"mood":"energetic","desc":"Quick airy whoosh for a hard cut","conf":0.8}',
    "`tags` are 3-6 lowercase search keywords an editor might type. `desc` is at most 12 words. `conf` is 0-1.",
  ].join("\n");
}

function itemForPrompt(index, e) {
  const a = e.a || {};
  const item = {
    i: index,
    name: e.name,
    folder: e.folder || undefined,
    durationSec: a.dur != null ? Math.round(a.dur * 100) / 100 : undefined,
    shape: a.shape,
    attackMs: a.attackMs,
    tailMs: a.tailMs,
    activeMs: a.activeMs,
    brightnessHz: a.centroid,
    bass: a.bass,
    noisy: a.flat,
    peakDb: a.peakDb,
    channels: a.ch,
  };
  if (a.tags && Object.keys(a.tags).length) item.metadata = a.tags;
  return item;
}

function parseResults(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) throw new AiError("The model didn't return a JSON list.", { retryable: true });
  let arr;
  try {
    arr = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    throw new AiError("The model returned malformed JSON.", { retryable: true });
  }
  return Array.isArray(arr) ? arr : [];
}

// Keeps the model's casing-insensitive scene picks aligned with the preset chips.
function cleanScenes(v, max) {
  const preset = new Map(taxonomy.scenes.map((x) => [x.toLowerCase(), x]));
  return cleanList(v, max).map((x) => preset.get(x) || x);
}

function cleanList(v, max) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((s) => String(s).trim().toLowerCase()).filter(Boolean))].slice(0, max);
}

// Classifies one batch (<= BATCH_SIZE entries). Returns Map(entryIndex -> cls).
async function classifyBatch(entries, signal) {
  const payload = entries.map((e, i) => itemForPrompt(i, e));
  const text = await withRetry(
    () => complete({ system: systemPrompt(), user: JSON.stringify(payload), maxTokens: 4096, signal }),
    signal
  );
  const out = new Map();
  for (const r of parseResults(text)) {
    const idx = Number(r && r.i);
    if (!Number.isInteger(idx) || idx < 0 || idx >= entries.length) continue;
    const category = normCategory(r.category);
    if (!category) continue;
    const subHit = findSub(category, r.sub);
    const mood = taxonomy.moods.includes(r.mood) ? r.mood : null;
    const conf = Number(r.conf);
    out.set(idx, {
      category,
      sub: subHit ? subHit.n : "",
      catId: catIdFor(category, subHit && subHit.n),
      tags: cleanList(r.tags, 8),
      scenes: cleanScenes(r.scenes, 4),
      mood,
      desc: String(r.desc || "").trim().slice(0, 140),
      conf: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.6,
      src: "ai",
    });
  }
  return out;
}

// Rough token budget so the user sees the size of a run before paying for it.
function estimate(count) {
  const batches = Math.ceil(count / BATCH_SIZE);
  const sysTokens = Math.ceil(systemPrompt().length / 4);
  return {
    count,
    batches,
    inputTokens: batches * sysTokens + count * 110,
    outputTokens: count * 75,
  };
}

module.exports = { AiError, BATCH_SIZE, getConfig, setConfig, test, classifyBatch, estimate, cliStatus, listModels };
