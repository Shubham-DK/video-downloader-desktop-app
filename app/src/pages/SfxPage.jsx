import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  FileDown,
  FileSearch,
  FolderOpen,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  Star,
  Tags,
  UserCheck,
  X,
} from "lucide-react";
import AiSettingsDialog from "@/components/AiSettingsDialog.jsx";
import ClassifyDialog from "@/components/ClassifyDialog.jsx";
import SfxDetail from "@/components/SfxDetail.jsx";
import WriteTagsDialog from "@/components/WriteTagsDialog.jsx";
import Waveform from "@/components/Waveform.jsx";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CATEGORIES,
  DURATION_BUCKETS,
  GROUPS,
  LICENSE,
  LICENSE_ORDER,
  LOW_CONFIDENCE,
  MOODS,
  categoryOf,
  titleCase,
  formatDuration,
  licenseOf,
  matchesQuery,
  searchText,
} from "@/lib/sfx";
import { cn, shortPath } from "@/lib/utils";

const ROW_H = 48;
const OVERSCAN = 8;

const SORTS = [
  { id: "name", label: "Name" },
  { id: "duration", label: "Length" },
  { id: "category", label: "Category" },
];

const QUICK = [
  { id: "all", label: "All sounds" },
  { id: "fav", label: "Favourites" },
  { id: "unsorted", label: "Unsorted" },
  { id: "review", label: "Needs review" },
];

// Lower-cased searchable text is rebuilt only when a row object actually
// changes, which keeps typing in the search box cheap on a big library.
const textCache = new WeakMap();
function textOf(row) {
  let t = textCache.get(row);
  if (t === undefined) {
    t = searchText(row);
    textCache.set(row, t);
  }
  return t;
}

const LICENSE_ICON = {
  cleared: ShieldCheck,
  attribution: UserCheck,
  restricted: ShieldAlert,
  review: FileSearch,
  unknown: ShieldQuestion,
};

function LicenseIcon({ row }) {
  const status = licenseOf(row);
  const Icon = LICENSE_ICON[status];
  const meta = LICENSE[status];
  return (
    <span
      title={`${meta.label}${row.lic?.kind ? ` · ${row.lic.kind}` : ""} — ${meta.hint}`}
      className="shrink-0"
    >
      <Icon className={cn("size-3.5", meta.tone)} />
    </span>
  );
}

const needsReview = (r) => !!r.cls && r.cls.src !== "user" && (r.cls.conf || 0) < LOW_CONFIDENCE;

const SfxRow = memo(function SfxRow({ row, selected, playing, onSelect, onTogglePlay, onFav }) {
  const cls = row.cls;
  const cat = categoryOf(cls?.category);
  const meta = cls
    ? [titleCase(cls.sub), ...(cls.tags || [])].filter(Boolean).slice(0, 4).join(" · ")
    : row.a
      ? ""
      : "measuring…";
  return (
    <div
      role="option"
      aria-selected={selected}
      onClick={() => onSelect(row.rel)}
      onDoubleClick={() => onTogglePlay(row.rel)}
      draggable
      onDragStart={(e) => {
        e.preventDefault();
        window.api.sfxStartDrag(row.path);
      }}
      style={{ height: ROW_H }}
      className={cn(
        "group flex cursor-default items-center gap-2.5 border-b px-2.5 transition-colors",
        selected ? "bg-primary/10" : "hover:bg-accent/40"
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTogglePlay(row.rel);
        }}
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full border transition-colors",
          playing
            ? "border-primary bg-primary text-primary-foreground"
            : "text-muted-foreground hover:border-primary/60 hover:text-foreground"
        )}
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? <Pause className="size-3" /> : <Play className="size-3" />}
      </button>

      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-medium">{row.name}</div>
        <div className="truncate text-[11px] text-muted-foreground">
          {meta || row.folder || " "}
        </div>
      </div>

      <div className="hidden w-32 shrink-0 md:block">
        <Waveform data={row.w} active={selected} height={26} />
      </div>

      <span className="w-12 shrink-0 text-right font-mono text-[11px] text-muted-foreground">
        {formatDuration(row.a?.dur)}
      </span>

      <div className="hidden w-36 shrink-0 lg:block">
        {cat ? (
          <Badge
            variant={cls.src === "user" ? "default" : "secondary"}
            className={cn(
              "max-w-full truncate text-[10.5px]",
              needsReview(row) && "border-crop/60 text-crop"
            )}
            title={needsReview(row) ? "Low-confidence guess — worth a look" : undefined}
          >
            {cat.label}
          </Badge>
        ) : (
          <span className="text-[11px] text-muted-foreground/60">Unsorted</span>
        )}
      </div>

      <LicenseIcon row={row} />

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onFav(row);
        }}
        className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
        aria-label={row.fav ? "Remove favourite" : "Favourite"}
      >
        <Star
          className={cn(
            "size-3.5",
            row.fav ? "fill-crop text-crop" : "opacity-40 group-hover:opacity-100"
          )}
        />
      </button>
    </div>
  );
});

