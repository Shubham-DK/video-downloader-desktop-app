import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  Eye,
  Film,
  FolderOpen,
  Grid3x3,
  Hand,
  Hexagon,
  Loader2,
  PenLine,
  PersonStanding,
  Pipette,
  Play,
  RotateCcw,
  Scan,
  ScanEye,
  ScanFace,
  Smile,
  Sparkles,
  Square,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  CAPTION_LANGS,
  CAPTION_MODELS,
  DEFAULT_STYLE,
  DEFAULT_TRACKER_OPTS,
  LANDMARKS,
  TRACKERS,
  TRACKER_BY_ID,
  UNMIRROR,
  formatBytes,
  rgbHex,
  swatchBackground,
} from "@/lib/tracking";
import { cn, formatTime, shortPath } from "@/lib/utils";

const sectionLabel = "text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground";
const panelTitle = "text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground";
const panelHead =
  "flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2";

const PLACEHOLDER_ICON = {
  facemesh: Grid3x3,
  iris: ScanEye,
  blendshapes: Activity,
  pose: PersonStanding,
  segmentation: Scan,
  gesture: Hand,
};
const TRACKER_ICON = { lips: Smile, hand: Hand, pen: PenLine };

const DEFAULTS = {
  selected: ["lips"],
  styleMode: "shared",
  styles: { shared: DEFAULT_STYLE },
  trackerOpts: DEFAULT_TRACKER_OPTS,
  captions: { mode: "off", lang: "auto", model: "medium", retranscribe: false },
  unmirror: "none",
  webm: false,
  preview: true,
  combined: true,
};
const PREF_KEYS = Object.keys(DEFAULTS);

// ---------- small controls ----------

function Segmented({ value, options, onChange, disabled }) {
  return (
    <div
      role="radiogroup"
      className="grid rounded-md border bg-inset p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={cn(
            "rounded-[5px] px-1 py-1 text-[12px] font-semibold transition-colors disabled:opacity-50",
            value === v
              ? "bg-primary text-primary-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2 text-[12px]",
        disabled && "cursor-default opacity-50"
      )}
    >
      <input
        type="checkbox"
        className="mt-0.5 size-3.5 accent-primary"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        {hint && (
          <span className="block text-[11px] leading-snug text-muted-foreground">{hint}</span>
        )}
      </span>
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = (v) => v,
  onReset,
  presetHint,
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-[11.5px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="flex items-center gap-1.5">
          {presetHint && <span className="text-[10.5px] text-muted-foreground">{presetHint}</span>}
          <span className="font-mono text-[12px] font-semibold tabular-nums">{format(value)}</span>
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-border accent-primary"
      />
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className={sectionLabel}>{label}</Label>
      {children}
      {hint && <p className="m-0 text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SimpleSelect({ value, onChange, options, disabled }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="h-8 w-full text-[12.5px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ---------- tracker card ----------

function TrackerCard({ tracker, supported, selected, onToggle, active }) {
  const videoRef = useRef(null);
  const Icon = PLACEHOLDER_ICON[tracker.id] || TRACKER_ICON[tracker.id] || Sparkles;

  // Samples only loop while the page is on screen.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active) v.play().catch(() => {});
    else v.pause();
  }, [active]);

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={!supported}
      onClick={onToggle}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg border bg-inset text-left transition-colors",
        supported ? "cursor-pointer hover:border-foreground/30" : "cursor-default",
        selected && "border-primary/80 ring-1 ring-primary/50"
      )}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-stage">
        {supported && tracker.sample ? (
          <video
            ref={videoRef}
            src={tracker.sample}
            muted
            loop
            playsInline
            autoPlay={active}
            preload="auto"
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center bg-[radial-gradient(circle,rgba(255,255,255,0.07)_1px,transparent_1px)] [background-size:10px_10px]">
            <Icon className="size-8 text-neutral-500" strokeWidth={1.4} />
          </div>
        )}
        {selected && (
          <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
            <Check className="size-3.5" strokeWidth={3} />
          </span>
        )}
        {!supported && (
          <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-black/65 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-neutral-300">
            Coming soon
          </span>
        )}
      </div>
      <div className="flex flex-col gap-0.5 p-2">
        <span className={cn("text-[12.5px] font-semibold", !supported && "text-muted-foreground")}>
          {tracker.label}
        </span>
        <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {tracker.blurb}
        </span>
      </div>
    </button>
  );
}

// ---------- style editor ----------

