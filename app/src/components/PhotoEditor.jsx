import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Eye, Loader2, RotateCcw, Save, TriangleAlert, WandSparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  DEFAULTS,
  LEGAL_HIGH,
  LEGAL_LOW,
  PRESETS,
  TONE_SIZE,
  analyze,
  applyAdjustments,
  autoParams,
  isNeutral,
  paintClipping,
  toneCurve,
  waveform,
} from "@/lib/photo";

const PREVIEW_EDGE = 1600;

const SLIDERS = [
  {
    group: "Light",
    items: [
      { key: "exposure", label: "Exposure", min: -3, max: 3, step: 0.05, fmt: (v) => v.toFixed(2) },
      { key: "contrast", label: "Contrast" },
      { key: "highlights", label: "Highlights" },
      { key: "shadows", label: "Shadows" },
      { key: "whites", label: "Whites" },
      { key: "blacks", label: "Blacks" },
    ],
  },
  {
    group: "Colour",
    items: [
      { key: "temperature", label: "Temperature", track: "linear-gradient(90deg,#3b82f6,#9ca3af,#f59e0b)" },
      { key: "tint", label: "Tint", track: "linear-gradient(90deg,#22c55e,#9ca3af,#d946ef)" },
      { key: "vibrance", label: "Vibrance" },
      { key: "saturation", label: "Saturation" },
    ],
  },
  { group: "Detail", items: [{ key: "sharpen", label: "Sharpen", min: 0, max: 100 }] },
];

function Slider({ item, value, onChange }) {
  const min = item.min ?? -100;
  const max = item.max ?? 100;
  const fmt = item.fmt || ((v) => (v > 0 && min < 0 ? `+${Math.round(v)}` : `${Math.round(v)}`));
  const changed = value !== DEFAULTS[item.key];
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-[11.5px]">
        <button
          type="button"
          className={cn("text-left", changed ? "font-semibold" : "text-muted-foreground")}
          onDoubleClick={() => onChange(DEFAULTS[item.key])}
          title="Double-click to reset"
        >
          {item.label}
        </button>
        <span className={cn("font-mono tabular-nums", changed ? "text-primary" : "text-muted-foreground")}>
          {fmt(value)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={item.step ?? 1}
        value={value}
        aria-label={item.label}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(DEFAULTS[item.key])}
        style={item.track ? { background: item.track } : undefined}
        className={cn(
          "h-1.5 w-full cursor-pointer appearance-none rounded-full accent-primary",
          item.track ? "[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:bg-white" : "bg-border"
        )}
      />
    </div>
  );
}

// ---------- scopes ----------

const SCOPE_W = 288;
const SCOPE_H = 140;
const PAD_L = 26; // room for level numbers beside the waveform
const PAD_B = 12; // ... and below the histogram

// One scale for every scope. `unit` is "pct" (0-100) or "8bit" (0-255).
const levelText = (v8, unit) => (unit === "pct" ? `${Math.round((v8 / 255) * 100)}` : `${Math.round(v8)}`);
const TICKS = [0, 64, 128, 192, 255];
const TICKS_PCT = [0, 63.75, 127.5, 191.25, 255];

