import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Pencil, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function Lightbox({ captures, thumbs, index, onIndexChange, onClose, onReveal, onDelete, onEdit }) {
  const [dims, setDims] = useState(null);
  const activeThumbRef = useRef(null);

  const capture = captures[index];
  const atFirst = index <= 0;
  const atLast = index >= captures.length - 1;

  const goPrev = () => {
    if (!atFirst) onIndexChange(index - 1);
  };
  const goNext = () => {
    if (!atLast) onIndexChange(index + 1);
  };

  // Reset the reported natural size on every index change so a stale
  // dimension from the previous image never flashes before the new one loads.
  useEffect(() => {
    setDims(null);
  }, [index]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          onClose();
          break;
        case "ArrowLeft":
          e.preventDefault();
          goPrev();
          break;
        case "ArrowRight":
          e.preventDefault();
          goNext();
          break;
        case "Home":
          e.preventDefault();
          onIndexChange(0);
          break;
        case "End":
          e.preventDefault();
          onIndexChange(captures.length - 1);
          break;
        default:
          break;
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, captures.length, onClose, onIndexChange]);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [index]);

  if (captures.length === 0 || !capture) return null;

  return (
    // no-drag is required, not cosmetic: this overlay covers the window's
    // titlebar drag region, and Electron lets the OS eat mouse events there —
    // without it the top-bar buttons silently stop responding to clicks.
    <div className="no-drag fixed inset-0 z-50 flex flex-col bg-black/95">
      <div className="flex shrink-0 items-center gap-3 px-4 py-3 text-white">
        <span className="min-w-0 truncate text-sm font-medium">{capture.filename}</span>
        <span className="shrink-0 text-xs text-white/70">
          {index + 1} / {captures.length}
        </span>
        {dims && (
          <span className="shrink-0 text-xs text-white/70">
            {dims.width} × {dims.height}
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {onEdit && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Edit photo"
              title="Edit photo"
              className="text-white hover:bg-white/10 hover:text-white"
              onClick={() => onEdit(capture)}
            >
              <Pencil />
            </Button>
          )}
          {onReveal && (
            <Button
              variant="ghost"
              size="icon"
              className="text-white hover:bg-white/10 hover:text-white"
              onClick={() => onReveal(capture)}
            >
              <ExternalLink />
            </Button>
          )}
          {onDelete && (
            <Button
              variant="ghost"
              size="icon"
              className="text-white hover:bg-white/10 hover:text-white"
              onClick={() => onDelete(capture)}
            >
              <Trash2 />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="text-white hover:bg-white/10 hover:text-white"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
      </div>

      <div
        className="relative flex flex-1 min-h-0 items-center justify-center"
        onClick={(e) => {
          // Only the empty backdrop closes the lightbox; the image and bars
          // are children of this element and shouldn't trigger it.
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {!atFirst && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous"
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft className="size-8" />
          </button>
        )}

        <img
          src={capture.url}
          alt={capture.filename}
          className="max-h-full max-w-full object-contain"
          onLoad={(e) => {
            setDims({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
          }}
        />

        {!atLast && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white"
          >
            <ChevronRight className="size-8" />
          </button>
        )}
      </div>

      <div className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2">
        {captures.map((c, i) => (
          <img
            key={c.filepath}
            ref={i === index ? activeThumbRef : null}
            // Small thumb for the strip; only the main image loads full-res.
            src={thumbs?.[c.filepath] || c.url}
            alt={c.filename}
            loading="lazy"
            onClick={() => onIndexChange(i)}
            className={cn(
              "h-14 shrink-0 cursor-pointer rounded bg-stage object-contain",
              i === index && "ring-2 ring-primary",
            )}
          />
        ))}
      </div>
    </div>
  );
}
