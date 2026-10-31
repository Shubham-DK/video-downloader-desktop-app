import { useEffect, useMemo, useRef } from "react";
import { decodeWave } from "@/lib/sfx";
import { cn } from "@/lib/utils";

// Draws the 160-bin waveform thumbnail the main process stores per file. The
// canvas is sized from its CSS box so it stays sharp on retina displays.
export default function Waveform({
  data,
  progress = null,
  active = false,
  className,
  onSeek,
  height = 28,
}) {
  const canvasRef = useRef(null);
  const bins = useMemo(() => decodeWave(data), [data]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!bins) return;

      const style = getComputedStyle(canvas);
      const base = style.getPropertyValue("--wave-base").trim() || "#888";
      const lit = style.getPropertyValue("--wave-lit").trim() || "#4af";
      const step = w / bins.length;
      const barW = Math.max(1, step - 1);
      const mid = h / 2;
      const split = progress == null ? -1 : progress * w;
      for (let i = 0; i < bins.length; i += 1) {
        // sqrt keeps quiet tails visible without flattening the peaks.
        const amp = Math.max(0.04, Math.sqrt(bins[i] / 255));
        const bh = Math.max(1.5, amp * (h - 2));
        const x = i * step;
        ctx.fillStyle = x < split ? lit : base;
        ctx.fillRect(x, mid - bh / 2, barW, bh);
      }
      if (split >= 0) {
        ctx.fillStyle = lit;
        ctx.fillRect(Math.min(w - 1, split), 0, 1.5, h);
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [bins, progress]);

  const handleClick = (e) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onSeek(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{ height }}
      className={cn(
        "block w-full [--wave-base:color-mix(in_oklch,var(--muted-foreground)_55%,transparent)] [--wave-lit:var(--primary)]",
        active && "[--wave-base:color-mix(in_oklch,var(--primary)_55%,transparent)]",
        onSeek && "cursor-pointer",
        className
      )}
    />
  );
}
