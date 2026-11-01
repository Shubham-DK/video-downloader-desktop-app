import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  ExternalLink,
  FolderOpen,
  Images,
  Pause,
  Pencil,
  Play,
  StepBack,
  StepForward,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import CropOverlay from "@/components/CropOverlay.jsx";
import Filmstrip from "@/components/Filmstrip.jsx";
import CaptureGallery from "@/components/CaptureGallery.jsx";
import Lightbox from "@/components/Lightbox.jsx";
import PhotoEditor from "@/components/PhotoEditor.jsx";
import { clamp, cn, formatTime, shortPath } from "@/lib/utils";
import {
  CROP_OPTIONS,
  FULL_RECT,
  RATIOS,
  fitRectToRatio,
  largestRectFor,
  normalizedRatio,
  outputSize,
} from "@/lib/crop";

const SHIFT_STEP = 5;
const ALT_STEP = 10;

export default function FramesPage({ onStatus = () => {}, registerMenu = () => {}, active }) {
  const [file, setFile] = useState(null);
  const [time, setTime] = useState(0);
  const [lockedTime, setLockedTime] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState("video"); // "video" | "server"
  const [serverSrc, setServerSrc] = useState(null);
  const [cropMode, setCropMode] = useState("off");
  const [cropRect, setCropRect] = useState(FULL_RECT);
  const [format, setFormat] = useState("png");
  const [editAfter, setEditAfter] = useState(false);
  const [hdrMode, setHdrMode] = useState("sdr"); // how HLG / PQ footage is saved
  const [editing, setEditing] = useState(null); // the capture open in the photo editor
  const [saved, setSaved] = useState([]);
  const [error, setError] = useState(null);
  const [capturing, setCapturing] = useState(false);

  // "workspace" is the scrub/capture view; "gallery" browses everything already
  // captured from this video. lightboxIndex !== null overlays the big viewer.
  const [view, setView] = useState("workspace");
  const [gallery, setGallery] = useState([]);
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [thumbSize, setThumbSize] = useState(220);
  const [dims, setDims] = useState({});
  // filepath -> small JPEG data URI, kept for the session so reopening the
  // gallery is instant.
  const [thumbs, setThumbs] = useState({});
  const thumbsRef = useRef({});
  const pendingThumbPaths = useRef({ reqId: 0, paths: [] });
  thumbsRef.current = thumbs;

  const videoRef = useRef(null);
  const imgRef = useRef(null);
  const stageRef = useRef(null);

  // Mirrors of state that imperative callbacks (seek queue, hotkeys) must read
  // synchronously without going stale between renders.
  const timeRef = useRef(0);
  const lockedRef = useRef(0);
  const fileRef = useRef(null);
  const modeRef = useRef("video");
  const cropRef = useRef({ mode: "off", rect: FULL_RECT });
  timeRef.current = time;
  lockedRef.current = lockedTime;
  fileRef.current = file;
  modeRef.current = mode;
  cropRef.current = { mode: cropMode, rect: cropRect };

  const nRatio = normalizedRatio(cropMode, file?.width, file?.height);
  const cropActive = cropMode !== "off";
  const out = file ? outputSize(cropRect, cropMode, file.width, file.height) : { width: 0, height: 0 };

  const fail = useCallback(
    (msg) => {
      setError(msg);
      onStatus(msg, "error");
    },
    [onStatus]
  );

  // ---------- seek queue ----------
  // Only one seek is in flight at a time; a newer scrub position replaces the
  // queued one so a fast drag always settles where the pointer ended up.
  const seeking = useRef(false);
  const seekPending = useRef(null);
  const seekWatchdog = useRef(null);
  const probeTimer = useRef(null);
  const seekWasLock = useRef(true);

  const startSeek = useCallback((t) => {
    const video = videoRef.current;
    if (!video) return;
    // Chromium fires no "seeked" when currentTime doesn't actually move, so
    // treating this as in-flight would strand the queue and swallow every
    // later scrub.
    if (Math.abs(video.currentTime - t) < 1e-3) {
      seeking.current = false;
      flushSeek();
      return;
    }
    seeking.current = true;
    clearTimeout(seekWatchdog.current);
    seekWatchdog.current = setTimeout(endSeek, 3000); // decoder stall guard
    try {
      video.currentTime = t;
    } catch {
      endSeek();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flushSeek = useCallback(() => {
    if (seeking.current || seekPending.current === null) return;
    const next = seekPending.current;
    seekPending.current = null;
    startSeek(next);
  }, [startSeek]);

  const endSeek = useCallback(() => {
    clearTimeout(seekWatchdog.current);
    seeking.current = false;
    flushSeek();
  }, [flushSeek]);

  const requestVideoSeek = useCallback(
    (t) => {
      const video = videoRef.current;
      if (!video || video.readyState < 1) {
        seekPending.current = t; // applied once metadata arrives
        return;
      }
      if (seeking.current) {
        seekPending.current = t;
        return;
      }
      startSeek(t);
    },
    [startSeek]
  );

  // ---------- ffmpeg still fallback (codecs Chromium can't decode) ----------
  const snapInFlight = useRef(false);
  const snapPending = useRef(null);

  const requestSnapshot = useCallback(async (t) => {
    const current = fileRef.current;
    if (!current) return;
    if (snapInFlight.current) {
      snapPending.current = t;
      return;
    }
    snapInFlight.current = true;
    const res = await window.api.frameSnapshot({ path: current.path, time: t });
    snapInFlight.current = false;
    if (res?.dataUri) setServerSrc(res.dataUri);
    if (snapPending.current !== null) {
      const next = snapPending.current;
      snapPending.current = null;
      requestSnapshot(next);
    }
  }, []);

  const seekTo = useCallback(
    (t, lock) => {
      const current = fileRef.current;
      if (!current) return;
      const clamped = clamp(t, 0, current.duration);
      setTime(clamped);
      timeRef.current = clamped;
      // Remembered so the settled-frame snap below only applies to seeks the
      // user actually committed to — a hover preview must not move the lock.
      seekWasLock.current = !!lock;
      if (lock) {
        setLockedTime(clamped);
        lockedRef.current = clamped;
      }
      if (modeRef.current === "video") requestVideoSeek(clamped);
      else requestSnapshot(clamped);
    },
    [requestVideoSeek, requestSnapshot]
  );

  const switchToServerMode = useCallback(() => {
    clearTimeout(probeTimer.current);
    clearTimeout(seekWatchdog.current);
    seeking.current = false;
    seekPending.current = null;
    setMode("server");
    modeRef.current = "server";
    setReady(true);
    requestSnapshot(timeRef.current);
  }, [requestSnapshot]);

  // ---------- opening ----------

  const applyFile = useCallback(
    (info) => {
      if (!info) return;
      if (info.error) return fail(info.error);
      if (!info.duration) return fail("That file has no readable duration, so it can't be scrubbed.");

      clearTimeout(probeTimer.current);
      clearTimeout(seekWatchdog.current);
      seeking.current = false;
      seekPending.current = null;
      snapPending.current = null;

      setError(null);
      setFile(info);
      fileRef.current = info;
      setTime(0);
      timeRef.current = 0;
      setLockedTime(0);
      lockedRef.current = 0;
      setMode("video");
      modeRef.current = "video";
      setServerSrc(null);
      setReady(false);
      setSaved([]);
      setPlaying(false);
      setView("workspace");
      setLightboxIndex(null);
      setGallery([]);

      // Surface frames captured from this video in earlier sessions instead of
      // starting from an empty list every time.
      window.api
        .listCaptures(info.path)
        .then((res) => {
          if (fileRef.current?.path !== info.path) return; // a newer file won
          if (res?.captures?.length) setSaved(res.captures);
        })
        .catch(() => {});

      // A normalized rect means a different resolution needs the ratio refitted.
      setCropRect((r) => {
        const nr = normalizedRatio(cropRef.current.mode, info.width, info.height);
        return nr ? fitRectToRatio(r, nr) : r;
      });

      // Chromium's <video> intermittently paints rotation-tagged clips (phone
      // footage) upside down while scrubbing, so those use ffmpeg stills, which
      // always apply the tag.
      if (info.rotated) {
        switchToServerMode();
        onStatus(`Opened ${info.name}`);
        return;
      }

      // If Chromium can't decode this container/codec, fall back to stills.
      probeTimer.current = setTimeout(() => {
        if (!videoRef.current || videoRef.current.readyState < 2) switchToServerMode();
      }, 4000);

      onStatus(`Opened ${info.name}`);
    },
    [fail, onStatus, switchToServerMode]
  );

  // Releases everything the open video holds: the decoder and its file handle,
  // pending timers, the seek queue, and the cached filmstrip/gallery bitmaps —
  // which for a 4K source are the bulk of the memory in play.
  const closeVideo = useCallback(() => {
    clearTimeout(probeTimer.current);
    clearTimeout(seekWatchdog.current);
    seeking.current = false;
    seekPending.current = null;
    snapInFlight.current = false;
    snapPending.current = null;
    capturingRef.current = false;

    const video = videoRef.current;
    if (video) {
      video.pause();
      // Dropping the attribute and reloading is what actually frees the
      // decoder; clearing React state alone leaves the file handle open.
      video.removeAttribute("src");
      video.load();
    }

    window.api.cancelFrameWork().catch(() => {});

    setFile(null);
    fileRef.current = null;
    setServerSrc(null);
    setSaved([]);
    setGallery([]);
    setThumbs({});
    setDims({});
    setLightboxIndex(null);
    setView("workspace");
    setReady(false);
    setPlaying(false);
    setCapturing(false);
    setError(null);
    setTime(0);
    timeRef.current = 0;
    setLockedTime(0);
    lockedRef.current = 0;
    setMode("video");
    modeRef.current = "video";
    onStatus("Closed video");
  }, [onStatus]);

  const openViaDialog = useCallback(async () => {
    const picked = await window.api.browseVideo();
    if (!picked || picked.cancelled) return;
    applyFile(picked);
  }, [applyFile]);

  const openPath = useCallback(
    async (filepath) => applyFile(await window.api.openVideoPath(filepath)),
    [applyFile]
  );

  // ---------- transport ----------

  const pause = useCallback(() => {
    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (modeRef.current !== "video" || !videoRef.current) return;
    const video = videoRef.current;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }, []);

  const stepFrames = useCallback(
    (delta) => {
      const current = fileRef.current;
      if (!current) return;
      pause();
      const step = current.fps ? delta / current.fps : delta * 0.04;
      seekTo(timeRef.current + step, true);
    },
    [pause, seekTo]
  );

  // ---------- capture ----------

  const capturingRef = useRef(false);
  const editAfterRef = useRef(false);
  const hdrRef = useRef("sdr");
  hdrRef.current = hdrMode;
  editAfterRef.current = editAfter;
  const capture = useCallback(async () => {
    const current = fileRef.current;
    if (!current || capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    setError(null);
    onStatus("Writing frame…", "busy");

    const at = timeRef.current;
    const res = await window.api.captureFrame({
      path: current.path,
      time: at,
      format,
      hdr: hdrRef.current,
      crop: cropRef.current.mode !== "off" ? cropRef.current.rect : null,
    });

    capturingRef.current = false;
    setCapturing(false);
    if (!res || res.error) return fail(res?.error || "Could not save that frame.");

    const row = { ...res, time: at, cropped: cropRef.current.mode !== "off" };
    setSaved((rows) => [row, ...rows]);
    onStatus(`Saved ${res.filename}`);
    if (editAfterRef.current) setEditing(row);
  }, [format, fail, onStatus]);

  // Moves the file to the Trash (recoverable) and drops it from both the
  // session list and the gallery. Only removed if the delete actually worked.
  const deleteCapture = useCallback(
    async (row) => {
      const res = await window.api.trashFile(row.filepath);
      if (res?.error) return fail(`Could not delete that capture: ${res.error}`);
      setSaved((rows) => rows.filter((r) => r.filepath !== row.filepath));
      setGallery((rows) => {
        const next = rows.filter((r) => r.filepath !== row.filepath);
        // Keep the lightbox on a valid image, or close it if that was the last.
        setLightboxIndex((current) => {
          if (current === null) return null;
          if (next.length === 0) return null;
          return Math.min(current, next.length - 1);
        });
        return next;
      });
      onStatus(`Moved ${row.filename} to the Trash`);
    },
    [fail, onStatus]
  );

  // Reads the capture folder rather than the session list, so captures from
  // earlier runs show up too.
  const thumbReq = useRef(0);
  const openGallery = useCallback(async () => {
    if (!fileRef.current) return;
    const res = await window.api.listCaptures(fileRef.current.path);
    if (res?.error) return fail(res.error);
    const captures = res.captures || [];
    setGallery(captures);
    setView("gallery");

    // Ask for any thumbnails we don't already hold from this session.
    thumbReq.current += 1;
    const reqId = thumbReq.current;
    const missing = captures.filter((c) => !thumbsRef.current[c.filepath]);
    if (missing.length) {
      window.api
        .buildCaptureThumbs({ paths: missing.map((c) => c.filepath), height: 300, reqId })
        .catch(() => {});
      pendingThumbPaths.current = { reqId, paths: missing.map((c) => c.filepath) };
    }
  }, [fail]);

  // ---------- crop prefs ----------

  useEffect(() => {
    window.api
      .getFramePrefs()
      .then((prefs) => {
        if (!prefs) return;
        if (prefs.mode && (RATIOS[prefs.mode] || prefs.mode === "free" || prefs.mode === "off")) {
          setCropMode(prefs.mode);
        }
        const r = prefs.rect;
        if (r && [r.x, r.y, r.w, r.h].every((n) => typeof n === "number" && n >= 0 && n <= 1)) {
          setCropRect(r);
        }
        if (prefs.format === "png" || prefs.format === "jpg") setFormat(prefs.format);
        if (prefs.editAfter === true) setEditAfter(true);
        if (prefs.hdr === "keep") setHdrMode("keep");
      })
      .catch(() => {});
  }, []);

  // Persist whatever the user last chose so it survives a restart.
  const savePrefs = useCallback((patch) => {
    window.api.setFramePrefs(patch).catch(() => {});
  }, []);

  const changeCropMode = (next) => {
    setCropMode(next);
    let rect = cropRect;
    if (next === "off") {
      rect = FULL_RECT;
    } else {
      const nr = normalizedRatio(next, file?.width, file?.height);
      if (nr) rect = rect.w >= 0.999 && rect.h >= 0.999 ? largestRectFor(nr) : fitRectToRatio(rect, nr);
    }
    setCropRect(rect);
    savePrefs({ mode: next, rect, format });
  };

  const resetCrop = () => {
    const rect = nRatio ? largestRectFor(nRatio) : FULL_RECT;
    setCropRect(rect);
    savePrefs({ mode: cropMode, rect, format });
  };

  // ---------- keyboard ----------

  useEffect(() => {
    // The gallery and lightbox own the arrow keys while they're up.
    if (!active || view !== "workspace" || editing) return undefined;
    const onKey = (e) => {
      if (!fileRef.current) return;
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      if (e.metaKey || e.ctrlKey) return; // leave ⌘-shortcuts alone

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const direction = e.key === "ArrowRight" ? 1 : -1;
        stepFrames(direction * (e.altKey ? ALT_STEP : e.shiftKey ? SHIFT_STEP : 1));
        return;
      }
      if (e.altKey) return;

      if (e.key === "Home") {
        e.preventDefault();
        pause();
        seekTo(0, true);
      } else if (e.key === "End") {
        e.preventDefault();
        pause();
        seekTo(fileRef.current.duration, true);
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "Enter" || e.key.toLowerCase() === "c") {
        e.preventDefault();
        capture();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, view, editing, stepFrames, pause, seekTo, togglePlay, capture]);

  useEffect(() => {
    return window.api.onCaptureThumb(({ reqId, index, thumb }) => {
      const pending = pendingThumbPaths.current;
      if (!thumb || reqId !== pending.reqId) return; // a newer gallery request won
      const filepath = pending.paths[index];
      if (!filepath) return;
      setThumbs((current) => (current[filepath] ? current : { ...current, [filepath]: thumb }));
    });
  }, []);

  // Test hook: lets the page be driven over the DevTools protocol without the
  // native file dialog. See CLAUDE.md, "Verifying UI changes".
  useEffect(() => {
    window.FrameGrabber = {
      openPath,
      getState: () => ({ file: fileRef.current, time: timeRef.current, ready, crop: cropRef.current }),
    };
  }, [openPath, ready]);

  // ---------- native menu ----------

  useEffect(() => {
    registerMenu({
      "open-video": openViaDialog,
      "close-video": closeVideo,
      capture,
      "play-pause": togglePlay,
      "step-back": () => stepFrames(-1),
      "step-forward": () => stepFrames(1),
      "step-back-10": () => stepFrames(-ALT_STEP),
      "step-forward-10": () => stepFrames(ALT_STEP),
      "reveal-frames": () => {
        const last = saved[0];
        if (last) window.api.reveal(last.filepath);
        else onStatus("Capture a frame first — the folder is made on the first save.", "error");
      },
    });
  }, [registerMenu, openViaDialog, closeVideo, capture, togglePlay, stepFrames, saved, onStatus]);

  // ---------- video element events ----------

  const onLoadedData = () => {
    if (modeRef.current !== "video") return;
    clearTimeout(probeTimer.current);
    setReady(true);
    endSeek();
  };

  const onSeeked = () => {
    clearTimeout(seekWatchdog.current);
    seeking.current = false;
    if (seekPending.current !== null) return flushSeek();
    // Snap our notion of "now" to the frame actually on screen so the captured
    // frame is exactly the one the user stopped on. Only a committed seek moves
    // the lock; a hover preview would otherwise erase the moment the user chose.
    const video = videoRef.current;
    if (video?.paused) {
      setTime(video.currentTime);
      timeRef.current = video.currentTime;
      if (seekWasLock.current) {
        setLockedTime(video.currentTime);
        lockedRef.current = video.currentTime;
      }
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files[0];
    if (!dropped) return;
    const filepath = window.api.pathForFile(dropped);
    if (filepath) openPath(filepath);
  };

  const frameNumber = file?.fps ? Math.round(time * file.fps) : null;

  const lightbox =
    lightboxIndex !== null ? (
      <Lightbox
        captures={gallery}
        thumbs={thumbs}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onReveal={(row) => window.api.reveal(row.filepath)}
        onDelete={deleteCapture}
        onEdit={(row) => {
          setLightboxIndex(null);
          setEditing(row);
        }}
      />
    ) : null;

  const editor = editing ? (
    <PhotoEditor
      key={editing.filepath}
      capture={editing}
      onClose={() => setEditing(null)}
      onSaved={(row) => {
        setSaved((rows) => [row, ...rows.filter((r) => r.filepath !== row.filepath)]);
        setGallery((rows) => (rows.length ? [row, ...rows.filter((r) => r.filepath !== row.filepath)] : rows));
        onStatus(`Saved ${row.filename}`);
      }}
    />
  ) : null;

  return (
    <>
      {/* The gallery overlays rather than replaces the workspace: unmounting it
          would tear down the <video>, losing the loaded file, its filmstrip and
          the scrub position every time the user glanced at their captures. */}
      {view === "gallery" && (
        <div className="h-full">
          <CaptureGallery
            captures={gallery}
            thumbs={thumbs}
            videoName={file?.name || ""}
            onBack={() => setView("workspace")}
            onReveal={(row) => window.api.reveal(row.filepath)}
            onDelete={deleteCapture}
            thumbSize={thumbSize}
            onThumbSizeChange={setThumbSize}
            onOpen={setLightboxIndex}
          />
        </div>
      )}
      {lightbox}
      {editor}

      <div
        className={cn(
          "grid h-full grid-cols-1 gap-3.5 overflow-auto p-3.5 xl:grid-cols-[minmax(0,1fr)_320px] xl:overflow-hidden",
          view === "gallery" && "hidden"
        )}
      >
      {/* ---------- Viewer column ---------- */}
      <div className="flex min-h-0 min-w-0 flex-col gap-3.5">
        <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0" data-tour="fg-monitor">
          <CardHeader className="flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
            <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Monitor
            </CardTitle>
            {file && (
              <Badge variant="outline" className="ml-auto font-mono text-[10px]">
                {out.width}×{out.height} · {cropActive ? (cropMode === "free" ? "free" : cropMode) : "full frame"} ·{" "}
                {format === "jpg" ? "JPEG q1" : "PNG lossless"}
              </Badge>
            )}
          </CardHeader>

          <div
            ref={stageRef}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stage"
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop}
          >
            <video
              ref={videoRef}
              src={file && mode === "video" ? file.url : undefined}
              preload="auto"
              playsInline
              hidden={mode !== "video" || !file}
              className="block h-auto max-h-full w-auto max-w-full"
              onLoadedMetadata={endSeek}
              onLoadedData={onLoadedData}
              onSeeked={onSeeked}
              onError={() => mode === "video" && file && switchToServerMode()}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={() => {
                const video = videoRef.current;
                if (!video || video.paused) return;
                setTime(video.currentTime);
                timeRef.current = video.currentTime;
              }}
            />
            <img
              ref={imgRef}
              src={serverSrc || undefined}
              alt=""
              hidden={mode !== "server"}
              className="block h-auto max-h-full w-auto max-w-full"
            />
            {!file && (
              <div className="pointer-events-none text-center">
                <div className="text-sm font-semibold text-neutral-400">Drop a video here</div>
                <div className="mt-1 text-xs text-neutral-500">or press ⌘O to open one</div>
              </div>
            )}

            <CropOverlay
              stageRef={stageRef}
              mediaRef={mode === "server" ? imgRef : videoRef}
              rect={cropRect}
              nRatio={nRatio}
              active={cropActive && !!file}
              onChange={setCropRect}
              onCommit={() => savePrefs({ mode: cropMode, rect: cropRef.current.rect, format })}
            />
            {cropActive && file && (
              <div className="pointer-events-none absolute left-2 top-2 rounded-[3px] bg-crop px-1.5 py-0.5 font-mono text-[10px] font-bold text-black">
                {out.width} × {out.height}
              </div>
            )}
          </div>

          <div className="flex flex-none items-center gap-2.5 border-t px-3.5 py-2.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" disabled={!ready || mode !== "video"} onClick={togglePlay}>
                  {playing ? <Pause /> : <Play />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>Play / pause (Space)</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" disabled={!ready} onClick={(e) => stepFrames(-(e.altKey ? ALT_STEP : e.shiftKey ? SHIFT_STEP : 1))}>
                  <StepBack />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Back 1 frame (←) · ⇧ for 5 · ⌥ for 10</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" disabled={!ready} onClick={(e) => stepFrames(e.altKey ? ALT_STEP : e.shiftKey ? SHIFT_STEP : 1)}>
                  <StepForward />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Forward 1 frame (→) · ⇧ for 5 · ⌥ for 10</TooltipContent>
            </Tooltip>

            <div className="ml-1.5 flex min-w-0 flex-col">
              <span className="font-mono text-[17px] font-semibold tabular-nums">{formatTime(time, true)}</span>
              {frameNumber !== null && (
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  frame {frameNumber.toLocaleString()}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1" />
            {error && <p className="m-0 truncate text-right text-xs text-destructive">{error}</p>}
          </div>
        </Card>

        <Card className="flex flex-none flex-col gap-0 overflow-hidden py-0" data-tour="fg-timeline">
          <CardHeader className="flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
            <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Timeline
            </CardTitle>
            <span className="ml-auto truncate text-[11px] text-muted-foreground">
              Move across the strip to scrub · click to lock · <Kbd>←</Kbd> <Kbd>→</Kbd> 1 frame ·{" "}
              <Kbd>⇧</Kbd> 5 · <Kbd>⌥</Kbd> 10 · <Kbd>C</Kbd> capture
            </span>
          </CardHeader>
          <CardContent className="p-3.5">
            <Filmstrip
              file={file}
              time={time}
              lockedTime={lockedTime}
              ready={ready}
              onScrub={(t) => seekTo(t, false)}
              onLock={(t) => {
                pause();
                seekTo(t, true);
              }}
            />
          </CardContent>
        </Card>
      </div>

      {/* ---------- Inspector ---------- */}
      <aside className="flex min-h-0 flex-col gap-3.5 overflow-y-auto">
        <Card className="gap-0 py-0" data-tour="fg-source">
          <CardHeader className="flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
            <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Source
            </CardTitle>
            <div className="ml-auto flex items-center gap-1.5">
              {file && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-7"
                      aria-label="Close video"
                      onClick={closeVideo}
                    >
                      <X />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Close video and free its resources (⌘⇧W)</TooltipContent>
                </Tooltip>
              )}
              <Button variant="outline" size="sm" className="h-7" onClick={openViaDialog}>
                <FolderOpen /> {file ? "Change…" : "Open…"}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-3.5">
            <div className="break-words text-[13px] font-semibold leading-snug">
              {file ? file.name : "No video open"}
            </div>
            <dl className="m-0 flex flex-col">
              {[
                ["Duration", file ? formatTime(file.duration) : "—"],
                ["Resolution", file ? `${file.width}×${file.height}` : "—"],
                ["Frame rate", file?.fps ? String(Math.round(file.fps * 1000) / 1000) : "—"],
                ["Codec", file?.codec || "—"],
              ].map(([term, value]) => (
                <div key={term} className="flex items-center justify-between border-b py-1.5 last:border-b-0">
                  <dt className="text-[11px] text-muted-foreground">{term}</dt>
                  <dd className="m-0 font-mono text-xs tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0" data-tour="fg-framing">
          <CardHeader className="flex min-h-9.5 items-center border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
            <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Framing
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-3.5">
            <div className="flex flex-col gap-1.5">
              <Label className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                Aspect ratio
              </Label>
              <Select value={cropMode} onValueChange={changeCropMode}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CROP_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md border bg-inset px-2.5 py-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
                  Output
                </span>
                <span className="font-mono text-[13px] tabular-nums">
                  {file ? `${out.width} × ${out.height}` : "—"}
                </span>
              </div>
              <Button variant="outline" size="sm" onClick={resetCrop} disabled={!cropActive}>
                Reset
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 py-0" data-tour="fg-output">
          <CardHeader className="flex min-h-9.5 items-center border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
            <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Output
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-3.5">
            <div className="flex flex-col gap-1.5">
              <Label className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                Format
              </Label>
              <Select
                value={format}
                onValueChange={(v) => {
                  setFormat(v);
                  savePrefs({ mode: cropMode, rect: cropRect, format: v });
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="png">PNG — lossless</SelectItem>
                  <SelectItem value="jpg">JPEG — quality 1</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {file?.hdr && (
              <div className="flex flex-col gap-1.5">
                <Label className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                  {file.transfer === "smpte2084" ? "HDR (PQ)" : "HDR (HLG)"} footage
                </Label>
                <Select
                  value={hdrMode}
                  onValueChange={(v) => {
                    setHdrMode(v);
                    savePrefs({ hdr: v });
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sdr">Convert to SDR (sRGB / Rec.709)</SelectItem>
                    <SelectItem value="keep">Keep as shot (HDR values)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button className="w-full" disabled={!ready || capturing} onClick={capture}>
              <Camera />
              <span>{capturing ? "Saving…" : "Capture frame"}</span>
              <Kbd className="ml-auto border-transparent bg-black/20 text-inherit">C</Kbd>
            </Button>
            <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3.5 accent-primary"
                checked={editAfter}
                onChange={(e) => {
                  setEditAfter(e.target.checked);
                  savePrefs({ editAfter: e.target.checked });
                }}
              />
              Open the photo editor after each capture
            </label>
            {/* One line, always: the full path wrapped to four lines and
                pushed the Captures panel into a scroll. */}
            {file ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <p className="m-0 cursor-default truncate text-[11px] text-muted-foreground">
                    Saves to {shortPath(file.captureFolder)}
                  </p>
                </TooltipTrigger>
                <TooltipContent side="left" className="max-w-80 break-all">
                  {file.captureFolder}
                </TooltipContent>
              </Tooltip>
            ) : (
              <p className="m-0 truncate text-[11px] text-muted-foreground">
                Saves beside the video, in a folder named after it.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-30 flex-1 flex-col gap-0 overflow-hidden py-0" data-tour="fg-captures">
          {/* The whole header is the way into the full-size gallery. */}
          <CardHeader className="min-h-9.5 border-b bg-panel-head p-0 [.border-b]:pb-0">
            <button
              type="button"
              onClick={openGallery}
              disabled={!file}
              title="Browse every capture from this video"
              className="flex w-full items-center gap-2 px-3.5 py-2 text-left transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
            >
              <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
                Captures
              </CardTitle>
              <Badge variant="secondary" className="ml-auto font-mono text-[10px] tabular-nums">
                {saved.length}
              </Badge>
              <Images className="size-3.5 text-muted-foreground" />
            </button>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3.5">
            {saved.length === 0 && (
              <p className="m-0 text-[11px] text-muted-foreground">Nothing captured yet.</p>
            )}
            {saved.map((row) => (
              <div
                key={row.filepath}
                className="flex items-center gap-2.5 rounded-md border bg-inset p-2"
              >
                <img
                  src={row.url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  // Captures restored from disk carry no dimensions; the decoded
                  // image is the cheapest place to learn them.
                  onLoad={(e) => {
                    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                    setDims((current) =>
                      current[row.filepath] ? current : { ...current, [row.filepath]: `${w}×${h}` }
                    );
                  }}
                  className="h-10 w-16 shrink-0 rounded-sm border bg-stage object-contain"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold">{row.filename}</div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">
                    {row.time != null ? `${formatTime(row.time, true)} · ` : ""}
                    {dims[row.filepath] ||
                      (row.width && row.height ? `${row.width}×${row.height}` : "…")}
                    {row.cropped ? " cropped" : ""}
                  </div>
                </div>
                {/* Icon-only to keep the row compact; tooltips carry the meaning. */}
                <div className="flex shrink-0 items-center gap-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-7"
                        aria-label="Edit photo"
                        onClick={() => setEditing(row)}
                      >
                        <Pencil />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Edit photo</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-7"
                        aria-label="Show in Finder"
                        onClick={() => window.api.reveal(row.filepath)}
                      >
                        <ExternalLink />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Show in Finder</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-7 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label="Delete capture"
                        onClick={() => deleteCapture(row)}
                      >
                        <Trash2 />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Move to Trash</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </aside>
    </div>
    </>
  );
}
