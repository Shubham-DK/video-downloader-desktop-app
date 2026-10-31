import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, CircleHelp, Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TOURS, TOUR_ORDER } from "@/lib/tours";
import { cn } from "@/lib/utils";

const PAD = 6;
const GAP = 14;
const MARGIN = 12;
const CARD_W = 340;

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

// Tries the preferred side first, then the others, and falls back to a spot
// along the bottom edge when the target is too big to sit beside.
function placeCard(rect, size, vw, vh, preferred) {
  const order = [preferred, "right", "left", "bottom", "top"].filter(
    (v, i, a) => v && a.indexOf(v) === i
  );
  for (const side of order) {
    let left;
    let top;
    if (side === "right") {
      left = rect.right + PAD + GAP;
      top = rect.top + rect.height / 2 - size.h / 2;
    } else if (side === "left") {
      left = rect.left - PAD - GAP - size.w;
      top = rect.top + rect.height / 2 - size.h / 2;
    } else if (side === "bottom") {
      left = rect.left + rect.width / 2 - size.w / 2;
      top = rect.bottom + PAD + GAP;
    } else {
      left = rect.left + rect.width / 2 - size.w / 2;
      top = rect.top - PAD - GAP - size.h;
    }
    const fits =
      left >= MARGIN &&
      top >= MARGIN &&
      left + size.w <= vw - MARGIN &&
      top + size.h <= vh - MARGIN;
    if (fits) return { left, top };
    // Sideways placements may only be off-axis; nudge before giving up.
    if (side === "right" || side === "left") {
      if (left >= MARGIN && left + size.w <= vw - MARGIN)
        return { left, top: clamp(top, MARGIN, vh - size.h - MARGIN) };
    } else if (top >= MARGIN && top + size.h <= vh - MARGIN) {
      return { left: clamp(left, MARGIN, vw - size.w - MARGIN), top };
    }
  }
  return { left: clamp(vw / 2 - size.w / 2, MARGIN, vw), top: Math.max(MARGIN, vh - size.h - 28) };
}

function measure(selector) {
  if (!selector) return null;
  const el = document.querySelector(`[data-tour="${selector}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

export default function Tour({ tour, onClose, onNavigate }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const [size, setSize] = useState({ w: CARD_W, h: 190 });
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  const cardRef = useRef(null);
  const steps = tour ? tour.steps : [];
  const step = steps[index];

  // A new tour always starts from its first step.
  useEffect(() => {
    setIndex(0);
    setRect(null);
  }, [tour]);

  // Switch page, then wait a beat for it to lay out before measuring.
  useEffect(() => {
    if (!step) return undefined;
    if (step.page) onNavigate(step.page);
    const place = () => {
      const el = step.target && document.querySelector(`[data-tour="${step.target}"]`);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      setRect(measure(step.target));
    };
    const t1 = setTimeout(place, 90);
    // Content can settle late (a page revealing, fonts loading), so re-measure.
    const t2 = setTimeout(place, 350);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [step, onNavigate]);

  useEffect(() => {
    if (!tour) return undefined;
    const update = () => {
      setVp({ w: window.innerWidth, h: window.innerHeight });
      if (step) setRect(measure(step.target));
    };
    window.addEventListener("resize", update);
    const interval = setInterval(update, 500);
    return () => {
      window.removeEventListener("resize", update);
      clearInterval(interval);
    };
  }, [tour, step]);

  useLayoutEffect(() => {
    if (!cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    setSize((cur) =>
      Math.abs(cur.h - r.height) > 1 || Math.abs(cur.w - r.width) > 1
        ? { w: r.width, h: r.height }
        : cur
    );
  }, [index, tour]);

  const finish = useCallback(
    (completed) => {
      onClose(tour.id, completed);
    },
    [onClose, tour]
  );

  const next = useCallback(() => {
    if (index >= steps.length - 1) finish(true);
    else setIndex(index + 1);
  }, [index, steps.length, finish]);

  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // Capture phase and stopImmediatePropagation: the pages bind arrow keys and
  // Space themselves, and those must not fire while a tour is driving.
  useEffect(() => {
    if (!tour) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
      else if (e.key === "ArrowRight" || e.key === "Enter") next();
      else if (e.key === "ArrowLeft") back();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [tour, next, back, finish]);

  if (!tour || !step) return null;

  const last = index === steps.length - 1;
  const pos = rect
    ? placeCard(rect, size, vp.w, vp.h, step.placement)
    : {
        left: Math.max(MARGIN, vp.w / 2 - size.w / 2),
        top: Math.max(MARGIN, vp.h / 2 - size.h / 2),
      };

  return createPortal(
    <div className="fixed inset-0 z-[300]" role="dialog" aria-label={`${tour.title} tour`}>
      {/* Swallows clicks so nothing underneath is triggered mid-tour. */}
      <div className="absolute inset-0" />
      {rect ? (
        <div
          className="pointer-events-none absolute rounded-lg ring-2 ring-primary transition-all duration-200 ease-out"
          style={{
            left: rect.left - PAD,
            top: rect.top - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgba(4, 6, 12, 0.66)",
          }}
        />
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-[rgba(4,6,12,0.66)]" />
      )}

      <div
        ref={cardRef}
        className="absolute rounded-xl border bg-popover p-4 text-popover-foreground shadow-2xl transition-[left,top] duration-200 ease-out"
        style={{ width: CARD_W, left: pos.left, top: pos.top }}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-primary">
            {tour.title}
          </span>
          <span className="font-mono text-[10.5px] text-muted-foreground">
            {index + 1} / {steps.length}
          </span>
        </div>
        <h3 className="text-[14px] font-semibold leading-snug">{step.title}</h3>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">{step.body}</p>

        <div className="mt-3.5 flex items-center gap-1.5">
          <div className="flex flex-1 gap-1">
            {steps.map((s, i) => (
              <span
                key={i}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors",
                  i <= index ? "bg-primary" : "bg-border"
                )}
              />
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto text-muted-foreground"
            onClick={() => finish(false)}
          >
            Skip
          </Button>
          {index > 0 && (
            <Button variant="outline" size="sm" onClick={back}>
              Back
            </Button>
          )}
          <Button size="sm" onClick={next} autoFocus>
            {last ? "Done" : "Next"}
            {!last && <ChevronRight />}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Lists every tour so any of them can be replayed on demand.
export function TourPicker({ open, onOpenChange, onStart }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Compass className="size-4 text-primary" /> Guided tours
          </DialogTitle>
          <DialogDescription>
            Short walkthroughs of the app. Replay any of them whenever you like.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          {TOUR_ORDER.map((id) => {
            const t = TOURS[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onStart(id)}
                className="group flex items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors hover:border-primary/60 hover:bg-primary/5"
              >
                <CircleHelp className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold">{t.title}</span>
                  <span className="block text-[11.5px] text-muted-foreground">
                    {t.blurb} · {t.steps.length} steps
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