function FilterButton({ active, count, children, onClick, indent }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-1.5 text-left text-[12px] transition-colors",
        indent && "pl-5",
        active
          ? "border-primary/50 bg-primary/10 font-semibold text-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
      )}
    >
      <span className="truncate">{children}</span>
      {count != null && <span className="font-mono text-[10.5px] opacity-70">{count}</span>}
    </button>
  );
}

export default function SfxPage({ onStatus = () => {}, registerMenu = () => {}, active = false }) {
  const [loaded, setLoaded] = useState(false);
  const [root, setRoot] = useState(null);
  const [rowMap, setRowMap] = useState({});
  const [aiConfig, setAiConfig] = useState(null);
  const [task, setTask] = useState(null);
  const [banner, setBanner] = useState(null); // { tone, text }
  const [scanning, setScanning] = useState(false);

  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState("all");
  const [licFilter, setLicFilter] = useState(null);
  const [groupId, setGroupId] = useState(null);
  const [categoryId, setCategoryId] = useState(null);
  const [bucket, setBucket] = useState("any");
  const [mood, setMood] = useState(null);
  const [sort, setSort] = useState("name");

  const [selectedRel, setSelectedRel] = useState(null);
  const [playingRel, setPlayingRel] = useState(null);
  const [progress, setProgress] = useState(0);
  const [loop, setLoop] = useState(false);
  const [autoPlay, setAutoPlay] = useState(true);
  const [volume, setVolume] = useState(0.8);

  const [aiOpen, setAiOpen] = useState(false);
  const [classifyOpen, setClassifyOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const audioRef = useRef(null);
  const loadedRelRef = useRef(null);
  const fallbackRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const scannedOnce = useRef(false);
  const rafRef = useRef(0);
  const prefsRef = useRef({});

  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);

  const rows = useMemo(() => Object.values(rowMap).filter((r) => !r.missing), [rowMap]);

  // ---------- load ----------

  const mergeRows = useCallback((batch) => {
    setRowMap((prev) => {
      const next = { ...prev };
      for (const r of batch) next[r.rel] = r;
      return next;
    });
  }, []);

  const replaceRows = useCallback((list) => {
    const next = {};
    for (const r of list) next[r.rel] = r;
    setRowMap(next);
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([window.api.sfxState(), window.api.getUiPrefs()])
      .then(([state, ui]) => {
        if (!live) return;
        setRoot(state.root);
        replaceRows(state.rows);
        setAiConfig(state.ai);
        const p = ui?.sfx || {};
        prefsRef.current = p;
        if (typeof p.autoPlay === "boolean") setAutoPlay(p.autoPlay);
        if (typeof p.loop === "boolean") setLoop(p.loop);
        if (typeof p.volume === "number") setVolume(p.volume);
        if (SORTS.some((s) => s.id === p.sort)) setSort(p.sort);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => {
      live = false;
    };
  }, [replaceRows]);

  const savePref = useCallback((patch) => {
    prefsRef.current = { ...prefsRef.current, ...patch };
    window.api.setUiPrefs({ sfx: prefsRef.current }).catch(() => {});
  }, []);

  useEffect(() => {
    const offRows = window.api.onSfxRows(mergeRows);
    const offProgress = window.api.onSfxProgress((p) => {
      if (p.task === "scan") return;
      setTask(p.finished ? null : p);
    });
    return () => {
      offRows();
      offProgress();
    };
  }, [mergeRows]);

  const scan = useCallback(async () => {
    setScanning(true);
    setBanner(null);
    const res = await window.api.sfxScan();
    setScanning(false);
    if (res?.rows) replaceRows(res.rows);
    if (res?.error) setBanner({ tone: "error", text: res.error });
  }, [replaceRows]);

  // Scan the first time the page is actually opened, not at app launch.
  useEffect(() => {
    if (active && loaded && root && !scannedOnce.current) {
      scannedOnce.current = true;
      scan();
    }
  }, [active, loaded, root, scan]);

  const adoptRoot = useCallback(
    async (res) => {
      if (res?.error) {
        setBanner({ tone: "error", text: res.error });
        return;
      }
      if (!res?.root) return;
      setRoot(res.root);
      setRowMap({});
      setSelectedRel(null);
      setQuick("all");
      setGroupId(null);
      setCategoryId(null);
      scannedOnce.current = true;
      onStatus(`Sound library: ${shortPath(res.root)}`);
      await scan();
    },
    [onStatus, scan]
  );

  const chooseFolder = useCallback(async () => {
    const res = await window.api.sfxPickFolder();
    if (!res?.cancelled) await adoptRoot(res);
  }, [adoptRoot]);

  useEffect(() => {
    registerMenu({ "sfx-choose-folder": chooseFolder });
  }, [registerMenu, chooseFolder]);

  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const p = window.api.pathForFile(file);
    if (p) await adoptRoot(await window.api.sfxSetRoot(p));
  };

  // ---------- filtering ----------

  const counts = useMemo(() => {
    const byCat = {};
    const byGroup = {};
    let fav = 0;
    let unsorted = 0;
    let review = 0;
    const byLic = {};
    for (const r of rows) {
      byLic[licenseOf(r)] = (byLic[licenseOf(r)] || 0) + 1;
      if (r.fav) fav += 1;
      const cat = categoryOf(r.cls?.category);
      if (!cat) unsorted += 1;
      else {
        byCat[cat.id] = (byCat[cat.id] || 0) + 1;
        byGroup[cat.group] = (byGroup[cat.group] || 0) + 1;
      }
      if (needsReview(r)) review += 1;
    }
    return { byCat, byGroup, byLic, all: rows.length, fav, unsorted, review };
  }, [rows]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const bucketTest = DURATION_BUCKETS.find((b) => b.id === bucket)?.test || (() => true);
    const list = rows.filter((r) => {
      if (quick === "fav" && !r.fav) return false;
      if (quick === "unsorted" && categoryOf(r.cls?.category)) return false;
      if (quick === "review" && !needsReview(r)) return false;
      const cat = categoryOf(r.cls?.category);
      if (categoryId && cat?.id !== categoryId) return false;
      if (groupId && !categoryId && cat?.group !== groupId) return false;
      if (mood && r.cls?.mood !== mood) return false;
      if (licFilter && licenseOf(r) !== licFilter) return false;
      if (bucket !== "any" && !(r.a && bucketTest(r.a.dur))) return false;
      return terms.length === 0 || matchesQuery(textOf(r), terms);
    });
    const byName = (a, b) =>
      a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: "base" });
    if (sort === "duration") list.sort((a, b) => (a.a?.dur || 0) - (b.a?.dur || 0) || byName(a, b));
    else if (sort === "category") {
      const label = (r) => categoryOf(r.cls?.category)?.label || "~";
      list.sort((a, b) => label(a).localeCompare(label(b)) || byName(a, b));
    } else list.sort(byName);
    return list;
  }, [rows, query, quick, groupId, categoryId, bucket, mood, licFilter, sort]);

  const filtersActive =
    query || quick !== "all" || groupId || categoryId || bucket !== "any" || mood || licFilter;
  const clearFilters = () => {
    setQuery("");
    setQuick("all");
    setLicFilter(null);
    setGroupId(null);
    setCategoryId(null);
    setBucket("any");
    setMood(null);
  };

  const selectedRow = selectedRel ? rowMap[selectedRel] || null : null;

  // ---------- virtual list ----------

  const noRows = rows.length === 0;
  const noMatches = filtered.length === 0;
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, [loaded, root, noRows, noMatches]);

  const firstIdx = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const lastIdx = Math.min(filtered.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);

  const scrollToIndex = useCallback((i) => {
    const el = listRef.current;
    if (!el) return;
    const top = i * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_H - el.clientHeight;
  }, []);

  // ---------- audio ----------

  const stopRaf = () => cancelAnimationFrame(rafRef.current);
  const tick = useCallback(() => {
    const a = audioRef.current;
    if (a && a.duration) setProgress(a.currentTime / a.duration);
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => stopRaf, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.loop = loop;
  }, [loop]);

  const playRow = useCallback((row) => {
    const a = audioRef.current;
    if (!a || !row) return;
    if (loadedRelRef.current !== row.rel) {
      loadedRelRef.current = row.rel;
      fallbackRef.current = null;
      a.src = row.url;
      setProgress(0);
    } else if (a.ended) {
      a.currentTime = 0;
    }
    a.play().catch(() => {});
  }, []);

  const pauseAudio = useCallback(() => {
    if (audioRef.current) audioRef.current.pause();
  }, []);

  const togglePlayRel = useCallback(
    (rel) => {
      const row = rowMap[rel];
      if (!row) return;
      setSelectedRel(rel);
      if (loadedRelRef.current === rel && playingRel === rel) pauseAudio();
      else playRow(row);
    },
    [rowMap, playingRel, playRow, pauseAudio]
  );

  const handleAudioError = useCallback(async () => {
    const rel = loadedRelRef.current;
    if (!rel || fallbackRef.current === rel) return;
    fallbackRef.current = rel;
    // Chromium can't decode every container; fall back to a WAV proxy.
    const res = await window.api.sfxPreview(rel);
    if (res?.url && loadedRelRef.current === rel && audioRef.current) {
      audioRef.current.src = res.url;
      audioRef.current.play().catch(() => {});
    } else {
      setBanner({ tone: "error", text: "This file can't be played here." });
    }
  }, []);

  const selectRel = useCallback(
    (rel, { play = autoPlay } = {}) => {
      setSelectedRel(rel);
      const row = rowMap[rel];
      if (play && row) playRow(row);
    },
    [autoPlay, rowMap, playRow]
  );

  const seek = (frac) => {
    const a = audioRef.current;
    if (!a || loadedRelRef.current !== selectedRel || !a.duration) {
      if (selectedRow) {
        playRow(selectedRow);
        const start = () => {
          if (audioRef.current?.duration)
            audioRef.current.currentTime = frac * audioRef.current.duration;
        };
        audioRef.current?.addEventListener("loadedmetadata", start, { once: true });
      }
      return;
    }
    a.currentTime = frac * a.duration;
    setProgress(frac);
    if (a.paused) a.play().catch(() => {});
  };

  // ---------- edits ----------

  const updateRow = useCallback(
    async (rel, patch) => {
      const row = await window.api.sfxUpdate(rel, patch);
      if (row) mergeRows([row]);
    },
    [mergeRows]
  );

  const toggleFav = useCallback((row) => updateRow(row.rel, { fav: !row.fav }), [updateRow]);

  // ---------- classify / export ----------

  const startClassify = async (opts) => {
    setClassifyOpen(false);
    setBanner(null);
    onStatus("Sorting sounds with AI…", "busy");
    const res = await window.api.sfxClassify(opts);
    if (res?.error) {
      setBanner({ tone: "error", text: res.error });
      onStatus("AI sorting failed", "error");
    } else if (res?.cancelled) {
      onStatus("AI sorting cancelled");
    } else {
      onStatus(
        `Sorted ${res.total - res.failed} sound${res.total - res.failed === 1 ? "" : "s"} with AI`
      );
      if (res.failed)
        setBanner({
          tone: "error",
          text: `${res.failed} sound${res.failed === 1 ? "" : "s"} couldn't be sorted — run it again to retry.`,
        });
    }
    setTask(null);
  };

  const exportCsv = async () => {
    const res = await window.api.sfxExportCsv();
    if (res?.path) {
      onStatus("Exported sound library");
      window.api.reveal(res.path);
    } else if (res?.error) setBanner({ tone: "error", text: res.error });
  };

  // ---------- keyboard ----------

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (aiOpen || classifyOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      const typing =
        t instanceof HTMLElement &&
        t.closest("input, textarea, select, [contenteditable], [role=listbox], [role=dialog]");
      if (typing) {
        if (e.key === "Escape" && t === searchRef.current) t.blur();
        return;
      }
      const idx = filtered.findIndex((r) => r.rel === selectedRel);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.min(
          filtered.length - 1,
          Math.max(0, idx + (e.key === "ArrowDown" ? 1 : -1))
        );
        if (filtered[next]) {
          selectRel(filtered[next].rel);
          scrollToIndex(next);
        }
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (selectedRel) togglePlayRel(selectedRel);
      } else if (e.key === "f" || e.key === "F") {
        if (selectedRow) toggleFav(selectedRow);
      } else if (e.key === "l" || e.key === "L") {
        setLoop((v) => {
          savePref({ loop: !v });
          return !v;
        });
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    active,
    aiOpen,
    classifyOpen,
    filtered,
    selectedRel,
    selectedRow,
    selectRel,
    scrollToIndex,
    togglePlayRel,
    toggleFav,
    savePref,
  ]);

  // Leaving the page should not leave a sound playing behind the other tool.
  useEffect(() => {
    if (!active) pauseAudio();
  }, [active, pauseAudio]);

  // ---------- render ----------

  const audio = (
    <audio
      ref={audioRef}
      preload="auto"
      onPlay={() => {
        setPlayingRel(loadedRelRef.current);
        stopRaf();
        rafRef.current = requestAnimationFrame(tick);
      }}
      onPause={() => {
        setPlayingRel(null);
        stopRaf();
      }}
      onEnded={() => {
        setPlayingRel(null);
        setProgress(0);
        stopRaf();
      }}
      onError={handleAudioError}
    />
  );

  if (!loaded) return <div className="h-full">{audio}</div>;

  if (!root) {
    return (
      <div
        className={cn("flex h-full items-center justify-center p-6", dragOver && "bg-primary/5")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        data-tour="sfx-folder"
      >
        {audio}
        <div
          className={cn(
            "w-full max-w-lg rounded-xl border bg-card p-8 text-center shadow-sm",
            dragOver && "border-primary"
          )}
        >
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border bg-inset">
            <AudioLines className="size-6 text-primary" />
          </div>
          <h2 className="text-base font-semibold">Find the right sound in seconds</h2>
          <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-muted-foreground">
            Point Creator Toolkit at the folder where your sound effects live — your Desktop, a
            drive, anywhere. It measures every file, sorts it into industry-standard categories, and
            lets you search by what you're cutting: “door slam”, “tension build”, “transition”.
          </p>
          <Button className="mt-5" onClick={chooseFolder}>
            <FolderOpen /> Choose SFX folder…
          </Button>
          <p className="mt-3 text-[11.5px] text-muted-foreground">
            or drop a folder anywhere on this screen
          </p>
          {banner && <p className="mt-3 text-xs text-destructive">{banner.text}</p>}
          <div className="mt-6 grid gap-2 border-t pt-4 text-left text-[11.5px] text-muted-foreground">
            <div>
              <b className="text-foreground">Your files never move.</b> Only a small index is saved
              by the app.
            </div>
            <div>
              <b className="text-foreground">Works offline.</b> Keyword and audio analysis run on
              your Mac. AI sorting is optional and sends only names and measurements, never audio.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const taskLabel =
    { analyze: "Measuring sounds", classify: "Sorting with AI", license: "Checking licenses" }[
      task?.task
    ] || null;
  const aiReady =
    aiConfig &&
    (aiConfig.hasKey || !aiConfig.providers.find((p) => p.id === aiConfig.provider)?.needsKey);

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-3 p-3.5"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
      onDrop={onDrop}
    >
      {audio}

      {/* ---------- toolbar ---------- */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex items-center gap-1.5 rounded-md border bg-card px-2 py-1"
          data-tour="sfx-folder"
        >
          <FolderOpen className="size-3.5 text-primary" />
          <span className="max-w-56 truncate text-[12px] font-medium" title={root}>
            {shortPath(root)}
          </span>
          <Badge variant="secondary" className="font-mono text-[10px]">
            {rows.length.toLocaleString()}
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            onClick={chooseFolder}
          >
            Change…
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={scan}
            disabled={scanning}
            title="Rescan folder"
          >
            <RotateCw className={cn("size-3.5", scanning && "animate-spin")} />
          </Button>
        </div>

        <div className="relative min-w-52 flex-1" data-tour="sfx-search">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search: door slam, whoosh, tension, comedic…"
            className="h-9 pl-8 pr-14"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Kbd className="absolute right-2 top-1/2 -translate-y-1/2">/</Kbd>
          )}
        </div>

        <Select
          value={sort}
          onValueChange={(v) => {
            setSort(v);
            savePref({ sort: v });
          }}
        >
          <SelectTrigger className="h-9 w-36" aria-label="Sort by">
            <span className="text-muted-foreground">Sort:</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          onClick={() => (aiReady ? setClassifyOpen(true) : setAiOpen(true))}
          disabled={rows.length === 0}
          data-tour="sfx-ai"
          title={aiReady ? "Sort your sounds with AI" : "Connect an AI provider first"}
        >
          <Sparkles /> Sort with AI
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={() => setAiOpen(true)}
          title="AI provider settings"
          data-tour="sfx-ai-settings"
        >
          <KeyRound className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={() => setTagsOpen(true)}
          disabled={rows.length === 0}
          title="Write tags into the audio files"
          data-tour="sfx-write-tags"
        >
          <Tags className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={exportCsv}
          disabled={rows.length === 0}
          title="Export library as CSV"
          data-tour="sfx-export"
        >
          <FileDown className="size-4" />
        </Button>
      </div>

      {(task || banner) && (
        <div
          className={cn(
            "flex items-center gap-3 rounded-md border px-3 py-1.5 text-[12px]",
            banner && !task ? "border-destructive/50 bg-destructive/10 text-destructive" : "bg-card"
          )}
        >
          {task ? (
            <>
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              <span className="shrink-0">
                {taskLabel}… {task.done.toLocaleString()} / {task.total.toLocaleString()}
              </span>
              <Progress
                value={task.total ? (task.done / task.total) * 100 : 0}
                className="h-1.5 flex-1"
              />
              {task.task === "classify" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6"
                  onClick={() => window.api.sfxCancel()}
                >
                  Cancel
                </Button>
              )}
            </>
          ) : (
            <>
              <span className="flex-1">{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss">
                <X className="size-3.5" />
              </button>
            </>
          )}
        </div>
      )}

      {/* ---------- workspace ---------- */}
      <div className="grid min-h-0 flex-1 grid-cols-[190px_minmax(0,1fr)_320px] gap-3.5">
        <aside
          className="min-h-0 overflow-y-auto rounded-md border bg-card p-2"
          data-tour="sfx-filters"
        >
          <div className="space-y-0.5">
            {QUICK.map((q) => (
              <FilterButton
                key={q.id}
                active={quick === q.id && !groupId && !categoryId}
                count={counts[q.id]}
                onClick={() => {
                  setQuick(q.id);
                  setGroupId(null);
                  setCategoryId(null);
                }}
              >
                {q.label}
              </FilterButton>
            ))}
          </div>

          <div className="mb-1 mt-3 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
            Length
          </div>
          <div className="flex flex-wrap gap-1 px-1">
            {DURATION_BUCKETS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBucket(b.id)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                  bucket === b.id
                    ? "border-primary/70 bg-primary/15"
                    : "text-muted-foreground hover:bg-accent/50"
                )}
              >
                {b.id === "any" ? "Any" : b.label}
              </button>
            ))}
          </div>

          <div
            className="mb-1 mt-3 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted-foreground"
            data-tour="sfx-license-filter"
          >
            License
          </div>
          <div className="space-y-0.5">
            {LICENSE_ORDER.filter((id) => counts.byLic[id]).map((id) => {
              const Icon = LICENSE_ICON[id];
              return (
                <FilterButton
                  key={id}
                  active={licFilter === id}
                  count={counts.byLic[id]}
                  onClick={() => setLicFilter(licFilter === id ? null : id)}
                >
                  <span className="flex items-center gap-1.5">
                    <Icon className={cn("size-3", LICENSE[id].tone)} />
                    {LICENSE[id].label}
                  </span>
                </FilterButton>
              );
            })}
          </div>

          <div className="mb-1 mt-3 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
            Mood
          </div>
          <div className="flex flex-wrap gap-1 px-1">
            {MOODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMood(mood === m ? null : m)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
                  mood === m
                    ? "border-primary/70 bg-primary/15"
                    : "text-muted-foreground hover:bg-accent/50"
                )}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="mb-1 mt-3 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
            Categories
          </div>
          <div className="space-y-0.5">
            {GROUPS.filter((g) => counts.byGroup[g.id]).map((g) => (
              <div key={g.id}>
                <FilterButton
                  active={groupId === g.id && !categoryId}
                  count={counts.byGroup[g.id]}
                  onClick={() => {
                    setGroupId(groupId === g.id && !categoryId ? null : g.id);
                    setCategoryId(null);
                    setQuick("all");
                  }}
                >
                  {g.label}
                </FilterButton>
                {groupId === g.id &&
                  CATEGORIES.filter((c) => c.group === g.id && counts.byCat[c.id]).map((c) => (
                    <FilterButton
                      key={c.id}
                      indent
                      active={categoryId === c.id}
                      count={counts.byCat[c.id]}
                      onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}
                    >
                      {c.label}
                    </FilterButton>
                  ))}
              </div>
            ))}
            {Object.keys(counts.byGroup).length === 0 && (
              <p className="px-2.5 py-1 text-[11px] text-muted-foreground">
                Categories appear as sounds get sorted.
              </p>
            )}
          </div>
        </aside>

        <section
          className="flex min-h-0 flex-col overflow-hidden rounded-md border bg-card"
          data-tour="sfx-list"
        >
          <div className="flex items-center gap-2 border-b bg-panel-head px-3 py-1.5 text-[11px] text-muted-foreground">
            <span>
              {filtered.length.toLocaleString()} of {rows.length.toLocaleString()} sounds
            </span>
            <label
              className="ml-auto flex cursor-pointer items-center gap-1.5"
              data-tour="sfx-autoplay"
            >
              <input
                type="checkbox"
                checked={autoPlay}
                onChange={(e) => {
                  setAutoPlay(e.target.checked);
                  savePref({ autoPlay: e.target.checked });
                }}
                className="accent-primary"
              />
              Play on select
            </label>
            {filtersActive && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[11px]"
                onClick={clearFilters}
              >
                Clear filters
              </Button>
            )}
          </div>

          {rows.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              {scanning ? (
                <>
                  <Loader2 className="size-5 animate-spin text-primary" />
                  <div className="text-sm">Scanning folder…</div>
                </>
              ) : (
                <>
                  <div className="text-sm font-medium">No audio files found</div>
                  <div className="max-w-xs text-xs text-muted-foreground">
                    WAV, MP3, AIFF, FLAC, M4A, OGG and more are picked up, including inside
                    sub-folders.
                  </div>
                  <Button variant="outline" size="sm" onClick={chooseFolder}>
                    Choose another folder…
                  </Button>
                </>
              )}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <div className="text-sm font-medium">Nothing matches</div>
              <div className="text-xs text-muted-foreground">
                Try fewer words, or clear the filters.
              </div>
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          ) : (
            <div
              ref={listRef}
              role="listbox"
              className="min-h-0 flex-1 overflow-y-auto"
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            >
              <div style={{ height: filtered.length * ROW_H, position: "relative" }}>
                <div style={{ position: "absolute", top: firstIdx * ROW_H, left: 0, right: 0 }}>
                  {filtered.slice(firstIdx, lastIdx).map((row) => (
                    <SfxRow
                      key={row.rel}
                      row={row}
                      selected={row.rel === selectedRel}
                      playing={row.rel === playingRel}
                      onSelect={selectRel}
                      onTogglePlay={togglePlayRel}
                      onFav={toggleFav}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 border-t bg-panel-head px-3 py-1.5 text-[11px] text-muted-foreground">
            <span>
              <Kbd>↑</Kbd> <Kbd>↓</Kbd> browse
            </span>
            <span>
              <Kbd>Space</Kbd> play
            </span>
            <span>
              <Kbd>F</Kbd> favourite
            </span>
            <span>
              <Kbd>L</Kbd> loop
            </span>
            <span>
              <Kbd>/</Kbd> search
            </span>
          </div>
        </section>

        <aside className="min-h-0 overflow-y-auto">
          <SfxDetail
            row={selectedRow}
            playing={playingRel === selectedRel && !!selectedRel}
            progress={loadedRelRef.current === selectedRel ? progress : 0}
            loop={loop}
            volume={volume}
            onTogglePlay={() => selectedRel && togglePlayRel(selectedRel)}
            onSeek={seek}
            onToggleLoop={() => {
              setLoop(!loop);
              savePref({ loop: !loop });
            }}
            onVolume={(v) => {
              setVolume(v);
              savePref({ volume: v });
            }}
            onUpdate={(patch) => selectedRel && updateRow(selectedRel, patch)}
            onReveal={() => selectedRow && window.api.reveal(selectedRow.path)}
          />
        </aside>
      </div>

      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/70 text-sm font-semibold">
          Drop a folder to use it as your sound library
        </div>
      )}

      <AiSettingsDialog
        open={aiOpen}
        onOpenChange={setAiOpen}
        config={aiConfig}
        onConfig={setAiConfig}
      />
      <WriteTagsDialog
        open={tagsOpen}
        onOpenChange={setTagsOpen}
        selectedRow={selectedRow}
        sortedCount={counts.all - counts.unsorted}
      />
      <ClassifyDialog
        open={classifyOpen}
        onOpenChange={setClassifyOpen}
        config={aiConfig}
        selectedRel={selectedRel}
        onStart={startClassify}
        onOpenSettings={() => {
          setClassifyOpen(false);
          setAiOpen(true);
        }}
      />
    </div>
  );
}
