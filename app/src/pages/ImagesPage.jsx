import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  EyeOff,
  FolderOpen,
  ImagePlus,
  Loader2,
  Square,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import RedactOverlay from "@/components/RedactOverlay.jsx";
import {
  FORMATS,
  MAX_EDGES,
  compress,
  fitSize,
  formatBytes,
  loadSource,
  outputFormat,
  thumbnailUrl,
} from "@/lib/compress";
import { cn, shortPath } from "@/lib/utils";

const DEFAULTS = {
  format: "same",
  mode: "quality",
  quality: 80,
  targetKB: 500,
  maxEdge: 0,
  quantize: true,
  dest: "beside",
  folder: "",
};

const PREF_KEYS = Object.keys(DEFAULTS);

let itemSeq = 0;

const sectionLabel = "text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground";
const panelTitle = "text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground";
const panelHead =
  "flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2";

const normExt = (ext) => (ext === "jpeg" ? "jpg" : ext);
const percentSaved = (before, after) => Math.round((1 - after / before) * 100);

function Saving({ before, after, className }) {
  const pct = percentSaved(before, after);
  return (
    <span className={cn("tabular-nums", pct > 0 ? "text-ok" : "text-destructive", className)}>
      {pct > 0 ? `−${pct}%` : `+${-pct}%`}
    </span>
  );
}

