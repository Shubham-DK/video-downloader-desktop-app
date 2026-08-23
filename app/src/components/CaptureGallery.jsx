import { ArrowLeft, ExternalLink, ImageIcon, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// "..._HH-MM-SS-mmm.png" -> "H:MM:SS.mmm"; returns null when the filename
// doesn't carry a timecode so callers can just omit the line.
function timecodeFromFilename(filename) {
  const match = filename.match(/(\d{2})-(\d{2})-(\d{2})-(\d{3})(?:\.[^.]*)?$/);
  if (!match) return null;
  const [, hh, mm, ss, ms] = match;
  const h = Number(hh);
  return `${h}:${mm}:${ss}.${ms}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function CaptureGallery({
  captures,
  videoName,
  onBack,
  onReveal,
  onDelete,
  thumbSize,
  onThumbSizeChange,
  onOpen,
  thumbs,
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b bg-panel-head px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          Back to Frame Grabber
        </Button>

        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-sm font-semibold">Captures</h2>
          <Badge variant="secondary">{captures.length}</Badge>
          {videoName && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{videoName}</span>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ImageIcon className="size-3.5 text-muted-foreground" />
          <input
            type="range"
            min={120}
            max={420}
            step={20}
            value={thumbSize}
            onChange={(e) => onThumbSizeChange(Number(e.target.value))}
            className={cn(
              "h-1 w-36 cursor-pointer appearance-none rounded-full bg-border",
              "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary",
            )}
          />
          <ImageIcon className="size-5 text-muted-foreground" />
        </div>
      </div>

      {captures.length === 0 ? (
        <div className="flex flex-1 min-h-0 flex-col items-center justify-center gap-1 text-center">
          <p className="text-sm font-medium text-foreground">No captures yet</p>
          <p className="text-xs text-muted-foreground">
            Frames you capture will collect here.
          </p>
        </div>
      ) : (
        <div
          // auto-rows-max + content-start: without them the grid divides its
          // fixed height evenly across rows and clips every tile.
          className="grid flex-1 min-h-0 auto-rows-max content-start gap-3 overflow-y-auto p-4"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbSize}px, 1fr))` }}
        >
          {captures.map((capture, index) => {
            const timecode = timecodeFromFilename(capture.filename);
            return (
              <div
                key={capture.filepath}
                role="button"
                tabIndex={0}
                onClick={() => onOpen(index)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(index);
                  }
                }}
                className="group relative flex flex-col overflow-hidden rounded-lg border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {/* Explicit height, not aspect-video: an aspect-ratio box
                    derives its height from its width, which the grid doesn't
                    know while sizing rows, so the tiles collapsed to a band. */}
                <div
                  className="w-full shrink-0 overflow-hidden bg-stage"
                  style={{ height: Math.round((thumbSize * 9) / 16) }}
                >
                  {thumbs?.[capture.filepath] ? (
                    <img
                      src={thumbs[capture.filepath]}
                      alt={capture.filename}
                      loading="lazy"
                      decoding="async"
                      className="size-full object-contain"
                    />
                  ) : (
                    <div className="size-full animate-pulse bg-muted/20" />
                  )}
                </div>

                <div className="flex flex-col gap-0.5 px-2 py-1.5">
                  <span className="truncate text-xs font-medium">{capture.filename}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {formatBytes(capture.size)}
                    {timecode ? ` • ${timecode}` : ""}
                  </span>
                </div>

                <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="secondary"
                        size="icon"
                        className="size-7"
                        onClick={(e) => {
                          // Don't let the reveal click also open the lightbox.
                          e.stopPropagation();
                          onReveal(capture);
                        }}
                      >
                        <ExternalLink />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Show in Finder</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="destructive"
                        size="icon"
                        className="size-7"
                        onClick={(e) => {
                          // Don't let the delete click also open the lightbox.
                          e.stopPropagation();
                          onDelete(capture);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Move to Trash</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