function StyleEditor({ presets, value, onChange }) {
  const preset = presets.find((p) => p.id === value.preset) || presets[0];
  const set = (patch) => onChange({ ...value, ...patch });
  const hexOn = value.pattern ? value.pattern === "hex" : preset?.pattern === "hex";
  const glow = value.glow ?? preset?.glow ?? 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-4 gap-1.5">
        {presets.map((p) => (
          <Tooltip key={p.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => set({ preset: p.id, color: null, glow: null, pattern: null })}
                aria-pressed={value.preset === p.id}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-md border p-1.5 transition-colors",
                  value.preset === p.id
                    ? "border-primary bg-primary/10"
                    : "hover:border-foreground/25"
                )}
              >
                <span
                  className="relative flex h-6 w-full items-center justify-center overflow-hidden rounded-[4px] border border-black/40"
                  style={{ background: "#0b0d12" }}
                >
                  <span
                    className="h-1 w-4/5 rounded-full"
                    style={{
                      background: swatchBackground(p),
                      boxShadow: `0 0 ${6 + 6 * p.glow}px ${rgbHex(p.core)}`,
                    }}
                  />
                  {p.pattern === "hex" && (
                    <Hexagon className="absolute size-3.5 text-white/80" strokeWidth={2} />
                  )}
                </span>
                <span className="w-full truncate text-center text-[10px] font-medium text-muted-foreground">
                  {p.id}
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent>{p.desc || p.id}</TooltipContent>
          </Tooltip>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-[12px]">
          <input
            type="color"
            value={value.color || rgbHex(preset?.core)}
            onChange={(e) => set({ color: e.target.value })}
            className="h-7 w-9 cursor-pointer rounded border bg-transparent p-0.5"
            aria-label="Accent colour"
          />
          <span className="font-medium">Accent colour</span>
        </label>
        <span className="font-mono text-[11px] text-muted-foreground">
          {value.color ? value.color.toUpperCase() : "preset"}
        </span>
        {value.color && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-6 px-2 text-[11px]"
            onClick={() => set({ color: null })}
          >
            <RotateCcw className="size-3" />
            Preset
          </Button>
        )}
      </div>

      <Slider
        label="Glow"
        value={glow}
        min={0}
        max={2}
        step={0.05}
        format={(v) => (v === 0 ? "off" : v.toFixed(2))}
        presetHint={value.glow === null ? "preset" : null}
        onChange={(v) => set({ glow: v })}
        onReset={() => set({ glow: null })}
      />
      <Slider
        label="Line thickness"
        value={value.thickness ?? 1}
        min={0.5}
        max={2.5}
        step={0.05}
        format={(v) => `${v.toFixed(2)}×`}
        onChange={(v) => set({ thickness: v })}
        onReset={() => set({ thickness: 1 })}
      />

      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Toggle
          checked={value.pulse !== false}
          onChange={(v) => set({ pulse: v })}
          label="Light pulse"
        />
        <Toggle
          checked={value.markers !== false}
          onChange={(v) => set({ markers: v })}
          label="Corner markers"
        />
        <Toggle
          checked={value.drawon !== false}
          onChange={(v) => set({ drawon: v })}
          label="Draw-on intro"
        />
        <Toggle
          checked={hexOn}
          onChange={(v) => set({ pattern: v ? "hex" : "none" })}
          label="Hex pattern"
        />
      </div>
    </div>
  );
}

// ---------- page ----------

