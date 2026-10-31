import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const SCOPES = [
  {
    id: "pending",
    label: "New & keyword-sorted",
    hint: "Sounds with no category yet, or only an offline guess. Recommended.",
  },
  {
    id: "all",
    label: "Everything",
    hint: "Re-sorts every sound except the ones you edited by hand.",
  },
  {
    id: "selected",
    label: "Just the selected sound",
    hint: "Re-sorts only the sound you have open.",
  },
];

const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

export default function ClassifyDialog({
  open,
  onOpenChange,
  config,
  selectedRel,
  onStart,
  onOpenSettings,
}) {
  const [scope, setScope] = useState("pending");
  const [estimate, setEstimate] = useState(null);

  useEffect(() => {
    if (open) setScope(selectedRel ? "selected" : "pending");
  }, [open, selectedRel]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setEstimate(null);
    window.api
      .sfxEstimate({ scope, rels: selectedRel ? [selectedRel] : [] })
      .then((e) => live && setEstimate(e));
    return () => {
      live = false;
    };
  }, [open, scope, selectedRel]);

  const ready =
    config && (config.hasKey || !config.providers.find((p) => p.id === config.provider)?.needsKey);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-tour="sfx-classify-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> Sort with AI
          </DialogTitle>
          <DialogDescription>
            Reads each sound's name, folder and measured audio traits, then files it under an
            industry-standard category with tags and scene suggestions.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          {SCOPES.filter((s) => s.id !== "selected" || selectedRel).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setScope(s.id)}
              className={cn(
                "w-full rounded-md border px-3 py-2 text-left transition-colors",
                scope === s.id ? "border-primary/70 bg-primary/10" : "hover:bg-accent/50"
              )}
            >
              <div className="text-[12.5px] font-semibold">{s.label}</div>
              <div className="text-[11.5px] text-muted-foreground">{s.hint}</div>
            </button>
          ))}
        </div>

        <div className="rounded-md border bg-inset p-3 text-[12px]">
          {!estimate ? (
            <span className="text-muted-foreground">Estimating…</span>
          ) : estimate.count === 0 ? (
            <span className="text-muted-foreground">Nothing to sort in this selection.</span>
          ) : (
            <div className="space-y-0.5">
              <div>
                <b>{estimate.count.toLocaleString()}</b> sound{estimate.count === 1 ? "" : "s"} in{" "}
                {estimate.batches} request
                {estimate.batches === 1 ? "" : "s"}
              </div>
              <div className="text-muted-foreground">
                ≈ {fmt(estimate.inputTokens)} input + {fmt(estimate.outputTokens)} output tokens ·{" "}
                {config?.model}
              </div>
              {estimate.pendingAnalysis > 0 && (
                <div className="text-muted-foreground">
                  {estimate.pendingAnalysis} file{estimate.pendingAnalysis === 1 ? " is" : "s are"}{" "}
                  still being measured and will be skipped this run.
                </div>
              )}
            </div>
          )}
        </div>

        {!ready && (
          <p className="text-xs text-destructive">
            No API key yet.{" "}
            <button type="button" className="underline" onClick={onOpenSettings}>
              Set up your AI provider
            </button>
            .
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!ready || !estimate || estimate.count === 0}
            onClick={() => onStart({ scope, rels: selectedRel ? [selectedRel] : [] })}
          >
            {!estimate ? <Loader2 className="animate-spin" /> : <Sparkles />}
            Sort {estimate ? estimate.count.toLocaleString() : ""} sound
            {estimate?.count === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