export default function ImagesPage({
  onStatus = () => {},
  registerMenu = () => {},
  active = false,
}) {
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [settings, setSettings] = useState(DEFAULTS);
  const [selSource, setSelSource] = useState(null); // { id, source, url }
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [lastSaved, setLastSaved] = useState(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState({ x: 50, y: 50 });
  const [dragOver, setDragOver] = useState(false);
  const [redact, setRedact] = useState(false);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const stopRef = useRef(false);
  const metaBusy = useRef(false);
  const previewToken = useRef(0);
  const stageRef = useRef(null);
  const dragging = useRef(false);
  const prefsTimer = useRef(null);

  const selected = items.find((i) => i.id === selectedId) || null;

  // ---------- prefs ----------

  useEffect(() => {
    window.api
      .imagesGetPrefs()
      .then((prefs) => {
        const picked = {};
        for (const key of PREF_KEYS) if (prefs?.[key] !== undefined) picked[key] = prefs[key];
        setSettings((cur) => ({ ...cur, ...picked }));
      })
      .catch(() => {});
  }, []);

  const update = useCallback((patch) => {
    setSettings((cur) => ({ ...cur, ...patch }));
    // Debounced: the quality slider fires on every pixel of travel.
    clearTimeout(prefsTimer.current);
    prefsTimer.current = setTimeout(() => {
      window.api.imagesSetPrefs(settingsRef.current).catch(() => {});
    }, 400);
  }, []);

  // ---------- adding / removing ----------

  const updateItem = useCallback((id, patch) => {
    setItems((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);

  const addFiles = useCallback(
    (res) => {
      if (!res || res.cancelled) return;
      if (res.error) {
        onStatus(res.error, "error");
        return;
      }
      const known = new Set(itemsRef.current.map((r) => r.path));
      const fresh = (res.files || [])
        .filter((f) => !known.has(f.path))
        .map((f) => ({ ...f, ext: normExt(f.ext), id: `img-${++itemSeq}`, status: "pending" }));
      if (!fresh.length) {
        onStatus(
          res.files?.length ? "Those images are already in the list." : "No images found there.",
          "error"
        );
        return;
      }
      setItems((rows) => [...rows, ...fresh]);
      setSelectedId((cur) => cur ?? fresh[0].id);
      onStatus(
        `Added ${fresh.length} image${fresh.length === 1 ? "" : "s"}${res.truncated ? " (stopped at 2,000)" : ""}`
      );
    },
    [onStatus]
  );

  const browse = useCallback(async () => {
    try {
      addFiles(await window.api.imagesBrowse());
    } catch (e) {
      onStatus("Could not open those files.", "error");
    }
  }, [addFiles, onStatus]);

  useEffect(() => {
    registerMenu({ "images-add": browse });
  }, [registerMenu, browse]);

  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
    if (paths.length) addFiles(await window.api.imagesExpand(paths));
  };

  const removeItem = (id) => {
    if (running) return;
    setItems((rows) => {
      const row = rows.find((r) => r.id === id);
      if (row?.thumb) URL.revokeObjectURL(row.thumb);
      const next = rows.filter((r) => r.id !== id);
      if (id === selectedId) {
        const idx = rows.findIndex((r) => r.id === id);
        setSelectedId(next[Math.min(idx, next.length - 1)]?.id ?? null);
      }
      return next;
    });
  };

  const clearAll = () => {
    if (running) return;
    for (const row of items) if (row.thumb) URL.revokeObjectURL(row.thumb);
    setItems([]);
    setSelectedId(null);
    setLastSaved(null);
  };

  // ---------- thumbnails + dimensions, one file at a time ----------

  useEffect(() => {
    if (metaBusy.current) return;
    const next = items.find((r) => !r.meta);
    if (!next) return;
    metaBusy.current = true;
    (async () => {
      let patch;
      try {
        const source = await loadSource(next.path);
        patch = {
          meta: true,
          width: source.width,
          height: source.height,
          thumb: await thumbnailUrl(source),
        };
      } catch (e) {
        patch = {
          meta: true,
          unreadable: true,
          status: "error",
          error: e.message || "Could not read this image.",
        };
      }
      metaBusy.current = false;
      if (!itemsRef.current.some((r) => r.id === next.id) && patch.thumb)
        URL.revokeObjectURL(patch.thumb);
      updateItem(next.id, patch);
    })();
  }, [items, updateItem]);

  // ---------- selected image + live preview ----------

  useEffect(() => {
    if (!selected || selected.unreadable) {
      setSelSource(null);
      return undefined;
    }
    let cancelled = false;
    let url = null;
    loadSource(selected.path)
      .then((source) => {
        if (cancelled) return;
        url = URL.createObjectURL(source.blob);
        setSelSource({ id: selected.id, source, url });
      })
      .catch((e) => !cancelled && setPreviewError(e.message || "Could not read this image."));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // Only the identity of the file matters here, not its status updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.unreadable]);

  const encodeKey = JSON.stringify([
    selected?.masks || [],
    settings.format,
    settings.mode,
    settings.quality,
    settings.targetKB,
    settings.maxEdge,
    settings.quantize,
  ]);

  useEffect(() => {
    if (!selSource || !selected) {
      setPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
      return undefined;
    }
    const token = ++previewToken.current;
    setPreviewBusy(true);
    setPreviewError("");
    const timer = setTimeout(async () => {
      try {
        const masks = itemsRef.current.find((r) => r.id === selSource.id)?.masks || [];
        const out = await compress(selSource.source, selected.ext, settingsRef.current, masks);
        if (token !== previewToken.current) return;
        setPreview((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return {
            ...out,
            id: selSource.id,
            size: out.blob.size,
            url: URL.createObjectURL(out.blob),
          };
        });
      } catch (e) {
        if (token === previewToken.current) setPreviewError(e.message || "Compression failed.");
      } finally {
        if (token === previewToken.current) setPreviewBusy(false);
      }
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selSource, encodeKey]);

  // ---------- batch ----------

  const runnable = items.filter((r) => !r.unreadable);
  const pending = runnable.filter((r) => r.status !== "done" && r.status !== "skipped");
  const batch = pending.length ? pending : runnable;

  const run = async () => {
    const cfg = settingsRef.current;
    let folder = null;
    if (cfg.dest === "folder") {
      folder = cfg.folder;
      if (!folder) {
        const picked = await window.api.imagesPickFolder();
        if (picked.cancelled) return;
        folder = picked.folder;
        update({ folder });
      }
    }

    const queue = batch.map((r) => r.id);
    stopRef.current = false;
    setRunning(true);
    setProgress({ done: 0, total: queue.length });
    let before = 0;
    let after = 0;
    let last = null;
    let failures = 0;

    for (let i = 0; i < queue.length; i += 1) {
      if (stopRef.current) break;
      const row = itemsRef.current.find((r) => r.id === queue[i]);
      if (!row) continue;
      updateItem(row.id, { status: "working", error: undefined });
      try {
        const source = selSource?.id === row.id ? selSource.source : await loadSource(row.path);
        const masks = row.masks || [];
        const redacted = masks.length > 0;
        const out = await compress(source, row.ext, cfg, masks);
        // A bigger file is never worth writing — an already well-compressed
        // JPEG re-saved at high quality, or a HEIC (far more efficient than
        // JPEG) under "Same as original". The exceptions are a format the
        // user picked on purpose (e.g. HEIC → JPEG for compatibility) and a
        // redacted image, where the masked copy is the whole point.
        const explicitConversion = cfg.format !== "same" && out.format !== row.ext;
        if (!redacted && !explicitConversion && out.blob.size >= row.size) {
          updateItem(row.id, { status: "skipped", result: { size: out.blob.size } });
        } else {
          const saved = await window.api.imagesSave({
            source: row.path,
            bytes: new Uint8Array(await out.blob.arrayBuffer()),
            format: out.format,
            folder,
            redacted,
          });
          if (saved.error) throw new Error(saved.error);
          before += row.size;
          after += saved.size;
          last = saved.filepath;
          updateItem(row.id, {
            status: "done",
            result: {
              ...saved,
              quality: out.quality,
              missed: out.missed,
              width: out.width,
              height: out.height,
            },
          });
        }
      } catch (e) {
        failures += 1;
        updateItem(row.id, { status: "error", error: e.message || "Compression failed." });
      }
      setProgress({ done: i + 1, total: queue.length });
    }

    setRunning(false);
    if (last) setLastSaved(last);
    const stopped = stopRef.current ? " (stopped)" : "";
    if (before > 0) {
      onStatus(
        `Saved ${formatBytes(before - after)} (−${percentSaved(before, after)}%)${stopped}${failures ? ` · ${failures} failed` : ""}`,
        failures ? "error" : "ok"
      );
    } else {
      onStatus(
        failures
          ? `${failures} image${failures === 1 ? "" : "s"} failed${stopped}`
          : `Nothing needed saving${stopped}`,
        failures ? "error" : "ok"
      );
    }
  };

  const totals = useMemo(() => {
    let before = 0;
    let after = 0;
    let count = 0;
    for (const r of items) {
      if (r.status !== "done") continue;
      before += r.size;
      after += r.result.size;
      count += 1;
    }
    return { before, after, count };
  }, [items]);

  // ---------- compare stage ----------

  const zoomScale = useMemo(() => {
    const stage = stageRef.current;
    if (!zoom || !stage || !selSource) return 1;
    const { width, height } = selSource.source;
    const fit = Math.min(stage.clientWidth / width, stage.clientHeight / height);
    // 1 image pixel = 1 screen pixel; at least 2× so small images still zoom.
    return Math.max(2, 1 / (fit * (window.devicePixelRatio || 1)));
  }, [zoom, selSource]);

  const stagePoint = (e) => {
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)),
    };
  };

  // ---------- redaction ----------

  // Editing boxes makes any earlier result stale, so the image goes back into
  // the "to compress" batch.
  const setMasks = useCallback((id, masks) => {
    setItems((rows) =>
      rows.map((r) =>
        r.id === id
          ? {
              ...r,
              masks,
              status: r.status === "done" || r.status === "skipped" ? "pending" : r.status,
            }
          : r
      )
    );
  }, []);

  const commitMasks = useCallback(
    (masks) => selectedId && setMasks(selectedId, masks),
    [selectedId, setMasks]
  );

  const copyMasksToAll = () => {
    const masks = selected?.masks || [];
    const others = itemsRef.current.filter((r) => r.id !== selectedId);
    for (const r of others) setMasks(r.id, masks);
    onStatus(
      `Copied ${masks.length} box${masks.length === 1 ? "" : "es"} to ${others.length} other image${others.length === 1 ? "" : "s"}`
    );
  };

  const toggleRedact = () => {
    setZoom(false);
    setRedact((r) => !r);
  };

  // Unzoomed, dragging anywhere moves the split. Zoomed, the pointer pans (the
  // zoom is anchored under it) and only the handle moves the split.
  const onStageDown = (e) => {
    if (!selSource || redact || e.button !== 0) return;
    if (zoom && !e.target.closest("[data-split-handle]")) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSplit(stagePoint(e).x);
  };
  const onStageMove = (e) => {
    if (!selSource) return;
    if (dragging.current) setSplit(stagePoint(e).x);
    else if (zoom) setOrigin(stagePoint(e));
  };
  const onStageUp = () => {
    dragging.current = false;
  };
  const toggleZoom = (e) => {
    if (e?.clientX != null && stageRef.current) setOrigin(stagePoint(e));
    setZoom((z) => !z);
  };

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (
        e.target instanceof Element &&
        e.target.closest("input, textarea, [role=combobox], [role=listbox]")
      )
        return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === "z" && plain && !redact) setZoom((z) => !z);
      if (e.key === "r" && plain && selected && !selected.unreadable) toggleRedact();
      if (e.key === "Escape" && redact) setRedact(false);
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
        e.preventDefault();
        const idx = items.findIndex((r) => r.id === selectedId);
        const next =
          e.key === "ArrowDown" ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
        setSelectedId(items[next].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, items, selectedId, redact, selected]);

  const layerStyle = zoom
    ? { transform: `scale(${zoomScale})`, transformOrigin: `${origin.x}% ${origin.y}%` }
    : undefined;

  // While the next image loads, the previous one's result must not be shown
  // over it (or reported as its size).
  const shown =
    preview && selSource && preview.id === selSource.id && selSource.id === selectedId
      ? preview
      : null;

  const selFormat = selected ? outputFormat(settings.format, selected.ext) : null;
  const pngOutput =
    settings.format === "png" || (settings.format === "same" && items.some((r) => r.ext === "png"));
  const targetIgnored = settings.mode === "target" && selFormat === "png";
  const plannedSize = selected?.width
    ? fitSize(selected.width, selected.height, settings.maxEdge)
    : null;

  // ---------- render ----------

  return (
    <div
      className={cn(
        "relative grid h-full grid-cols-1 gap-3.5 overflow-auto p-3.5 xl:grid-cols-[minmax(0,1fr)_320px] xl:overflow-hidden"
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary/10 text-sm font-semibold">
          Drop images or folders to add them
        </div>
      )}

      {/* ---------- Left column: compare + list ---------- */}
      <div className="flex min-h-0 min-w-0 flex-col gap-3.5">
        <Card
          className="flex min-h-80 flex-1 flex-col gap-0 overflow-hidden py-0"
          data-tour="img-preview"
        >
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Before / After</CardTitle>
            {selected && (
              <span
                className="min-w-0 truncate text-[11.5px] text-muted-foreground"
                title={selected.path}
              >
                {selected.name}
              </span>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              {previewBusy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={redact ? "default" : "ghost"}
                    size="sm"
                    className="h-7"
                    disabled={!selSource}
                    onClick={toggleRedact}
                    data-tour="img-redact"
                  >
                    <EyeOff />
                    {redact ? "Done" : "Redact"}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Cover ID numbers, addresses, faces… with solid black boxes (R)
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant={zoom ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7"
                    disabled={!selSource || redact}
                    onClick={() => setZoom((z) => !z)}
                  >
                    {zoom ? <ZoomOut /> : <ZoomIn />}
                    {zoom ? "Fit" : "100%"}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Zoom to actual pixels to judge quality (Z, or double-click)
                </TooltipContent>
              </Tooltip>
            </div>
          </CardHeader>

          <div
            ref={stageRef}
            className={cn(
              "relative min-h-0 flex-1 touch-none select-none overflow-hidden bg-stage",
              selSource && !redact && (zoom ? "cursor-zoom-out" : "cursor-ew-resize")
            )}
            onPointerDown={onStageDown}
            onPointerMove={onStageMove}
            onPointerUp={onStageUp}
            onPointerCancel={onStageUp}
            onDoubleClick={selSource && !redact ? toggleZoom : undefined}
          >
            {selSource ? (
              <>
                <div className="absolute inset-0">
                  <img
                    src={selSource.url}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 size-full object-contain"
                    style={layerStyle}
                  />
                </div>
                {redact && (
                  <RedactOverlay
                    key={selSource.id}
                    stageRef={stageRef}
                    width={selSource.source.width}
                    height={selSource.source.height}
                    masks={selected?.masks || []}
                    onCommit={commitMasks}
                  />
                )}
                {shown && !redact && (
                  <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
                    <img
                      src={shown.url}
                      alt=""
                      draggable={false}
                      className="absolute inset-0 size-full object-contain"
                      style={layerStyle}
                    />
                  </div>
                )}
                {!redact && (
                  <div
                    data-split-handle
                    className="absolute inset-y-0 z-10 w-4 -translate-x-1/2 cursor-ew-resize"
                    style={{ left: `${split}%` }}
                  >
                    <div className="mx-auto h-full w-0.5 bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" />
                    <div className="absolute left-1/2 top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/50 shadow" />
                  </div>
                )}
                <span className="pointer-events-none absolute left-2 top-2 z-20 rounded-[3px] bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {redact ? "REDACT · DRAG TO COVER" : `ORIGINAL · ${formatBytes(selected?.size)}`}
                </span>
                {!redact && (
                  <span className="pointer-events-none absolute right-2 top-2 rounded-[3px] bg-crop px-1.5 py-0.5 font-mono text-[10px] font-bold text-black">
                    {shown
                      ? `${FORMATS[shown.format].label.toUpperCase()} · ${formatBytes(shown.size)}`
                      : "…"}
                  </span>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={browse}
                data-tour="img-drop"
                className="flex size-full flex-col items-center justify-center gap-2 text-center"
              >
                <ImagePlus className="size-8 text-neutral-500" />
                <div className="text-sm font-semibold text-neutral-400">
                  {selected?.unreadable ? selected.error : "Drop images or a folder here"}
                </div>
                <div className="text-xs text-neutral-500">
                  or click to choose · JPEG, PNG, WebP, HEIC, AVIF, TIFF, BMP · ⌘⇧O
                </div>
              </button>
            )}
          </div>

          <div className="flex min-h-10 flex-none flex-wrap items-center gap-x-4 gap-y-1 border-t px-3.5 py-2 font-mono text-[11.5px] tabular-nums">
            {redact && selected ? (
              <>
                <span className="font-sans text-muted-foreground">
                  {(selected.masks || []).length
                    ? `${selected.masks.length} box${selected.masks.length === 1 ? "" : "es"} — drag to move, corners to resize, Delete removes the selected one.`
                    : "Drag over anything sensitive — ID numbers, names, addresses, signatures, faces, barcodes."}
                </span>
                <div className="ml-auto flex items-center gap-1.5 font-sans">
                  {items.length > 1 && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7"
                          onClick={copyMasksToAll}
                          disabled={!(selected.masks || []).length}
                        >
                          <Copy />
                          Use on all images
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        Replace every other image's boxes with these — for scans with the same
                        layout
                      </TooltipContent>
                    </Tooltip>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7"
                    onClick={() => commitMasks([])}
                    disabled={!(selected.masks || []).length}
                  >
                    Clear boxes
                  </Button>
                </div>
              </>
            ) : selected && shown && !previewError ? (
              <>
                <span className="text-muted-foreground">
                  {selected.width}×{selected.height} · {formatBytes(selected.size)}
                </span>
                <span className="text-muted-foreground">→</span>
                <span>
                  {shown.width}×{shown.height} · {FORMATS[shown.format].label}
                  {shown.quality != null && ` q${shown.quality}`} · {formatBytes(shown.size)}
                </span>
                <Saving before={selected.size} after={shown.size} className="font-semibold" />
                {shown.missed && (
                  <span className="font-sans text-destructive">
                    Can't reach {settings.targetKB} KB at this size — try a smaller Resize.
                  </span>
                )}
                {shown.size >= selected.size &&
                  !selected.masks?.length &&
                  (settings.format === "same" || shown.format === selected.ext) && (
                    <span className="font-sans text-muted-foreground">
                      Bigger than the original, so this image will be left as it is.
                    </span>
                  )}
                {targetIgnored && (
                  <span className="font-sans text-muted-foreground">
                    PNG has no quality setting; target size ignored.
                  </span>
                )}
              </>
            ) : (
              <span
                className={cn(
                  "font-sans",
                  previewError ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {previewError ||
                  (selected
                    ? "Working out the size…"
                    : "Drag the divider to compare. Nothing is saved until you press Compress.")}
              </span>
            )}
          </div>
        </Card>

        <Card
          className="flex h-60 flex-none flex-col gap-0 overflow-hidden py-0"
          data-tour="img-list"
        >
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Images</CardTitle>
            <Badge variant="secondary" className="font-mono text-[10px] tabular-nums">
              {items.length}
            </Badge>
            {totals.count > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatBytes(totals.before)} → {formatBytes(totals.after)}{" "}
                <Saving before={totals.before} after={totals.after} />
              </span>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              <Button variant="ghost" size="sm" className="h-7" onClick={browse} disabled={running}>
                <ImagePlus />
                Add…
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7"
                onClick={clearAll}
                disabled={running || !items.length}
              >
                <Trash2 />
                Clear
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2.5">
            {items.length === 0 && (
              <p className="m-0 p-1 text-[11.5px] text-muted-foreground">
                No images yet. Drop files or whole folders anywhere on this screen.
              </p>
            )}
            {items.map((row) => (
              <div
                key={row.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(row.id)}
                onKeyDown={(e) => e.key === "Enter" && setSelectedId(row.id)}
                className={cn(
                  "group grid cursor-pointer grid-cols-[48px_minmax(0,1fr)_auto_auto] items-center gap-2.5 rounded-md border bg-inset p-1.5 transition-colors",
                  row.id === selectedId
                    ? "border-primary/70 bg-primary/10"
                    : "hover:border-foreground/20"
                )}
              >
                <div className="flex h-9 w-12 items-center justify-center overflow-hidden rounded-[3px] bg-stage">
                  {row.thumb ? (
                    <img
                      src={row.thumb}
                      alt=""
                      className="size-full object-cover"
                      draggable={false}
                    />
                  ) : (
                    !row.meta && <Loader2 className="size-3.5 animate-spin text-neutral-500" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-medium" title={row.path}>
                    {row.name}
                  </div>
                  <div className="truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                    {row.width ? `${row.width}×${row.height} · ` : ""}
                    {formatBytes(row.size)}
                    {row.masks?.length > 0 && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-[3px] bg-foreground px-1 font-sans text-[9.5px] font-bold text-background">
                        <EyeOff className="size-2.5" />
                        {row.masks.length}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] tabular-nums">
                  {row.status === "working" && (
                    <Loader2 className="ml-auto size-3.5 animate-spin text-muted-foreground" />
                  )}
                  {row.status === "done" && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="flex flex-col items-end hover:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            window.api.reveal(row.result.filepath);
                          }}
                        >
                          <span>{formatBytes(row.result.size)}</span>
                          <Saving
                            before={row.size}
                            after={row.result.size}
                            className="text-[10.5px]"
                          />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-80 break-all">
                        {row.result.filename} — click to show in Finder
                        {row.result.missed ? " (could not reach the target size)" : ""}
                      </TooltipContent>
                    </Tooltip>
                  )}
                  {row.status === "skipped" && (
                    <span
                      className="font-sans text-[11px] text-muted-foreground"
                      title={`Would have been ${formatBytes(row.result.size)}, so nothing was saved`}
                    >
                      Original is smaller
                    </span>
                  )}
                  {row.status === "error" && (
                    <span
                      className="block max-w-40 truncate font-sans text-[11px] text-destructive"
                      title={row.error}
                    >
                      {row.error}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${row.name}`}
                  disabled={running}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeItem(row.id);
                  }}
                  className="rounded-sm p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 disabled:hidden"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* ---------- Right column: settings + save ---------- */}
      <div className="flex min-h-0 flex-col gap-3.5 xl:overflow-y-auto">
        <Card className="gap-0 py-0" data-tour="img-settings">
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Settings</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3.5 p-3.5">
            <div className="flex flex-col gap-1.5">
              <Label className={sectionLabel}>Format</Label>
              <Select value={settings.format} onValueChange={(v) => update({ format: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="same">Same as original</SelectItem>
                  <SelectItem value="jpg">JPEG — photos, works everywhere</SelectItem>
                  <SelectItem value="webp">WebP — smallest, for the web</SelectItem>
                  <SelectItem value="png">PNG — graphics, keeps transparency</SelectItem>
                </SelectContent>
              </Select>
              {settings.format === "same" && (
                <p className="m-0 text-[11px] text-muted-foreground">
                  HEIC, TIFF, AVIF and BMP are saved as JPEG.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className={sectionLabel}>Compress by</Label>
              <div role="radiogroup" className="grid grid-cols-2 rounded-md border bg-inset p-0.5">
                {[
                  ["quality", "Quality"],
                  ["target", "Target size"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={settings.mode === value}
                    onClick={() => update({ mode: value })}
                    className={cn(
                      "rounded-[5px] py-1 text-[12px] font-semibold transition-colors",
                      settings.mode === value
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {settings.mode === "quality" ? (
                <div className="flex flex-col gap-1 pt-1">
                  <div className="flex items-baseline justify-between text-[11.5px]">
                    <span className="text-muted-foreground">Smaller file</span>
                    <span className="font-mono text-[13px] font-semibold tabular-nums">
                      {settings.quality}
                    </span>
                    <span className="text-muted-foreground">Better quality</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={settings.quality}
                    aria-label="Quality"
                    onChange={(e) => update({ quality: Number(e.target.value) })}
                    onDoubleClick={() => update({ quality: DEFAULTS.quality })}
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-border accent-primary"
                  />
                  <p className="m-0 text-[11px] text-muted-foreground">
                    75–85 looks the same as the original for most photos. Applies to JPEG and WebP.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-1 pt-1">
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={10}
                      step={50}
                      value={settings.targetKB}
                      onChange={(e) =>
                        update({ targetKB: Math.max(1, Number(e.target.value) || 0) })
                      }
                      className="h-8 font-mono"
                    />
                    <span className="text-[12px] text-muted-foreground">KB max</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {[100, 250, 500, 1000, 2000].map((kb) => (
                      <button
                        key={kb}
                        type="button"
                        onClick={() => update({ targetKB: kb })}
                        className={cn(
                          "rounded border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors",
                          settings.targetKB === kb
                            ? "border-primary/70 bg-primary/10"
                            : "hover:bg-accent"
                        )}
                      >
                        {kb >= 1000 ? `${kb / 1000} MB` : `${kb} KB`}
                      </button>
                    ))}
                  </div>
                  <p className="m-0 text-[11px] text-muted-foreground">
                    Finds the best quality that fits under the size, per image. Applies to JPEG and
                    WebP.
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className={sectionLabel}>Resize</Label>
              <Select
                value={String(settings.maxEdge)}
                onValueChange={(v) => update({ maxEdge: Number(v) })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MAX_EDGES.map((edge) => (
                    <SelectItem key={edge} value={String(edge)}>
                      {edge ? `Longest side ${edge} px` : "Keep original size"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {plannedSize && (
                <p className="m-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {selected.width}×{selected.height} → {plannedSize.width}×{plannedSize.height}
                </p>
              )}
            </div>

            {pngOutput && (
              <label className="flex cursor-pointer items-start gap-2 text-[11.5px] text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5 size-3.5 accent-primary"
                  checked={settings.quantize}
                  onChange={(e) => update({ quantize: e.target.checked })}
                />
                <span>
                  Reduce PNGs to 256 colours — usually 60–80% smaller. Untick to keep PNGs
                  pixel-perfect.
                </span>
              </label>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0" data-tour="img-save">
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Save</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-3.5">
            <div className="flex flex-col gap-1.5">
              <Label className={sectionLabel}>Save to</Label>
              <Select value={settings.dest} onValueChange={(v) => update({ dest: v })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="beside">Next to each original (“-compressed”)</SelectItem>
                  <SelectItem value="folder">A folder I choose</SelectItem>
                </SelectContent>
              </Select>
              {settings.dest === "folder" && (
                <div className="flex items-center gap-2">
                  <p
                    className="m-0 min-w-0 flex-1 truncate text-[11px] text-muted-foreground"
                    title={settings.folder}
                  >
                    {settings.folder
                      ? shortPath(settings.folder, 3)
                      : "You'll be asked when you compress."}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7"
                    onClick={async () => {
                      const picked = await window.api.imagesPickFolder();
                      if (!picked.cancelled) update({ folder: picked.folder });
                    }}
                  >
                    <FolderOpen />
                    Choose…
                  </Button>
                </div>
              )}
            </div>

            {running ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between font-mono text-[11.5px] tabular-nums">
                  <span>Compressing…</span>
                  <span>
                    {progress.done} / {progress.total}
                  </span>
                </div>
                <Progress value={progress.total ? (progress.done / progress.total) * 100 : 0} />
                <Button variant="outline" onClick={() => (stopRef.current = true)}>
                  <Square />
                  Stop after this image
                </Button>
              </div>
            ) : (
              <Button className="w-full" disabled={!batch.length} onClick={run}>
                <ImagePlus />
                {batch.length === 0
                  ? "Compress"
                  : `${pending.length ? "Compress" : "Compress again"} ${batch.length} image${batch.length === 1 ? "" : "s"}`}
              </Button>
            )}

            {lastSaved && !running && (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => window.api.reveal(lastSaved)}
              >
                <FolderOpen />
                Show in Finder
              </Button>
            )}

            <p className="m-0 text-[11px] leading-snug text-muted-foreground">
              Originals are never changed. Camera details and GPS location are stripped from the new
              files. Redacted copies are saved as “-redacted”, with the boxes burned into the
              pixels.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