function drawLegalBands(ctx, opts, rect, vertical) {
  if (!opts.legal) return;
  // vertical: levels run left-to-right; otherwise bottom-to-top.
  const at = (v) => (vertical ? rect.x + (v / 255) * rect.w : rect.y + rect.h - (v / 255) * rect.h);
  ctx.fillStyle = "rgba(239,68,68,0.10)";
  if (vertical) {
    ctx.fillRect(rect.x, rect.y, at(LEGAL_LOW) - rect.x, rect.h);
    ctx.fillRect(at(LEGAL_HIGH), rect.y, rect.x + rect.w - at(LEGAL_HIGH), rect.h);
  } else {
    ctx.fillRect(rect.x, at(LEGAL_LOW), rect.w, rect.y + rect.h - at(LEGAL_LOW));
    ctx.fillRect(rect.x, rect.y, rect.w, at(LEGAL_HIGH) - rect.y);
  }
  ctx.strokeStyle = "rgba(251,191,36,0.9)";
  ctx.setLineDash([4, 3]);
  for (const v of [LEGAL_LOW, LEGAL_HIGH]) {
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(Math.round(at(v)) + 0.5, rect.y);
      ctx.lineTo(Math.round(at(v)) + 0.5, rect.y + rect.h);
    } else {
      ctx.moveTo(rect.x, Math.round(at(v)) + 0.5);
      ctx.lineTo(rect.x + rect.w, Math.round(at(v)) + 0.5);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawHistogram(ctx, stats, ghost, channels, opts) {
  const rect = { x: 0, y: 0, w: SCOPE_W, h: SCOPE_H - PAD_B };
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, SCOPE_W, SCOPE_H);
  ctx.font = "9px ui-monospace, monospace";
  ctx.textBaseline = "alphabetic";
  const ticks = opts.unit === "pct" ? TICKS_PCT : TICKS;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (const v of ticks) {
    const x = Math.min(SCOPE_W - 0.5, Math.round((v / 255) * SCOPE_W) + 0.5);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, rect.h);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    const label = levelText(v, opts.unit);
    ctx.textAlign = v === 0 ? "left" : v === 255 ? "right" : "center";
    ctx.fillText(label, Math.min(SCOPE_W - 1, Math.max(1, (v / 255) * SCOPE_W)), SCOPE_H - 2);
  }
  drawLegalBands(ctx, opts, rect, true);

  // Square-root scale so a few huge spikes (pure black / white) don't flatten the rest.
  const series = channels === "rgb"
    ? [["r", "rgba(239,68,68,0.55)"], ["g", "rgba(34,197,94,0.55)"], ["b", "rgba(59,130,246,0.55)"]]
    : [["luma", "rgba(230,230,235,0.75)"]];
  let peak = 1;
  for (const [k] of series) for (let i = 1; i < 255; i += 1) peak = Math.max(peak, stats[k][i]);
  const y = (n) => rect.h - Math.sqrt(Math.min(n, peak) / peak) * (rect.h - 4);

  if (ghost) {
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (let i = 0; i < 256; i += 1) {
      const gx = (i / 255) * SCOPE_W;
      const gy = y(ghost.luma[i]);
      if (i === 0) ctx.moveTo(gx, gy);
      else ctx.lineTo(gx, gy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.globalCompositeOperation = "lighter";
  for (const [k, color] of series) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, rect.h);
    for (let i = 0; i < 256; i += 1) ctx.lineTo((i / 255) * SCOPE_W, y(stats[k][i]));
    ctx.lineTo(SCOPE_W, rect.h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
}

function drawWaveform(ctx, wf, mode, opts) {
  const rect = { x: PAD_L, y: 4, w: SCOPE_W - PAD_L, h: SCOPE_H - 8 };
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, SCOPE_W, SCOPE_H);
  ctx.font = "9px ui-monospace, monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const ticks = opts.unit === "pct" ? TICKS_PCT : TICKS;
  for (const v of ticks) {
    const yy = Math.round(rect.y + rect.h - (v / 255) * rect.h) + 0.5;
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.beginPath();
    ctx.moveTo(rect.x, yy);
    ctx.lineTo(rect.x + rect.w, yy);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.fillText(levelText(v, opts.unit), PAD_L - 4, Math.min(SCOPE_H - 5, Math.max(6, yy)));
  }
  drawLegalBands(ctx, opts, rect, false);
  if (opts.legal) {
    ctx.fillStyle = "rgba(251,191,36,0.95)";
    for (const v of [LEGAL_LOW, LEGAL_HIGH]) {
      const yy = rect.y + rect.h - (v / 255) * rect.h;
      ctx.fillText(levelText(v, opts.unit), PAD_L - 4, v === LEGAL_LOW ? yy - 5 : yy + 5);
    }
  }
  const colors = mode === "parade" ? [[255, 80, 80], [70, 220, 110], [90, 150, 255]] : [[225, 230, 235]];
  const laneW = rect.w / wf.planes.length;
  const cw = laneW / wf.cols;
  const rh = rect.h / wf.rows;
  wf.planes.forEach((plane, p) => {
    const [r, g, b] = colors[p];
    for (let row = 0; row < wf.rows; row += 1) {
      for (let col = 0; col < wf.cols; col += 1) {
        const v = plane[row * wf.cols + col];
        if (v < 0.04) continue;
        ctx.fillStyle = `rgba(${r},${g},${b},${Math.min(0.95, v)})`;
        ctx.fillRect(rect.x + p * laneW + col * cw, rect.y + rect.h - (row + 1) * rh, Math.ceil(cw), Math.ceil(rh));
      }
    }
  });
}

function drawCurve(ctx, params) {
  const S = 96;
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  for (let i = 1; i < 4; i += 1) {
    const p = Math.round((i * S) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.3)";
  ctx.beginPath();
  ctx.moveTo(0, S);
  ctx.lineTo(S, 0);
  ctx.stroke();
  const lut = toneCurve(params);
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i <= TONE_SIZE; i += 8) {
    const x = (i / TONE_SIZE) * S;
    const y = S - lut[i] * S;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.lineWidth = 1;
}

const pct = (n) => (n < 0.0005 ? "0%" : n < 0.01 ? "<1%" : `${Math.round(n * 100)}%`);

export default function PhotoEditor({ capture, onClose, onSaved }) {
  const [phase, setPhase] = useState("loading"); // loading | ready | error
  const [loadError, setLoadError] = useState("");
  const [params, setParams] = useState(DEFAULTS);
  const [scope, setScope] = useState("histogram"); // histogram | luma | waveform | parade
  const [clipView, setClipView] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [stats, setStats] = useState(null);
  const [unit, setUnit] = useState("pct"); // scope numbers: "pct" 0-100 | "8bit" 0-255
  const [legal, setLegal] = useState(false); // mark the broadcast-safe 16-235 limits
  const [pixel, setPixel] = useState(null); // RGB under the pointer on the picture
  const [probe, setProbe] = useState(null); // text under the pointer, scope or picture
  const [format, setFormat] = useState(/\.jpe?g$/i.test(capture.filepath) ? "jpg" : "png");
  const [busy, setBusy] = useState(null); // "save" | "copy"
  const [note, setNote] = useState(null); // { ok, text, row }
  const [dims, setDims] = useState(null);

  const canvasRef = useRef(null);
  const scopeRef = useRef(null);
  const curveRef = useRef(null);
  const bitmapRef = useRef(null);
  const baseRef = useRef(null); // { data, width, height } preview-sized original
  const baseStatsRef = useRef(null);
  const workRef = useRef(null); // the edited preview pixels, for pointer readouts
  const frameRef = useRef(0);
  const dirty = useMemo(() => !isNeutral(params), [params]);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty && !note?.ok;

  const set = useCallback((key, value) => setParams((p) => ({ ...p, [key]: value })), []);

  // ---------- load ----------
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.api.readPhoto(capture.filepath);
        if (res?.error) throw new Error(res.error);
        const bitmap = await createImageBitmap(new Blob([res.bytes], { type: res.mime }));
        if (!alive) return bitmap.close();
        bitmapRef.current = bitmap;
        const scale = Math.min(1, PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height));
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        baseRef.current = { data: img.data, width: w, height: h };
        baseStatsRef.current = analyze(img.data);
        setDims({ width: bitmap.width, height: bitmap.height });
        setPhase("ready");
      } catch (e) {
        if (!alive) return;
        setLoadError(e.message || String(e));
        setPhase("error");
      }
    })();
    return () => {
      alive = false;
      bitmapRef.current?.close?.();
      bitmapRef.current = null;
    };
  }, [capture.filepath]);

  // ---------- render ----------
  useEffect(() => {
    if (phase !== "ready") return undefined;
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      const base = baseRef.current;
      const canvas = canvasRef.current;
      if (!base || !canvas) return;
      if (canvas.width !== base.width) {
        canvas.width = base.width;
        canvas.height = base.height;
      }
      const work = new Uint8ClampedArray(base.data);
      if (!comparing) applyAdjustments(work, base.width, base.height, params);
      workRef.current = { data: work, width: base.width, height: base.height };
      const st = analyze(work);
      setStats(st);

      const shown = clipView && !comparing ? new Uint8ClampedArray(work) : work;
      if (clipView && !comparing) paintClipping(shown, legal);
      canvas.getContext("2d").putImageData(new ImageData(shown, base.width, base.height), 0, 0);

      const sctx = scopeRef.current?.getContext("2d");
      if (sctx) {
        // Drawn at 2x so the numbers stay crisp on a Retina screen.
        sctx.setTransform(2, 0, 0, 2, 0, 0);
        const opts = { unit, legal };
        if (scope === "waveform" || scope === "parade") {
          drawWaveform(sctx, waveform(work, base.width, base.height, scope), scope, opts);
        } else {
          drawHistogram(sctx, st, dirty && !comparing ? baseStatsRef.current : null, scope === "luma" ? "luma" : "rgb", opts);
        }
      }
      const cctx = curveRef.current?.getContext("2d");
      if (cctx) drawCurve(cctx, comparing ? DEFAULTS : params);
    });
    return () => cancelAnimationFrame(frameRef.current);
  }, [phase, params, scope, clipView, comparing, dirty, unit, legal]);

  // ---------- actions ----------
  const requestClose = useCallback(() => {
    if (dirtyRef.current && !window.confirm("Discard your edits?")) return;
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        requestClose();
      } else if (tag !== "select" && tag !== "textarea" && !e.metaKey && !e.ctrlKey) {
        if (e.key === "\\") {
          e.preventDefault();
          setComparing(e.type === "keydown");
        } else if (e.key.toLowerCase() === "j" && e.type === "keydown") {
          setClipView((v) => !v);
        }
      }
    };
    const onUp = (e) => e.key === "\\" && setComparing(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onUp, true);
    };
  }, [requestClose]);

  // Renders the edit at the picture's real resolution.
  const renderFull = useCallback(async (type) => {
    const bitmap = bitmapRef.current;
    const c = document.createElement("canvas");
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    await new Promise((r) => setTimeout(r, 0)); // let the "Saving…" state paint first
    applyAdjustments(img.data, c.width, c.height, params);
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise((resolve) => c.toBlob(resolve, type, 0.95));
    if (!blob) throw new Error("The browser could not encode that image.");
    return new Uint8Array(await blob.arrayBuffer());
  }, [params]);

  const save = async () => {
    setBusy("save");
    setNote(null);
    try {
      const bytes = await renderFull(format === "jpg" ? "image/jpeg" : "image/png");
      const res = await window.api.savePhoto({ source: capture.filepath, bytes, format });
      if (res?.error) throw new Error(res.error);
      setNote({ ok: true, text: `Saved ${res.filename}`, row: res });
      onSaved?.({ ...res, time: capture.time, edited: true });
    } catch (e) {
      setNote({ ok: false, text: e.message || String(e) });
    }
    setBusy(null);
  };

  const copy = async () => {
    setBusy("copy");
    setNote(null);
    try {
      const bytes = await renderFull("image/png");
      const res = await window.api.writeClipboardImage(bytes);
      if (res?.error) throw new Error(res.error);
      setNote({ ok: true, text: "Copied to the clipboard" });
    } catch (e) {
      setNote({ ok: false, text: e.message || String(e) });
    }
    setBusy(null);
  };

  const ready = phase === "ready";

  return (
    // no-drag: this overlay covers the window's titlebar drag region.
    <div className="no-drag fixed inset-0 z-[60] flex flex-col bg-background" data-tour="fg-editor">
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2.5">
        <span className="min-w-0 truncate text-sm font-semibold">{capture.filename}</span>
        {dims && (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {dims.width}×{dims.height}
          </span>
        )}
        {note && (
          <span
            className={cn("flex min-w-0 items-center gap-1 truncate text-xs", note.ok ? "text-ok" : "text-destructive")}
          >
            {note.ok ? <Check className="size-3.5 shrink-0" /> : <TriangleAlert className="size-3.5 shrink-0" />}
            <span className="truncate">{note.text}</span>
            {note.row && (
              <button type="button" className="shrink-0 underline" onClick={() => window.api.reveal(note.row.filepath)}>
                Show
              </button>
            )}
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!ready}
            onPointerDown={() => setComparing(true)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
            title="Hold to see the original (or hold \)"
          >
            <Eye /> Original
          </Button>
          <Button
            variant={clipView ? "default" : "outline"}
            size="sm"
            disabled={!ready}
            onClick={() => setClipView((v) => !v)}
            title="Show clipped shadows (blue) and highlights (red) — J"
          >
            <TriangleAlert /> Clipping
          </Button>
          <Button variant="outline" size="sm" disabled={!ready || !!busy} onClick={copy}>
            {busy === "copy" ? <Loader2 className="animate-spin" /> : <Copy />} Copy
          </Button>
          <Select value={format} onValueChange={setFormat}>
            <SelectTrigger size="sm" className="w-24" aria-label="Format">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-[70]">
              <SelectItem value="png">PNG</SelectItem>
              <SelectItem value="jpg">JPEG</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" disabled={!ready || !!busy} onClick={save}>
            {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />} Save copy
          </Button>
          <Button variant="ghost" size="icon" aria-label="Close editor" onClick={requestClose}>
            <X />
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 items-center justify-center bg-stage p-4">
          {phase === "loading" && <Loader2 className="size-6 animate-spin text-muted-foreground" />}
          {phase === "error" && (
            <p className="max-w-sm text-center text-sm text-destructive">Could not open this image: {loadError}</p>
          )}
          <canvas
            ref={canvasRef}
            className={cn("max-h-full max-w-full object-contain shadow-lg", !ready && "hidden")}
            onMouseLeave={() => setPixel(null)}
            onMouseMove={(e) => {
              const w = workRef.current;
              if (!w) return;
              const r = e.currentTarget.getBoundingClientRect();
              const x = Math.min(w.width - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * w.width)));
              const y = Math.min(w.height - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * w.height)));
              const o = (y * w.width + x) * 4;
              const [R, G, B] = [w.data[o], w.data[o + 1], w.data[o + 2]];
              setPixel({ R, G, B, Y: 0.2126 * R + 0.7152 * G + 0.0722 * B });
            }}
          />
          {pixel && ready && (
            <span className="pointer-events-none absolute bottom-3 left-3 rounded bg-black/75 px-2 py-1 font-mono text-[11px] text-white">
              R {levelText(pixel.R, unit)} · G {levelText(pixel.G, unit)} · B {levelText(pixel.B, unit)} · Y{" "}
              {levelText(pixel.Y, unit)}
              {unit === "pct" ? "%" : ""}
            </span>
          )}
          {comparing && ready && (
            <span className="absolute left-6 top-6 rounded bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">
              ORIGINAL
            </span>
          )}
        </div>

        <aside className="flex w-[330px] shrink-0 flex-col gap-4 overflow-y-auto border-l p-3.5">
          <section className="space-y-2" data-tour="fg-scopes">
            <div className="flex gap-1">
              {[
                ["histogram", "RGB"],
                ["luma", "Luma"],
                ["waveform", "Waveform"],
                ["parade", "Parade"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScope(id)}
                  className={cn(
                    "flex-1 rounded-md border px-1.5 py-1 text-[11px] font-medium",
                    scope === id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <canvas
                ref={scopeRef}
                width={SCOPE_W * 2}
                height={SCOPE_H * 2}
                className="aspect-[288/140] w-full rounded-md border"
                onMouseLeave={() => setProbe(null)}
                onMouseMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const fx = (e.clientX - r.left) / r.width;
                  const fy = (e.clientY - r.top) / r.height;
                  const wave = scope === "waveform" || scope === "parade";
                  const lvl = wave
                    ? ((SCOPE_H - 4 - fy * SCOPE_H) / (SCOPE_H - 8)) * 255
                    : fx * 255;
                  const v = Math.max(0, Math.min(255, lvl));
                  setProbe(`Level ${levelText(v, "8bit")} · ${levelText(v, "pct")}%`);
                }}
              />
            </div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <button
                type="button"
                onClick={() => setUnit((u) => (u === "pct" ? "8bit" : "pct"))}
                className="rounded border px-1.5 py-0.5 font-mono hover:bg-accent"
                title="Switch the scale between 0–100% and 0–255"
              >
                {unit === "pct" ? "0–100 %" : "0–255"}
              </button>
              <button
                type="button"
                onClick={() => setLegal((v) => !v)}
                className={cn(
                  "rounded border px-1.5 py-0.5 font-mono hover:bg-accent",
                  legal && "border-amber-500 text-amber-500"
                )}
                title="Mark the broadcast-safe limits: 16 (6%) black and 235 (92%) white"
              >
                Legal 16–235
              </button>
              <span className="ml-auto truncate font-mono">{probe || "hover for a value"}</span>
            </div>
            <div className="flex items-end gap-3">
              <canvas ref={curveRef} width={96} height={96} className="size-[72px] rounded-md border" title="Tone curve" />
              {stats && (
                <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
                  <dt className="text-muted-foreground">Brightness</dt>
                  <dd className="m-0 text-right font-mono">{Math.round(stats.mean * 100)}%</dd>
                  <dt className="text-muted-foreground">{legal ? `Below ${LEGAL_LOW}` : "Crushed"}</dt>
                  <dd className={cn("m-0 text-right font-mono", (legal ? stats.belowLegal : stats.clipLow) > 0.01 && "text-sky-500")}>
                    {pct(legal ? stats.belowLegal : stats.clipLow)}
                  </dd>
                  <dt className="text-muted-foreground">{legal ? `Above ${LEGAL_HIGH}` : "Blown"}</dt>
                  <dd className={cn("m-0 text-right font-mono", (legal ? stats.aboveLegal : stats.clipHigh) > 0.01 && "text-red-500")}>
                    {pct(legal ? stats.aboveLegal : stats.clipHigh)}
                  </dd>
                </dl>
              )}
            </div>
          </section>

          <section className="space-y-2" data-tour="fg-presets">
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={!ready}
                onClick={() => baseStatsRef.current && setParams(autoParams(baseStatsRef.current))}
              >
                <WandSparkles /> Auto
              </Button>
              {PRESETS.map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  size="sm"
                  disabled={!ready}
                  onClick={() => setParams({ ...DEFAULTS, ...p.params })}
                >
                  {p.label}
                </Button>
              ))}
              <Button variant="ghost" size="sm" disabled={!dirty} onClick={() => setParams(DEFAULTS)}>
                <RotateCcw /> Reset
              </Button>
            </div>
          </section>

          {SLIDERS.map((g) => (
            <section key={g.group} className="space-y-2.5">
              <h3 className="m-0 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                {g.group}
              </h3>
              {g.items.map((item) => (
                <Slider key={item.key} item={item} value={params[item.key]} onChange={(v) => set(item.key, v)} />
              ))}
            </section>
          ))}
          <p className="m-0 text-[11px] leading-snug text-muted-foreground">
            Edits save as a new file beside the original — the capture itself is never changed. Hold{" "}
            <kbd className="rounded border px-1 font-mono">\</kbd> to compare, <kbd className="rounded border px-1 font-mono">J</kbd>{" "}
            for clipping.
          </p>
        </aside>
      </div>
    </div>
  );
}
