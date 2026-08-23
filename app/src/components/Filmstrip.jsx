import { useCallback, useEffect, useRef, useState } from "react";
import { clamp } from "@/lib/utils";

const THUMB_TARGET_WIDTH = 72;
const MIN_THUMBS = 20;
const MAX_THUMBS = 120;
const STRIP_HEIGHT = 76;

/**
 * The scrub surface: evenly spaced thumbnails across the whole duration.
 *
 * Hovering previews a moment, clicking locks it. Leaving the strip snaps back to
 * the locked time, so drifting the mouse toward a button never loses your place.
 */
export default function Filmstrip({ file, time, lockedTime, ready, onScrub, onLock }) {
  const wrapRef = useRef(null);
  const reqRef = useRef(0);
  const scrubbingRef = useRef(false);
  const [thumbs, setThumbs] = useState([]);
  const [hoverRatio, setHoverRatio] = useState(null);

  // Rebuild whenever the file changes or the strip is resized enough to want a
  // different thumbnail count.
  const build = useCallback(() => {
    const wrap = wrapRef.current;
    if (!file || !wrap) return;
    const width = wrap.clientWidth;
    if (width < 50) return; // not laid out yet (hidden page)

    const count = clamp(Math.round(width / THUMB_TARGET_WIDTH), MIN_THUMBS, MAX_THUMBS);
    if (count === thumbs.length) return;

    reqRef.current += 1;
    const reqId = reqRef.current;
    setThumbs(new Array(count).fill(null));
    window.api.buildFilmstrip({
      path: file.path,
      count,
      duration: file.duration,
      height: STRIP_HEIGHT,
      reqId,
    });
  }, [file, thumbs.length]);

  useEffect(() => {
    // A new file always starts from an empty strip.
    reqRef.current += 1;
    setThumbs([]);
  }, [file?.path]);

  useEffect(() => {
    build();
    const observer = new ResizeObserver(() => build());
    if (wrapRef.current) observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, [build]);

  useEffect(() => {
    return window.api.onFilmstripThumb(({ reqId, index, dataUri }) => {
      if (reqId !== reqRef.current || !dataUri) return;
      setThumbs((current) => {
        if (index >= current.length) return current;
        const next = current.slice();
        next[index] = dataUri;
        return next;
      });
    });
  }, []);

  const timeAt = (e) => {
    const r = wrapRef.current.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * file.duration;
  };

  const handleMove = (e) => {
    if (!ready || !file) return;
    const r = wrapRef.current.getBoundingClientRect();
    setHoverRatio(clamp((e.clientX - r.left) / r.width, 0, 1));
    const t = timeAt(e);
    if (scrubbingRef.current) onLock(t);
    else onScrub(t);
  };

  const handleLeave = () => {
    setHoverRatio(null);
    if (!ready || scrubbingRef.current) return;
    onScrub(lockedTime); // hovering is a peek; the locked moment is what sticks
  };

  const handleDown = (e) => {
    if (!ready || !file) return;
    scrubbingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* drag still works without capture */
    }
    onLock(timeAt(e));
  };

  const handleUp = (e) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    onLock(timeAt(e));
  };

  const progress = file?.duration ? (time / file.duration) * 100 : 0;

  return (
    <div className="relative min-w-0" ref={wrapRef}>
      <div
        className="flex touch-none cursor-ew-resize select-none overflow-hidden rounded-md border bg-inset"
        style={{ height: STRIP_HEIGHT }}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        onPointerDown={handleDown}
        onPointerUp={handleUp}
        onPointerCancel={() => (scrubbingRef.current = false)}
      >
        {thumbs.length === 0 && (
          <div className="flex w-full items-center justify-center text-[11px] text-muted-foreground">
            {file ? "Building filmstrip…" : "Open a video to build the filmstrip"}
          </div>
        )}
        {thumbs.map((src, i) => (
          <div
            key={i}
            className="relative min-w-0 flex-1 overflow-hidden border-r border-border/60 last:border-r-0"
            style={{ background: src ? "transparent" : "var(--panel-head)" }}
          >
            {src && <img src={src} alt="" className="pointer-events-none block size-full object-cover" />}
          </div>
        ))}
      </div>

      {ready && (
        <div
          className="pointer-events-none absolute top-0 -ml-px w-0.5 bg-primary"
          style={{ height: STRIP_HEIGHT, left: `${progress}%` }}
        >
          <span className="absolute -left-[3px] -top-1 size-2 rounded-full bg-primary" />
        </div>
      )}
      {hoverRatio !== null && (
        <div
          className="pointer-events-none absolute top-0 -ml-px w-px bg-white/70"
          style={{ height: STRIP_HEIGHT, left: `${hoverRatio * 100}%` }}
        />
      )}
    </div>
  );
}
