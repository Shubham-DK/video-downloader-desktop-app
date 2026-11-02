import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { clamp, cn } from "@/lib/utils";

const CORNERS = ["nw", "ne", "sw", "se"];
const MIN = 0.004; // a click without a drag shouldn't leave a speck behind

// Boxes are normalized (0..1 of the oriented source picture), like crop rects
// in the Frame Grabber, so they survive window resizes and the Resize setting.
function fromPoints(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

// Covers the letterboxed picture (object-contain inside the stage), not the
// stage, so a box can never be drawn over the empty bars around the image.
export default function RedactOverlay({ stageRef, width, height, masks, onCommit }) {
  const layerRef = useRef(null);
  const gesture = useRef(null);
  const [box, setBox] = useState(null);
  const [draft, setDraft] = useState(null);
  const [sel, setSel] = useState(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => {
      const fit = Math.min(stage.clientWidth / width, stage.clientHeight / height);
      const w = width * fit;
      const h = height * fit;
      setBox({ left: (stage.clientWidth - w) / 2, top: (stage.clientHeight - h) / 2, w, h });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stageRef, width, height]);

  const list = draft || masks;

  useEffect(() => {
    const onKey = (e) => {
      if (sel === null || !masks[sel]) return;
      if (e.target instanceof Element && e.target.closest("input, textarea")) return;
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        onCommit(masks.filter((_, i) => i !== sel));
        setSel(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, masks, onCommit]);

  const point = (e) => {
    const rect = layerRef.current.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const begin = (e, g) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    layerRef.current.setPointerCapture(e.pointerId);
    gesture.current = { ...g, start: point(e) };
  };

  const onLayerDown = (e) => {
    const p = point(e);
    begin(e, { kind: "draw" });
    setDraft([...masks, { x: p.x, y: p.y, w: 0, h: 0 }]);
    setSel(masks.length);
  };

  const onMove = (e) => {
    const g = gesture.current;
    if (!g) return;
    const p = point(e);
    if (g.kind === "draw") {
      setDraft([...masks, fromPoints(g.start, p)]);
    } else if (g.kind === "move") {
      const { orig } = g;
      const x = clamp(orig.x + p.x - g.start.x, 0, 1 - orig.w);
      const y = clamp(orig.y + p.y - g.start.y, 0, 1 - orig.h);
      setDraft(masks.map((m, i) => (i === g.index ? { ...orig, x, y } : m)));
    } else {
      const { orig, corner } = g;
      // The opposite corner stays pinned while this one follows the pointer.
      const fixed = {
        x: corner.includes("w") ? orig.x + orig.w : orig.x,
        y: corner.includes("n") ? orig.y + orig.h : orig.y,
      };
      setDraft(masks.map((m, i) => (i === g.index ? fromPoints(fixed, p) : m)));
    }
  };

  const onUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || !draft) return;
    const next = draft.filter((m) => m.w >= MIN && m.h >= MIN);
    if (next.length < draft.length) setSel(null);
    setDraft(null);
    onCommit(next);
  };

  if (!box) return null;

  return (
    <div
      ref={layerRef}
      className="absolute z-10 cursor-crosshair"
      style={{ left: box.left, top: box.top, width: box.w, height: box.h }}
      onPointerDown={onLayerDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {list.map((m, i) => (
        <div
          key={i}
          className={cn(
            "absolute cursor-move bg-black",
            i === sel ? "outline-2 outline-offset-1 outline-crop" : "outline-1 outline-white/40"
          )}
          style={{
            left: `${m.x * 100}%`,
            top: `${m.y * 100}%`,
            width: `${m.w * 100}%`,
            height: `${m.h * 100}%`,
          }}
          onPointerDown={(e) => {
            setSel(i);
            begin(e, { kind: "move", index: i, orig: m });
          }}
        >
          {i === sel &&
            !draft &&
            CORNERS.map((corner) => (
              <div
                key={corner}
                className={cn(
                  "absolute size-2.5 border border-black bg-crop",
                  corner.includes("n") ? "-top-1.5" : "-bottom-1.5",
                  corner.includes("w") ? "-left-1.5" : "-right-1.5",
                  corner === "nw" || corner === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"
                )}
                onPointerDown={(e) => begin(e, { kind: "resize", index: i, corner, orig: m })}
              />
            ))}
          {i === sel && !draft && (
            <button
              type="button"
              aria-label="Remove box"
              title="Remove box (Delete)"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                onCommit(masks.filter((_, j) => j !== i));
                setSel(null);
              }}
              className="absolute -right-2.5 -top-6 flex size-5 items-center justify-center rounded-full bg-crop text-black shadow"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