export default function TrackingPage({
  onStatus = () => {},
  registerMenu = () => {},
  active = false,
}) {
  const [engine, setEngine] = useState(null);
  const [presets, setPresets] = useState([]);
  const [settings, setSettings] = useState(DEFAULTS);
  const [file, setFile] = useState(null);
  const [existing, setExisting] = useState(null);
  const [penPick, setPenPick] = useState(null); // {x, y, t} for the open clip
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState("lips");
  const [stage, setStage] = useState("video"); // video | still | preview
  const [setupJob, setSetupJob] = useState(null);
  const [runs, setRuns] = useState([]); // queue snapshots from the main process
  const [plan, setPlan] = useState(null);
  const [stillJob, setStillJob] = useState(null);
  const [showLog, setShowLog] = useState(null); // job id whose log is open
  const [dragOver, setDragOver] = useState(false);

  const videoRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const prefsTimer = useRef(null);
  const jobIds = useRef({ setup: null, still: null });
  const fileRef = useRef(null);
  const runStatus = useRef({}); // job id -> last status seen, to announce each finish once
  fileRef.current = file;

  const supported = useMemo(() => new Set(engine?.modes || []), [engine]);
  const selected = settings.selected.filter((id) => supported.has(id) || !engine);
  const runnable = selected.filter((id) => supported.has(id));
  // Runs never block the page: more clips can be queued while they work.
  const busy = Boolean(stillJob?.status === "running" || setupJob?.status === "running");

  // ---------- engine + prefs ----------

  const refreshEngine = useCallback(async () => {
    const s = await window.api.trackingStatus().catch(() => null);
    if (s && !s.error) setEngine(s);
    return s;
  }, []);

  useEffect(() => {
    refreshEngine();
    window.api
      .trackingRuns()
      .then((list) => Array.isArray(list) && setRuns(list))
      .catch(() => {});
    window.api
      .trackingStyles()
      .then((r) => r?.styles && setPresets(r.styles))
      .catch(() => {});
    window.api
      .trackingGetPrefs()
      .then((prefs) => {
        const picked = {};
        for (const key of PREF_KEYS) if (prefs?.[key] !== undefined) picked[key] = prefs[key];
        setSettings((cur) => ({
          ...cur,
          ...picked,
          trackerOpts: { ...DEFAULT_TRACKER_OPTS, ...(picked.trackerOpts || {}) },
          styles: { shared: DEFAULT_STYLE, ...(picked.styles || {}) },
        }));
      })
      .catch(() => {});
  }, [refreshEngine]);

  const update = useCallback((patch) => {
    setSettings((cur) => ({ ...cur, ...(typeof patch === "function" ? patch(cur) : patch) }));
    clearTimeout(prefsTimer.current);
    prefsTimer.current = setTimeout(() => {
      const s = settingsRef.current;
      window.api
        .trackingSetPrefs(Object.fromEntries(PREF_KEYS.map((k) => [k, s[k]])))
        .catch(() => {});
    }, 400);
  }, []);

  // ---------- job updates ----------

  useEffect(() => {
    return window.api.onTrackingUpdate((u) => {
      if (u.kind === "run") {
        const job = u.job;
        setRuns((cur) => {
          const i = cur.findIndex((j) => j.id === job.id);
          if (i < 0) return [...cur, job];
          const next = cur.slice();
          next[i] = job;
          return next;
        });
        const was = runStatus.current[job.id];
        runStatus.current[job.id] = job.status;
        if (was !== job.status && (job.status === "done" || job.status === "error")) {
          if (job.status === "done")
            onStatus(`${job.name}: overlays saved to ${shortPath(job.root, 2)}`);
          else onStatus(`${job.name}: ${job.error}`, "error");
          const open = fileRef.current;
          if (open && open.path === job.clip) {
            window.api
              .trackingListOutputs(open.path, job.root)
              .then((prev) => prev && !prev.error && setExisting(prev))
              .catch(() => {});
            if (job.outputs?.some((o) => o.kind === "preview")) setStage("preview");
          }
        }
        return;
      }
      if (u.jobId !== jobIds.current[u.kind]) return;
      const setter = { setup: setSetupJob, still: setStillJob }[u.kind];
      setter((cur) => {
        const next = { ...(cur || {}), ...u };
        if (u.log || u.line) next.log = [...((cur && cur.log) || []), u.log || u.line].slice(-200);
        return next;
      });
      if (u.status === "done" || u.status === "error" || u.status === "cancelled")
        jobIds.current[u.kind] = null;
      if (u.kind === "setup" && u.status === "done") {
        refreshEngine();
        onStatus("Tracking engine is ready");
      }
      if (u.kind === "still" && u.status === "done") setStage("still");
      if (u.status === "error") onStatus(u.error, "error");
    });
  }, [onStatus, refreshEngine]);

  // ---------- opening a clip ----------

  const applyFile = useCallback(
    async (info) => {
      if (!info || info.cancelled) return;
      if (info.error) {
        onStatus(info.error, "error");
        return;
      }
      setFile(info);
      setPenPick(null);
      setPicking(false);
      setStage("video");
      setStillJob(null);
      onStatus(`Opened ${info.name}`);
      const prev = await window.api.trackingListOutputs(info.path).catch(() => null);
      setExisting(prev && !prev.error && prev.outputs?.length ? prev : null);
    },
    [onStatus]
  );

  const browse = useCallback(async () => applyFile(await window.api.browseVideo()), [applyFile]);

  useEffect(() => {
    registerMenu({ "tracking-open": browse });
  }, [registerMenu, browse]);

  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files[0];
    const filepath = dropped && window.api.pathForFile(dropped);
    if (filepath) applyFile(await window.api.openVideoPath(filepath));
  };

  // ---------- styles ----------

  const sharedStyle = settings.styles.shared || DEFAULT_STYLE;
  // A per-tracker style only counts in "Per tracker" mode, even if one was
  // saved during an earlier session.
  const perMode = settings.styleMode === "per" && runnable.length > 1;
  const styleFor = (id) => (perMode ? settings.styles[id] || sharedStyle : sharedStyle);
  const editTarget = perMode ? (runnable.includes(editing) ? editing : runnable[0]) : "shared";
  const editStyle =
    editTarget === "shared" ? settings.styles.shared || DEFAULT_STYLE : styleFor(editTarget);
  const setEditStyle = (next) =>
    update((cur) => ({ styles: { ...cur.styles, [editTarget]: next } }));

  const stylesPayload = () => {
    if (!perMode) return { shared: sharedStyle };
    return Object.fromEntries([
      ["shared", settings.styles.shared || DEFAULT_STYLE],
      ...runnable.map((id) => [id, styleFor(id)]),
    ]);
  };

  const optsPayload = () => ({
    ...settings.trackerOpts,
    pen: { ...settings.trackerOpts.pen, pick: penPick },
  });

  const setOpt = (tracker, patch) =>
    update((cur) => ({
      trackerOpts: { ...cur.trackerOpts, [tracker]: { ...cur.trackerOpts[tracker], ...patch } },
    }));

  const toggleTracker = (id) =>
    update((cur) => {
      const has = cur.selected.includes(id);
      const next = has ? cur.selected.filter((x) => x !== id) : [...cur.selected, id];
      return { selected: next };
    });

  // ---------- actions ----------

  const startSetup = async (captions) => {
    setSetupJob({
      status: "running",
      label: "Starting…",
      log: [],
      step: 0,
      steps: captions ? 5 : 4,
    });
    const { job_id } = await window.api.trackingSetup({ captions });
    jobIds.current.setup = job_id;
  };

  const previewStyle = async () => {
    if (!file || !runnable.length) return;
    const tracker = editTarget === "shared" ? runnable[0] : editTarget;
    const v = videoRef.current;
    const frame = v && file.fps ? Math.round(v.currentTime * file.fps) : null;
    v?.pause();
    setStillJob({ status: "running", stage: "tracking", fraction: 0, tracker, log: [] });
    const { job_id } = await window.api.trackingStill({
      path: file.path,
      tracker,
      style: styleFor(tracker),
      opts: optsPayload()[tracker],
      frame,
      unmirror: settings.unmirror,
    });
    jobIds.current.still = job_id;
  };

  const generate = async () => {
    if (!file || !runnable.length) return;
    videoRef.current?.pause();
    setStage("video");
    const res = await window.api.trackingRun({
      path: file.path,
      trackers: runnable,
      styles: stylesPayload(),
      opts: optsPayload(),
      captions: settings.captions,
      unmirror: settings.unmirror,
      webm: settings.webm,
      preview: settings.preview,
      combined: settings.combined,
    });
    if (!res || res.cancelled) return;
    if (res.error) {
      onStatus(res.error, "error");
      return;
    }
    onStatus(`Queued ${file.name}`);
  };

  const cancel = (kind) => {
    const id = jobIds.current[kind];
    if (id) window.api.trackingCancel(id);
  };

  const onStageClick = (e) => {
    if (!picking || !videoRef.current) return;
    const v = videoRef.current;
    const r = v.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    v.pause();
    setPenPick({ x, y, t: v.currentTime });
    setPicking(false);
    onStatus(`Pen colour picked at ${formatTime(v.currentTime, true)}`);
  };

  // Disk estimate / HDR / rotation info for the open clip, refreshed when the
  // choices that change the output size change.
  const planKey = JSON.stringify([
    file?.path,
    runnable,
    settings.webm,
    settings.preview,
    settings.combined,
    settings.captions.mode,
    settings.trackerOpts,
  ]);
  useEffect(() => {
    if (!file || !runnable.length) {
      setPlan(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      window.api
        .trackingPlan({
          path: file.path,
          trackers: runnable,
          opts: settingsRef.current.trackerOpts,
          captions: settingsRef.current.captions,
          webm: settingsRef.current.webm,
          preview: settingsRef.current.preview,
          combined: settingsRef.current.combined,
        })
        .then((p) => setPlan(p && !p.error ? p : null))
        .catch(() => setPlan(null));
    }, 300);
    return () => clearTimeout(timer);
    // planKey captures every input that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey]);

  // ---------- derived ----------

  const needsPick = runnable.includes("pen") && !penPick;
  const captionsOn = settings.captions.mode === "auto";
  const captionsBlocked = captionsOn && engine?.ready && !engine?.captions;
  const fileQueued = Boolean(
    file &&
    runs.some((j) => j.clip === file.path && !["done", "error", "cancelled"].includes(j.status))
  );
  const noProres = Boolean(engine?.encoders && !engine.encoders.prores);
  const noVp9 = Boolean(engine?.encoders && !engine.encoders.vp9);
  const noX264 = Boolean(engine?.encoders && !engine.encoders.x264);
  const canRun = Boolean(
    file &&
    runnable.length &&
    engine?.ready &&
    !busy &&
    !captionsBlocked &&
    !fileQueued &&
    !noProres
  );
  const lastDone = file
    ? [...runs].reverse().find((j) => j.clip === file.path && j.status === "done")
    : null;
  // The last run's list carries the ffprobe check (size, frames, ✓); the
  // folder scan is the fallback for overlays made in an earlier session.
  const outputs =
    lastDone && (!existing || existing.outDir === lastDone.root)
      ? lastDone.outputs.filter((o) => o.kind !== "image")
      : existing?.outputs || [];
  const outDir = existing?.outDir || lastDone?.root || file?.overlayFolder;
  const previewFile = outputs.find((o) => o.kind === "preview");
  const trackedLayers =
    runnable.length + (runnable.includes("hand") && settings.trackerOpts.hand.skeleton ? 1 : 0);

  // ---------- render ----------

  return (
    <div
      className="relative grid h-full grid-cols-1 gap-3.5 overflow-auto p-3.5 xl:grid-cols-[minmax(0,1fr)_360px] xl:overflow-hidden"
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
          Drop a video to track it
        </div>
      )}

      {/* ---------- Left: clip + trackers ---------- */}
      <div className="flex min-h-0 min-w-0 flex-col gap-3.5 xl:overflow-y-auto">
        <Card
          className="flex min-h-[340px] flex-1 flex-col gap-0 overflow-hidden py-0"
          data-tour="trk-clip"
        >
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Clip</CardTitle>
            {file && (
              <span
                className="min-w-0 truncate text-[11.5px] text-muted-foreground"
                title={file.path}
              >
                {file.name}
              </span>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              {file && runnable.includes("pen") && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant={picking ? "default" : penPick ? "ghost" : "outline"}
                      size="sm"
                      className="h-7"
                      onClick={() => {
                        setStage("video");
                        setPicking((p) => !p);
                      }}
                    >
                      <Pipette />
                      {penPick ? "Re-pick pen" : "Pick pen colour"}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-72">
                    Pause on a frame where the pen cap is clearly visible, then click on it. Its
                    colour is what gets tracked.
                  </TooltipContent>
                </Tooltip>
              )}
              {stage !== "video" && (
                <Button variant="ghost" size="sm" className="h-7" onClick={() => setStage("video")}>
                  <Film />
                  Clip
                </Button>
              )}
              {previewFile && stage !== "preview" && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => setStage("preview")}
                >
                  <Play />
                  Preview
                </Button>
              )}
              <Button variant="ghost" size="sm" className="h-7" onClick={browse}>
                <FolderOpen />
                Open…
              </Button>
            </div>
          </CardHeader>

          <div
            className={cn(
              "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stage",
              picking && "cursor-crosshair"
            )}
            onClick={onStageClick}
          >
            {file ? (
              <>
                <div
                  className={cn("relative max-h-full max-w-full", stage !== "video" && "hidden")}
                >
                  <video
                    ref={videoRef}
                    src={file.url}
                    controls={!picking}
                    playsInline
                    preload="auto"
                    className="block h-auto max-h-[calc(100vh-260px)] w-auto max-w-full"
                  />
                  {penPick && (
                    <span
                      className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_2px_rgba(0,0,0,0.6)]"
                      style={{ left: `${penPick.x * 100}%`, top: `${penPick.y * 100}%` }}
                    />
                  )}
                </div>
                {stage === "still" && stillJob?.dataUri && (
                  <img
                    src={stillJob.dataUri}
                    alt="Style preview"
                    className="block max-h-full max-w-full object-contain"
                  />
                )}
                {stage === "preview" && previewFile && (
                  <video
                    key={`${previewFile.url}-${previewFile.size}`}
                    src={`${previewFile.url}?v=${previewFile.size}`}
                    controls
                    autoPlay
                    loop
                    playsInline
                    className="block max-h-full max-w-full"
                  />
                )}
                {picking && (
                  <span className="pointer-events-none absolute left-2 top-2 rounded-[3px] bg-crop px-1.5 py-0.5 font-mono text-[10px] font-bold text-black">
                    CLICK THE PEN CAP
                  </span>
                )}
                {stage === "still" && (
                  <span className="pointer-events-none absolute left-2 top-2 rounded-[3px] bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    STYLE PREVIEW
                    {Number.isFinite(stillJob?.frame) ? ` · FRAME ${stillJob.frame}` : ""}
                  </span>
                )}
                {stage === "preview" && (
                  <span className="pointer-events-none absolute left-2 top-2 rounded-[3px] bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    PREVIEW.MP4
                  </span>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={browse}
                className="flex size-full flex-col items-center justify-center gap-2 text-center"
              >
                <ScanFace className="size-8 text-neutral-500" />
                <div className="text-sm font-semibold text-neutral-400">Drop a video here</div>
                <div className="text-xs text-neutral-500">
                  or click to choose · MOV, MP4, MKV, WebM…
                </div>
              </button>
            )}
          </div>

          <div className="flex min-h-9 flex-none flex-wrap items-center gap-x-4 gap-y-1 border-t px-3.5 py-2 font-mono text-[11.5px] tabular-nums text-muted-foreground">
            {file ? (
              <>
                <span>
                  {file.width}×{file.height}
                </span>
                {file.fps && <span>{Math.round(file.fps * 100) / 100} fps</span>}
                {file.frame_count && <span>{file.frame_count} frames</span>}
                {file.duration && <span>{formatTime(file.duration)}</span>}
                {file.hdr && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="rounded-[3px] bg-crop px-1 font-sans text-[10px] font-bold text-black">
                        HDR · {plan?.source?.transfer === "smpte2084" ? "PQ" : "HLG"}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-72">
                      The overlays are Rec.709 (SDR) graphics. Set this clip to Rec.709 in your
                      editor (Resolve: Color Space Transform or the clip's input colour space;
                      Premiere: override the media colour space) so the overlay colours match.
                    </TooltipContent>
                  </Tooltip>
                )}
                {file.rotated && <span title="Rotation metadata is applied">rotated</span>}
                {plan && plan.estimate > 0 && (
                  <span
                    className={cn(
                      "font-sans",
                      plan.free !== null && plan.estimate > plan.free * 0.5 && "text-destructive"
                    )}
                    title="Upper bound: ProRes 4444 with alpha is about 15 MB/s per layer at 4K"
                  >
                    up to {formatBytes(plan.estimate)}
                    {plan.free !== null ? ` · ${formatBytes(plan.free)} free` : ""}
                  </span>
                )}
                <span className="ml-auto truncate font-sans" title={outDir}>
                  {plan && !plan.writable
                    ? "Folder is read-only — you'll be asked where to save"
                    : `Saves to ${shortPath(outDir, 2)}`}
                </span>
              </>
            ) : (
              <span className="font-sans">
                Overlays are saved next to the clip, in a “-overlays” folder.
              </span>
            )}
          </div>
        </Card>

        <Card className="flex-none gap-0 py-0" data-tour="trk-trackers">
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>What to track</CardTitle>
            <span className="text-[11.5px] text-muted-foreground">
              Pick one or more — each becomes its own layer
            </span>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2.5 p-3 2xl:grid-cols-5">
            {TRACKERS.map((t) => (
              <TrackerCard
                key={t.id}
                tracker={t}
                supported={!engine || supported.has(t.id)}
                selected={settings.selected.includes(t.id) && (!engine || supported.has(t.id))}
                onToggle={() => toggleTracker(t.id)}
                active={active}
              />
            ))}
          </CardContent>
        </Card>
      </div>

      {/* ---------- Right: engine, style, options, run ---------- */}
      <div className="flex min-h-0 flex-col gap-3.5 xl:overflow-y-auto">
        <EngineCard
          engine={engine}
          job={setupJob}
          onSetup={startSetup}
          onCancel={() => cancel("setup")}
        />

        <Card className="gap-0 py-0" data-tour="trk-style">
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Style</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-3.5">
            {runnable.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <Segmented
                  value={settings.styleMode}
                  options={[
                    ["shared", "Same for all"],
                    ["per", "Per tracker"],
                  ]}
                  onChange={(v) => update({ styleMode: v })}
                />
                {settings.styleMode === "per" && (
                  <div className="flex gap-1">
                    {runnable.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEditing(id)}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[11.5px] font-semibold",
                          editTarget === id
                            ? "border-primary bg-primary/10"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {TRACKER_BY_ID[id].label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {presets.length ? (
              <StyleEditor presets={presets} value={editStyle} onChange={setEditStyle} />
            ) : (
              <p className="m-0 text-[11.5px] text-muted-foreground">Loading styles…</p>
            )}
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={previewStyle}
                disabled={!file || !runnable.length || !engine?.ready || busy || needsPick}
              >
                <Eye />
                Preview style
              </Button>
              {stillJob?.status === "running" && (
                <>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                    {stillJob.stage === "tracking"
                      ? `Tracking ${Math.round((stillJob.fraction || 0) * 100)}% (cached for the render)`
                      : "Drawing…"}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    onClick={() => cancel("still")}
                    aria-label="Cancel preview"
                  >
                    <X className="size-3.5" />
                  </Button>
                </>
              )}
              {stillJob?.status === "error" && (
                <span
                  className="min-w-0 flex-1 truncate text-[11px] text-destructive"
                  title={stillJob.error}
                >
                  {stillJob.error}
                </span>
              )}
            </div>
            {needsPick && file && (
              <p className="m-0 text-[11px] text-muted-foreground">
                Pick the pen colour on the clip first.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 py-0" data-tour="trk-options">
          <CardHeader className={panelHead}>
            <CardTitle className={panelTitle}>Options</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3.5 p-3.5">
            {runnable.includes("lips") && (
              <Field label="Lips">
                <Toggle
                  checked={settings.trackerOpts.lips.inner !== false}
                  onChange={(v) => setOpt("lips", { inner: v })}
                  label="Inner lip line"
                  hint="Off draws the outer contour only."
                />
              </Field>
            )}
            {runnable.includes("hand") && (
              <Field label="Hand">
                <SimpleSelect
                  value={settings.trackerOpts.hand.landmark}
                  onChange={(v) => setOpt("hand", { landmark: v })}
                  options={LANDMARKS}
                />
                <Segmented
                  value={settings.trackerOpts.hand.hand}
                  options={[
                    ["any", "Either hand"],
                    ["left", "Left"],
                    ["right", "Right"],
                  ]}
                  onChange={(v) => setOpt("hand", { hand: v })}
                />
                <Slider
                  label="Trail length"
                  value={settings.trackerOpts.hand.trailSec}
                  min={0}
                  max={5}
                  step={0.1}
                  format={(v) => (v === 0 ? "whole path" : `${v.toFixed(1)} s`)}
                  onChange={(v) => setOpt("hand", { trailSec: v })}
                  onReset={() => setOpt("hand", { trailSec: 1.5 })}
                />
                <Toggle
                  checked={settings.trackerOpts.hand.skeleton}
                  onChange={(v) => setOpt("hand", { skeleton: v })}
                  label="Hand skeleton layer"
                />
                <Toggle
                  checked={settings.trackerOpts.hand.panel}
                  onChange={(v) => setOpt("hand", { panel: v })}
                  label="Trajectory card layer"
                />
              </Field>
            )}
            {runnable.includes("pen") && (
              <Field
                label="Pen"
                hint={
                  penPick
                    ? `Colour picked at ${formatTime(penPick.t, true)}.`
                    : "Use “Pick pen colour” on the clip. Without it the tip is estimated from the hand, which is rougher."
                }
              >
                <Slider
                  label="Trail length"
                  value={settings.trackerOpts.pen.trailSec}
                  min={0}
                  max={5}
                  step={0.1}
                  format={(v) => (v === 0 ? "ink (keeps all)" : `${v.toFixed(1)} s`)}
                  onChange={(v) => setOpt("pen", { trailSec: v })}
                  onReset={() => setOpt("pen", { trailSec: 0 })}
                />
                <Toggle
                  checked={settings.trackerOpts.pen.panel}
                  onChange={(v) => setOpt("pen", { panel: v })}
                  label="Handwriting card layer"
                  hint="Redraws the whole path, re-oriented, so the writing reads."
                />
              </Field>
            )}

            <Field
              label="Un-mirror"
              hint="Front-camera footage is mirrored. This flips the handwriting / trajectory card (and fixes left/right hand)."
            >
              <SimpleSelect
                value={settings.unmirror}
                onChange={(v) => update({ unmirror: v })}
                options={UNMIRROR}
              />
            </Field>

            <Field
              label="Captions"
              hint={
                captionsOn
                  ? "Transcribes the speech and renders it as a “read from the lips” caption layer, translated to English. Downloads a Whisper model on first use."
                  : null
              }
            >
              <Segmented
                value={settings.captions.mode}
                options={[
                  ["off", "Off"],
                  ["auto", "Auto-transcribe"],
                ]}
                onChange={(v) => update((cur) => ({ captions: { ...cur.captions, mode: v } }))}
              />
              {captionsOn && (
                <>
                  <SimpleSelect
                    value={settings.captions.lang}
                    onChange={(v) => update((cur) => ({ captions: { ...cur.captions, lang: v } }))}
                    options={CAPTION_LANGS}
                  />
                  <SimpleSelect
                    value={settings.captions.model}
                    onChange={(v) => update((cur) => ({ captions: { ...cur.captions, model: v } }))}
                    options={CAPTION_MODELS}
                  />
                  <Toggle
                    checked={settings.captions.retranscribe}
                    onChange={(v) =>
                      update((cur) => ({ captions: { ...cur.captions, retranscribe: v } }))
                    }
                    label="Re-transcribe"
                    hint="Off keeps an existing captions.json — edit it to fix words, then generate again."
                  />
                  {captionsBlocked && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => startSetup(true)}
                      disabled={busy}
                    >
                      <Wrench />
                      Add captions support (~250 MB)
                    </Button>
                  )}
                </>
              )}
            </Field>

            <Field label="Output">
              <Toggle
                checked
                disabled
                onChange={() => {}}
                label="ProRes 4444 .mov with alpha"
                hint="Always — same size, fps and frame count as the clip."
              />
              <Toggle
                checked={settings.webm && !noVp9}
                onChange={(v) => update({ webm: v })}
                label="WebM (VP9 alpha) copies"
                disabled={noVp9}
                hint={
                  noVp9 ? "Your ffmpeg has no libvpx-vp9 encoder (brew reinstall ffmpeg)." : null
                }
              />
              <Toggle
                checked={settings.preview && !noX264}
                onChange={(v) => update({ preview: v })}
                label="Preview MP4 (overlays on the clip)"
                disabled={noX264}
                hint={noX264 ? "Your ffmpeg has no libx264 encoder (brew reinstall ffmpeg)." : null}
              />
              <Toggle
                checked={settings.combined}
                onChange={(v) => update({ combined: v })}
                label="Combined overlay"
                hint="One extra file with every tracked layer stacked."
                disabled={trackedLayers < 2}
              />
            </Field>
          </CardContent>
        </Card>

        <QueueCard
          runs={runs}
          canRun={canRun}
          reason={
            !engine?.ready
              ? "Set up the tracking engine first."
              : noProres
                ? "Your ffmpeg can't write ProRes 4444. Run: brew reinstall ffmpeg"
                : !file
                  ? "Open a clip to start."
                  : !runnable.length
                    ? "Pick something to track."
                    : fileQueued
                      ? "This clip is already in the queue. Open another clip to queue it too."
                      : needsPick
                        ? "Tip: pick the pen colour for the best pen tracking."
                        : null
          }
          queueing={runs.some((j) => !["done", "error", "cancelled"].includes(j.status))}
          concurrency={engine?.concurrency}
          cores={engine?.cores}
          onConcurrency={async (n) => {
            await window.api.trackingConcurrency(n);
            refreshEngine();
          }}
          outputs={outputs}
          outDir={outDir}
          showLog={showLog}
          setShowLog={setShowLog}
          onRun={generate}
          onCancel={(id) => window.api.trackingCancel(id)}
          onCancelAll={() => window.api.trackingCancelAll()}
          onClear={async () => {
            await window.api.trackingClearFinished();
            setRuns((cur) => cur.filter((j) => !["done", "error", "cancelled"].includes(j.status)));
          }}
        />
      </div>
    </div>
  );
}

// ---------- engine card ----------

function EngineCard({ engine, job, onSetup, onCancel }) {
  const running = job?.status === "running";
  if (engine?.ready && !running && job?.status !== "error") {
    return (
      <div
        className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-[11.5px]"
        data-tour="trk-engine"
      >
        <span className="size-[7px] shrink-0 rounded-full bg-ok" />
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={engine.home}>
          Engine ready · MediaPipe {engine.installed?.mediapipe} · Python{" "}
          {engine.installed?.pythonVersion}
          {engine.captions ? " · captions" : ""}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              onClick={() => onSetup(Boolean(engine.captions))}
              aria-label="Reinstall engine"
            >
              <Wrench className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Repair / reinstall the tracking engine</TooltipContent>
        </Tooltip>
      </div>
    );
  }
  const noPython = engine && !engine.python;
  return (
    <Card className="gap-0 border-primary/40 py-0" data-tour="trk-engine">
      <CardHeader className={panelHead}>
        <CardTitle className={panelTitle}>Tracking engine</CardTitle>
        {running && <Loader2 className="ml-auto size-3.5 animate-spin text-muted-foreground" />}
      </CardHeader>
      <CardContent className="flex flex-col gap-2.5 p-3.5 text-[12px]">
        {!running && (
          <p className="m-0 leading-snug text-muted-foreground">
            Tracking runs on your Mac with Google's MediaPipe — free, offline, no API keys. It needs
            a one-time setup that installs MediaPipe and OpenCV into the app's own Python
            environment (about 150 MB).
          </p>
        )}
        {noPython && !running && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 p-2.5 text-[11.5px] leading-snug">
            <div className="font-semibold">Python 3.9–3.12 not found</div>
            MediaPipe has no build for newer Python versions
            {engine.pythonRejected?.length
              ? ` (found ${engine.pythonRejected.map((r) => r.version).join(", ")})`
              : ""}
            . Install one in Terminal with{" "}
            <code className="rounded bg-inset px-1 font-mono">brew install python@3.12</code> or
            from python.org, then press Set up.
          </div>
        )}
        {engine && !engine.ffmpeg && (
          <div className="text-[11.5px] text-destructive">
            ffmpeg not found — install it with brew install ffmpeg.
          </div>
        )}
        {running && (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{job.label}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {job.step}/{job.steps}
              </span>
            </div>
            <Progress value={((Math.max(0, job.step - 1) + 0.5) / job.steps) * 100} />
            <div className="h-14 overflow-hidden rounded-md bg-inset p-1.5 font-mono text-[10px] leading-tight text-muted-foreground">
              {(job.log || []).slice(-4).map((l, i) => (
                <div key={i} className="truncate">
                  {l}
                </div>
              ))}
            </div>
          </>
        )}
        {job?.status === "error" && (
          <div className="text-[11.5px] leading-snug text-destructive">{job.error}</div>
        )}
        <div className="flex gap-2">
          {running ? (
            <Button variant="outline" size="sm" onClick={onCancel}>
              <Square />
              Cancel
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => onSetup(false)}
              disabled={!engine || noPython || !engine.engine?.found}
            >
              <Wrench />
              {engine?.venv ? "Repair tracking engine" : "Set up tracking engine"}
            </Button>
          )}
        </div>
        {engine && !engine.engine?.found && (
          <div className="text-[11px] text-destructive">
            The engine files are missing from this build ({engine.engine?.dir}).
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- queue card ----------

const TERMINAL = ["done", "error", "cancelled"];

function etaText(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return null;
  if (sec < 1) return "almost done";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")} left`;
}

function StageBar({ label, st, active, done, detail }) {
  const pct = done ? 100 : st && st.total ? Math.min(100, (st.done / st.total) * 100) : 0;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-baseline justify-between gap-2 text-[10.5px]">
        <span className={cn("font-semibold", active ? "text-foreground" : "text-muted-foreground")}>
          {label}
        </span>
        <span className="truncate font-mono tabular-nums text-muted-foreground">{detail}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-primary/15">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            done ? "bg-ok" : "bg-primary"
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function UnitProgress({ unit }) {
  const order = ["track", "render", "encode"];
  const cur =
    unit.status === "done"
      ? 3
      : Math.max(0, order.indexOf(unit.stage === "transcribe" ? "track" : unit.stage));
  const t = unit.stages.track || {};
  const r = unit.stages.render || {};
  const e = unit.stages.encode || {};
  const trackDetail =
    unit.stage === "transcribe"
      ? "transcribing speech…"
      : t.frames
        ? [
            `frame ${Math.min(t.frames, t.done - (t.pass - 1) * t.frames)}/${t.frames}`,
            t.passes > 1 ? `pass ${t.pass}/${t.passes}` : null,
            t.fps ? `${t.fps} fps` : null,
            cur === 0 ? etaText(t.eta) : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : t.total
          ? "cached"
          : "";
  const renderDetail = r.frames
    ? [
        r.count > 1 ? `${(r.renderer || "").replace(/_/g, " ")} ${r.index + 1}/${r.count}` : null,
        `frame ${r.frame}/${r.frames}`,
        r.fps ? `${r.fps} fps` : null,
        cur === 1 ? etaText(r.eta) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const encodeDetail = e.total ? `${e.done}/${e.total} files verified` : "";
  return (
    <div className="flex flex-col gap-1 rounded-md border bg-inset p-2">
      <div className="flex items-center gap-1.5 text-[11.5px]">
        {unit.status === "done" ? (
          <Check className="size-3.5 text-ok" />
        ) : unit.status === "running" ? (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        ) : unit.status === "error" ? (
          <TriangleAlert className="size-3.5 text-destructive" />
        ) : (
          <span className="size-3 rounded-full border" />
        )}
        <span className="font-semibold">{TRACKER_BY_ID[unit.mode]?.label || unit.mode}</span>
        <span className="ml-auto text-[10.5px] text-muted-foreground">
          {unit.status === "queued"
            ? "waiting for a free slot"
            : unit.status === "cancelled"
              ? "cancelled"
              : ""}
        </span>
      </div>
      {unit.status === "error" ? (
        <div className="text-[11px] leading-snug text-destructive">{unit.error}</div>
      ) : unit.status !== "queued" && unit.status !== "cancelled" ? (
        <div className="grid grid-cols-1 gap-1">
          <StageBar
            label={unit.stage === "transcribe" ? "Transcribe" : "Track"}
            st={t}
            active={cur === 0}
            done={cur > 0}
            detail={trackDetail}
          />
          <StageBar label="Render" st={r} active={cur === 1} done={cur > 1} detail={renderDetail} />
          <StageBar label="Encode" st={e} active={cur === 2} done={cur > 2} detail={encodeDetail} />
        </div>
      ) : null}
    </div>
  );
}

function JobRow({ job, onCancel, showLog, onToggleLog }) {
  const active = !TERMINAL.includes(job.status);
  const pct = Math.round((job.overall || 0) * 100);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border p-2.5">
      <div className="flex items-center gap-2">
        {job.status === "done" ? (
          <Check className="size-3.5 shrink-0 text-ok" />
        ) : job.status === "error" ? (
          <TriangleAlert className="size-3.5 shrink-0 text-destructive" />
        ) : job.status === "cancelled" ? (
          <X className="size-3.5 shrink-0 text-muted-foreground" />
        ) : job.status === "queued" ? (
          <span className="size-3 shrink-0 rounded-full border" />
        ) : (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        )}
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold" title={job.clip}>
          {job.name}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {job.status === "queued"
            ? "queued"
            : job.status === "cancelled"
              ? "cancelled"
              : `${pct}%`}
        </span>
        {active ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => onCancel(job.id)}
            aria-label={`Cancel ${job.name}`}
          >
            <Square className="size-3" />
          </Button>
        ) : job.status === "done" ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={() => window.api.openFolder(job.root)}
            aria-label="Show in Finder"
          >
            <FolderOpen className="size-3.5" />
          </Button>
        ) : null}
      </div>
      {active && <Progress value={pct} className="h-1.5" />}
      {active && job.units.map((u) => <UnitProgress key={u.mode} unit={u} />)}
      {active && job.finish.status === "running" && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          {job.finish.label}
        </div>
      )}
      {!active && job.status !== "cancelled" && job.units.some((u) => u.status === "error") && (
        <div className="flex flex-col gap-0.5">
          {job.units
            .filter((u) => u.status === "error")
            .map((u) => (
              <div key={u.mode} className="text-[11px] leading-snug text-destructive">
                {TRACKER_BY_ID[u.mode]?.label || u.mode}: {u.error}
              </div>
            ))}
        </div>
      )}
      {job.warning && job.status === "done" && (
        <div className="text-[11px] leading-snug text-destructive">{job.warning}</div>
      )}
      {job.status === "done" && job.startedAt && job.endedAt && (
        <div className="text-[10.5px] text-muted-foreground">
          {job.outputs?.filter((o) => o.kind === "overlay").length || 0} layers ·{" "}
          {Math.round((job.endedAt - job.startedAt) / 1000)}s · {shortPath(job.root, 2)}
        </div>
      )}
      {job.log?.length > 0 && (
        <button
          type="button"
          className="self-start text-[10.5px] text-muted-foreground underline-offset-2 hover:underline"
          onClick={onToggleLog}
        >
          {showLog ? "Hide log" : "Log"}
        </button>
      )}
      {showLog && (
        <pre className="m-0 max-h-40 overflow-auto rounded-md bg-inset p-2 font-mono text-[10px] leading-tight text-muted-foreground">
          {job.log.join("\n")}
        </pre>
      )}
    </div>
  );
}

function QueueCard({
  runs,
  canRun,
  reason,
  queueing,
  concurrency,
  cores,
  onConcurrency,
  outputs,
  outDir,
  showLog,
  setShowLog,
  onRun,
  onCancel,
  onCancelAll,
  onClear,
}) {
  const active = runs.filter((j) => !TERMINAL.includes(j.status));
  const finished = runs.filter((j) => TERMINAL.includes(j.status));
  const maxSlots = Math.max(1, Math.min(6, Math.floor((cores || 4) / 2)));
  return (
    <Card className="gap-0 py-0" data-tour="trk-run">
      <CardHeader className={panelHead}>
        <CardTitle className={panelTitle}>Generate</CardTitle>
        {concurrency && (
          <Tooltip>
            <TooltipTrigger asChild>
              <label className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">
                Parallel
                <select
                  value={concurrency}
                  onChange={(e) => onConcurrency(Number(e.target.value))}
                  className="rounded border bg-inset px-1 py-0.5 font-mono text-[11px] text-foreground"
                >
                  {Array.from({ length: maxSlots }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              How many trackers run at once (each selected tracker of each queued clip is its own
              job). Each one is already multi-threaded, so more isn't always faster. Default for
              your {cores} cores: {Math.max(1, Math.min(3, Math.floor((cores || 4) / 4)))}.
            </TooltipContent>
          </Tooltip>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-3.5">
        <Button onClick={onRun} disabled={!canRun} className="w-full">
          <Sparkles />
          {queueing ? "Add to queue" : "Generate overlays"}
        </Button>
        {reason && <p className="m-0 text-[11px] text-muted-foreground">{reason}</p>}

        {runs.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className={sectionLabel}>Queue</span>
              <div className="flex gap-1">
                {active.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={onCancelAll}
                  >
                    <Square className="size-3" />
                    Cancel all
                  </Button>
                )}
                {finished.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={onClear}
                  >
                    Clear finished
                  </Button>
                )}
              </div>
            </div>
            {runs.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                onCancel={onCancel}
                showLog={showLog === job.id}
                onToggleLog={() => setShowLog((cur) => (cur === job.id ? null : job.id))}
              />
            ))}
          </div>
        )}

        {outputs.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className={sectionLabel}>This clip's overlays</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => window.api.openFolder(outDir)}
              >
                <FolderOpen className="size-3" />
                Show in Finder
              </Button>
            </div>
            {outputs.map((o) => (
              <button
                key={o.filepath}
                type="button"
                onClick={() => window.api.reveal(o.filepath)}
                title={`${o.filepath}\nClick to show in Finder`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border bg-inset px-2 py-1.5 text-left hover:border-foreground/25"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[11.5px] font-medium">
                    {o.rel || o.filename}
                  </span>
                  <span className="block truncate font-mono text-[10px] tabular-nums text-muted-foreground">
                    {o.kind === "overlay" && o.width
                      ? `${o.width}×${o.height} · ${o.frames} frames · `
                      : ""}
                    {formatBytes(o.size)}
                  </span>
                </span>
                {o.kind === "overlay" && o.ok !== undefined ? (
                  o.ok ? (
                    <Check className="size-3.5 text-ok" aria-label="Matches the clip" />
                  ) : (
                    <TriangleAlert
                      className="size-3.5 text-destructive"
                      aria-label="Doesn't match the clip"
                    />
                  )
                ) : (
                  <span className="font-mono text-[9.5px] uppercase text-muted-foreground">
                    {o.kind}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
