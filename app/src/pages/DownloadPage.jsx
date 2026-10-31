import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardPaste, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import ConvertCard from "@/components/ConvertCard";
import DownloadCard from "@/components/DownloadCard";
import { useJobRegistry } from "@/hooks/useJob";

let jobSeq = 0;
const nextJobId = () => `job-${++jobSeq}`;

// Port of the pre-React download page and its <template> markup.
// A "New Job" card submits a URL or opens the
// file picker to add a job to the "Queue" card; each queued job is its own
// self-contained DownloadCard/ConvertCard that resolves info, lets the user
// pick options, then runs and reports progress.
export default function DownloadPage({ onStatus = () => {}, registerMenu = () => {} }) {
  const [url, setUrl] = useState("");
  const urlInputRef = useRef(null);
  const [jobs, setJobs] = useState([]);
  const { registerJob, unregisterJob } = useJobRegistry();

  // Mirrors the legacy module-level `lastUsedFolder` cache: the first
  // resolved default folder is reused by every subsequently added card, and
  // is only overwritten when a download card's own Browse… picks a new one.
  const lastUsedFolderRef = useRef(null);
  const getDefaultFolder = useCallback(async () => {
    if (lastUsedFolderRef.current) return lastUsedFolderRef.current;
    try {
      lastUsedFolderRef.current = await window.api.getDefaultFolder();
    } catch (e) {
      lastUsedFolderRef.current = "";
    }
    return lastUsedFolderRef.current;
  }, []);
  const markUsedFolder = useCallback((folder) => {
    lastUsedFolderRef.current = folder;
  }, []);

  const addJob = useCallback((job) => {
    setJobs((prev) => [{ id: nextJobId(), ...job }, ...prev]);
  }, []);

  // The card cancels its own child process before calling this, so dropping it
  // from the list here is all that's left.
  const removeJob = useCallback((id) => {
    setJobs((prev) => prev.filter((job) => job.id !== id));
  }, []);

  const handleClear = useCallback(() => {
    setUrl("");
    urlInputRef.current?.focus();
  }, []);

  // Pulls from the system clipboard via the main process, then hands focus back
  // so the user can hit Enter straight away.
  const handlePaste = useCallback(async () => {
    try {
      const text = await window.api.readClipboard();
      if (text && text.trim()) setUrl(text.trim());
    } catch {
      /* clipboard unavailable; the field is still typeable */
    }
    urlInputRef.current?.focus();
  }, []);

  const handleCheck = useCallback(() => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setUrl("");
    addJob({ kind: "download", url: trimmed });
  }, [url, addJob]);

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleCheck();
  };

  const handleConvertFile = useCallback(async () => {
    let picked;
    try {
      picked = await window.api.browseFile();
    } catch (e) {
      return;
    }
    if (!picked || picked.cancelled || !picked.path) return;
    addJob({ kind: "convert", picked });
  }, [addJob]);

  useEffect(() => {
    registerMenu({ "convert-file": handleConvertFile });
  }, [registerMenu, handleConvertFile]);

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-4 p-4">
      <Card>
        <CardHeader>
          <CardTitle>New Job</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5" data-tour="dl-url">
            <Label htmlFor="download-url">Video or post URL</Label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Input
                  ref={urlInputRef}
                  id="download-url"
                  type="text"
                  placeholder="https://…"
                  autoFocus
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={handleKeyDown}
                  className={url ? "pr-9" : undefined}
                />
                {url && (
                  <button
                    type="button"
                    aria-label="Clear URL"
                    title="Clear"
                    onClick={handleClear}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
              <Button type="button" variant="outline" onClick={handlePaste} title="Paste from clipboard">
                <ClipboardPaste />
                Paste
              </Button>
              <Button type="button" onClick={handleCheck}>
                Check
              </Button>
            </div>
          </div>
          <Separator />
          <div className="flex items-center justify-between gap-3" data-tour="dl-convert">
            <span className="text-sm text-muted-foreground">Already have a file on disk?</span>
            <Button type="button" variant="outline" onClick={handleConvertFile}>
              Convert an existing file…
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="min-h-0 flex-1" data-tour="dl-queue">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Queue</CardTitle>
            <Badge variant="secondary">{jobs.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-y-auto">
          {jobs.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
              <div className="text-sm font-medium">Nothing queued</div>
              <div className="text-xs text-muted-foreground">
                Paste a link above and hit Check. Jobs run in parallel.
              </div>
            </div>
          ) : (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(340px,1fr))] items-start">
              {jobs.map((job) =>
                job.kind === "download" ? (
                  <DownloadCard
                    key={job.id}
                    url={job.url}
                    getDefaultFolder={getDefaultFolder}
                    markUsedFolder={markUsedFolder}
                    registerJob={registerJob}
                    unregisterJob={unregisterJob}
                    onStatus={onStatus}
                    onRemove={() => removeJob(job.id)}
                  />
                ) : (
                  <ConvertCard
                    key={job.id}
                    picked={job.picked}
                    getDefaultFolder={getDefaultFolder}
                    registerJob={registerJob}
                    unregisterJob={unregisterJob}
                    onStatus={onStatus}
                    onRemove={() => removeJob(job.id)}
                  />
                )
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
