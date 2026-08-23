import { useCallback, useEffect, useRef, useState } from "react";
import { clamp } from "@/lib/utils";
import { resizeRect } from "@/lib/crop";

const HANDLES = [
  ["nw", "-top-1.5 -left-1.5 cursor-nwse-resize"],
  ["n", "-top-1.5 left-1/2 -ml-1.5 cursor-ns-resize"],
  ["ne", "-top-1.5 -right-1.5 cursor-nesw-resize"],
  ["e", "-right-1.5 top-1/2 -mt-1.5 cursor-ew-resize"],
  ["se", "-bottom-1.5 -right-1.5 cursor-nwse-resize"],
  ["s", "-bottom-1.5 left-1/2 -ml-1.5 cursor-ns-resize"],
  ["sw", "-bottom-1.5 -left-1.5 cursor-nesw-resize"],
  ["w", "-left-1.5 top-1/2 -mt-1.5 cursor-ew-resize"],
];

/**
 * Draws the crop guides directly over the letterboxed picture area.
 *
 * The overlay is sized imperatively from the media element's client rect rather
 * than with CSS, because the video is letterboxed inside the stage and only the
 * real picture box may be cropped. `clientLeft/clientTop` back out the stage's
 * border: absolutely-positioned children are placed against the padding box,
 * while getBoundingClientRect() includes the border.
 */
export default function CropOverlay({ stageRef, mediaRef, rect, nRatio, active, onChange, onCommit }) {
  const overlayRef = useRef(null);
  const dragRef = useRef(null);
  const [box, setBox] = useState(null);

  const sync = useCallback(() => {
    const stage = stageRef.current;
    const media = mediaRef.current;
    if (!stage || !media || !active) {
      setBox(null);
      return;
    }
    const m = media.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    if (!m.width || !m.height) {
      setBox(null);
      return;
    }
    setBox({
      left: m.left - s.left - stage.clientLeft,
      top: m.top - s.top - stage.clientTop,
      width: m.width,
      height: m.height,
    });
  }, [stageRef, mediaRef, active]);

  useEffect(() => {
    sync();
    window.addEventListener("resize", sync);
    const media = mediaRef.current;
    media?.addEventListener("loadeddata", sync);
    media?.addEventListener("load", sync);
    // The stage flexes with the window and with panel content, so observe it
    // rather than relying on resize events alone.
    const observer = new ResizeObserver(sync);
    if (stageRef.current) observer.observe(stageRef.current);
    return () => {
      window.removeEventListener("resize", sync);
      media?.removeEventListener("loadeddata", sync);
      media?.removeEventListener("load", sync);
      observer.disconnect();
    };
  }, [sync, mediaRef, stageRef]);

  const pointAt = (e) => {
    const r = overlayRef.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const begin = (e, type, handle) => {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { type, handle, start: pointAt(e), rect: { ...rect } };
    try {
      overlayRef.current.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone; the move handler still tracks it */
    }
  };

  const move = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const p = pointAt(e);
    if (drag.type === "move") {
      const base = drag.rect;
      onChange({
        x: clamp(base.x + (p.x - drag.start.x), 0, 1 - base.w),
        y: clamp(base.y + (p.y - drag.start.y), 0, 1 - base.h),
        w: base.w,
        h: base.h,
      });
    } else {
      onChange(resizeRect(drag.rect, drag.handle, p.x, p.y, nRatio));
    }
  };

  const end = (e) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      overlayRef.current.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    onCommit?.();
  };

  if (!active || !box) return null;

  return (
    <div
      ref={overlayRef}
      className="absolute overflow-hidden touch-none"
      style={box}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div
        className="absolute cursor-move outline-2 -outline-offset-1 outline-crop"
        style={{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
          boxShadow: "0 0 0 9999px rgba(0,0,0,0.6)",
        }}
        onPointerDown={(e) => begin(e, "move", null)}
      >
        {/* Rule-of-thirds guides */}
        <div className="pointer-events-none absolute inset-0">
          <i className="absolute top-0 bottom-0 left-1/3 right-1/3 border-x border-crop/45" />
          <i className="absolute left-0 right-0 top-1/3 bottom-1/3 border-y border-crop/45" />
        </div>

        {HANDLES.map(([handle, position]) => (
          <span
            key={handle}
            data-handle={handle}
            onPointerDown={(e) => begin(e, "resize", handle)}
            className={`absolute size-3 rounded-[2px] bg-crop shadow-[0_0_0_1px_rgba(0,0,0,0.55)] ${position}`}
          />
        ))}
      </div>
    </div>
  );
}
