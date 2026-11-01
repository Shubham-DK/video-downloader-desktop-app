import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Eye, Loader2, RotateCcw, Save, TriangleAlert, WandSparkles, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  DEFAULTS,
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
const SCOPE_H = 120;

function drawHistogram(ctx, stats, ghost, channels) {
  ctx.clearRect(0, 0, SCOPE_W, SCOPE_H);
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, SCOPE_W, SCOPE_H);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i += 1) {
    const x = Math.round((i * SCOPE_W) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, SCOPE_H);
    ctx.stroke();
  }
  // Square-root scale so a few huge spikes (pure black / white) don't flatten the rest.
  const series = channels === "rgb"
    ? [["r", "rgba(239,68,68,0.55)"], ["g", "rgba(34,197,94,0.55)"], ["b", "rgba(59,130,246,0.55)"]]
    : [["luma", "rgba(230,230,235,0.75)"]];
  let peak = 1;
  for (const [k] of series) for (let i = 1; i < 255; i += 1) peak = Math.max(peak, stats[k][i]);
  const y = (n) => SCOPE_H - (Math.sqrt(Math.min(n, peak) / peak) * (SCOPE_H - 4));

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
    ctx.moveTo(0, SCOPE_H);
    for (let i = 0; i < 256; i += 1) ctx.lineTo((i / 255) * SCOPE_W, y(stats[k][i]));
    ctx.lineTo(SCOPE_W, SCOPE_H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
}

function drawWaveform(ctx, wf, mode) {
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, SCOPE_W, SCOPE_H);
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  for (let i = 1; i < 4; i += 1) {
    const yy = Math.round((i * SCOPE_H) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.lineTo(SCOPE_W, yy);
    ctx.stroke();
  }
  const colors = mode === "parade" ? [[255, 80, 80], [70, 220, 110], [90, 150, 255]] : [[225, 230, 235]];
  const laneW = SCOPE_W / wf.planes.length;
  const cw = laneW / wf.cols;
  const rh = SCOPE_H / wf.rows;
  wf.planes.forEach((plane, p) => {
    const [r, g, b] = colors[p];
    for (let row = 0; row < wf.rows; row += 1) {
      for (let col = 0; col < wf.cols; col += 1) {
        const v = plane[row * wf.cols + col];
        if (v < 0.04) continue;
        ctx.fillStyle = `rgba(${r},${g},${b},${Math.min(0.95, v)})`;
        ctx.fillRect(p * laneW + col * cw, SCOPE_H - (row + 1) * rh, Math.ceil(cw), Math.ceil(rh));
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
      const st = analyze(work);
      setStats(st);

      const shown = clipView && !comparing ? new Uint8ClampedArray(work) : work;
      if (clipView && !comparing) paintClipping(shown);
      canvas.getContext("2d").putImageData(new ImageData(shown, base.width, base.height), 0, 0);

      const sctx = scopeRef.current?.getContext("2d");
      if (sctx) {
        if (scope === "waveform" || scope === "parade") {
          drawWaveform(sctx, waveform(work, base.width, base.height, scope), scope);
        } else {
          drawHistogram(sctx, st, dirty && !comparing ? baseStatsRef.current : null, scope === "luma" ? "luma" : "rgb");
        }
      }
      const cctx = curveRef.current?.getContext("2d");
      if (cctx) drawCurve(cctx, comparing ? DEFAULTS : params);
    });
    return () => cancelAnimationFrame(frameRef.current);
  }, [phase, params, scope, clipView, comparing, dirty]);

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
          />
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
              <canvas ref={scopeRef} width={SCOPE_W} height={SCOPE_H} className="h-[120px] w-full rounded-md border" />
            </div>
            <div className="flex items-end gap-3">
              <canvas ref={curveRef} width={96} height={96} className="size-[72px] rounded-md border" title="Tone curve" />
              {stats && (
                <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
                  <dt className="text-muted-foreground">Brightness</dt>
                  <dd className="m-0 text-right font-mono">{Math.round(stats.mean * 100)}%</dd>
                  <dt className="text-muted-foreground">Crushed</dt>
                  <dd className={cn("m-0 text-right font-mono", stats.clipLow > 0.01 && "text-sky-500")}>
                    {pct(stats.clipLow)}
                  </dd>
                  <dt className="text-muted-foreground">Blown</dt>
                  <dd className={cn("m-0 text-right font-mono", stats.clipHigh > 0.01 && "text-red-500")}>
                    {pct(stats.clipHigh)}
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
