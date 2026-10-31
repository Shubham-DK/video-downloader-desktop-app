import { useState } from "react";
import { Check, Loader2, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Opt-in: embeds the sorting (category, UCS CatID, tags, scenes) into the audio
// files themselves so editors and sound-library apps can read it.
export default function WriteTagsDialog({ open, onOpenChange, selectedRow, sortedCount }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const run = async (rels) => {
    setBusy(true);
    setResult(null);
    const res = await window.api.sfxWriteTags(rels);
    setBusy(false);
    setResult(res);
  };

  const close = (v) => {
    if (busy) return;
    if (!v) setResult(null);
    onOpenChange(v);
  };

  const canSelected = !!selectedRow?.cls?.category;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] max-w-md overflow-y-auto" data-tour="sfx-tags-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Tags className="size-4" /> Write tags into files
          </DialogTitle>
          <DialogDescription>
            Embeds each sound's category, UCS CatID, tags and “good for” scenes into the file's own metadata.
          </DialogDescription>
        </DialogHeader>

        <ul className="list-disc space-y-1.5 pl-5 text-[12px] leading-snug text-muted-foreground">
          <li>
            Written as standard fields: <b>Genre</b> (category / subcategory), <b>Comment</b> (UCS CatID, tags, scenes,
            description) and <b>Keywords</b>. WAV files also get the BWF <b>Description</b> that Premiere and Resolve read.
          </li>
          <li>
            Your audio is not re-encoded. Each file is rewritten beside itself, checked, then swapped in. A comment you
            wrote yourself is kept.
          </li>
          <li>
            This <b>modifies your files in place</b>. Back the folder up first if the originals matter. Only sorted sounds
            are written, and running it again replaces the previous tags instead of adding more.
          </li>
        </ul>

        {result && (
          <div className="rounded-md border bg-inset p-2.5 text-[12px]">
            {result.error ? (
              <span className="text-destructive">{result.error}</span>
            ) : (
              <>
                <p className="flex items-center gap-1.5 text-ok">
                  <Check className="size-3.5" /> Wrote tags to {result.written} of {result.total} sounds.
                </p>
                {result.failed?.length > 0 && (
                  <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto text-destructive">
                    {result.failed.slice(0, 8).map((f) => (
                      <li key={f.rel} className="break-words">
                        {f.rel.split("/").pop()}: {f.reason}
                      </li>
                    ))}
                    {result.failed.length > 8 && <li>…and {result.failed.length - 8} more.</li>}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" disabled={busy || !canSelected} onClick={() => run([selectedRow.rel])}>
            {busy && <Loader2 className="animate-spin" />}
            Just this sound
          </Button>
          <Button disabled={busy || !sortedCount} onClick={() => run([])}>
            {busy && <Loader2 className="animate-spin" />}
            All {sortedCount.toLocaleString()} sorted sounds
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
