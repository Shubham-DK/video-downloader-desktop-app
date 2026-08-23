import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { runJob } from "@/hooks/useJob";
import { folderOf } from "@/lib/utils";

// One card in the queue for a file picked via "Convert an existing file…".
// Mirrors the original `convert-card-template` flow (pre-React) plus
// download.js: pick file -> pick target format -> convert -> done.
export default function ConvertCard({ picked, getDefaultFolder, registerJob, unregisterJob, onStatus, onRemove }) {
  // Tracks the in-flight job so dismissing the card kills its ffmpeg process.
  const jobIdRef = useRef(null);
  const [error, setError] = useState(null);
  const [retryFn, setRetryFn] = useState(null);

  const [folder, setFolder] = useState("");
  const [filename, setFilename] = useState("");
  const [format, setFormat] = useState("mp4");

  const [showProgress, setShowProgress] = useState(false);
  const [percent, setPercent] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Starting…");

  const [showDone, setShowDone] = useState(false);
  const [doneFile, setDoneFile] = useState("");
  const [donePathDisplay, setDonePathDisplay] = useState("");
  const [doneFilepath, setDoneFilepath] = useState("");

  useEffect(() => {
    const dotIdx = picked.name.lastIndexOf(".");
    setFilename(dotIdx > 0 ? picked.name.slice(0, dotIdx) : picked.name);

    let cancelled = false;
    (async () => {
      const derived = folderOf(picked.path);
      const f = derived || (await getDefaultFolder());
      if (!cancelled) setFolder(f);
    })();
    return () => {
      cancelled = true;
    };
    // Deliberately runs once on mount only: `picked` identifies this card
    // and never changes for its lifetime.
  }, []);

  const handleBrowse = async () => {
    const data = await window.api.browseFolder();
    if (data.folder) setFolder(data.folder);
  };

  const startConvertJob = useCallback(() => {
    const payload = {
      input_path: picked.path,
      format,
      folder: folder.trim(),
      filename: filename.trim(),
    };

    const run = () => {
      setError(null);
      setRetryFn(null);
      setShowDone(false);
      setShowProgress(true);
      setPercent(0);
      setProgressLabel("Starting…");

      runJob({
        callFn: window.api.startConvert,
        payload,
        registerJob,
        unregisterJob,
        onStatus,
        callbacks: {
          onStarted: (id) => {
            jobIdRef.current = id;
          },
          onError: (msg) => {
            setShowProgress(false);
            setError(msg);
            setRetryFn(() => run);
          },
          onProgress: (pct, label) => {
            setPercent(pct);
            setProgressLabel(label);
          },
          onDone: (patch) => {
            jobIdRef.current = null;
            setShowProgress(false);
            setDoneFile(patch.filename);
            setDoneFilepath(patch.filepath || "");
            setDonePathDisplay(patch.filepath || patch.folder || "");
            setShowDone(true);
          },
        },
      });
    };

    run();
  }, [picked, format, folder, filename, registerJob, unregisterJob, onStatus]);

  const showOptions = !showProgress && !showDone;

  const handleDismiss = useCallback(() => {
    if (jobIdRef.current) window.api.cancelJob(jobIdRef.current).catch(() => {});
    jobIdRef.current = null;
    onRemove?.();
  }, [onRemove]);

  return (
    <Card className="relative">
      <button
        type="button"
        aria-label="Remove job"
        title="Remove from queue"
        onClick={handleDismiss}
        className="absolute right-2 top-2 z-10 rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-4" />
      </button>
      <CardContent className="space-y-4">
        {error && (
          <div className="space-y-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <p>{error}</p>
            {retryFn && (
              <Button type="button" size="sm" variant="outline" onClick={retryFn}>
                Retry
              </Button>
            )}
          </div>
        )}

        <div className="min-w-0 space-y-0.5">
          <div className="text-xs text-muted-foreground">Local file</div>
          <div className="truncate text-sm font-medium">{picked.name}</div>
        </div>

        {showOptions && (
          <>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Save to</Label>
                <div className="flex gap-2">
                  <Input value={folder} onChange={(e) => setFolder(e.target.value)} />
                  <Button type="button" variant="outline" onClick={handleBrowse}>
                    Browse…
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>File name</Label>
                <Input value={filename} onChange={(e) => setFilename(e.target.value)} />
              </div>
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label>Convert to</Label>
                <Select value={format} onValueChange={setFormat}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>Video</SelectLabel>
                      <SelectItem value="mp4">MP4</SelectItem>
                      <SelectItem value="mkv">MKV</SelectItem>
                      <SelectItem value="webm">WebM</SelectItem>
                      <SelectItem value="mov">MOV</SelectItem>
                      <SelectItem value="avi">AVI</SelectItem>
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>Audio only</SelectLabel>
                      <SelectItem value="mp3">MP3</SelectItem>
                      <SelectItem value="m4a">M4A</SelectItem>
                      <SelectItem value="wav">WAV</SelectItem>
                      <SelectItem value="flac">FLAC</SelectItem>
                      <SelectItem value="opus">Opus</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <Button type="button" onClick={startConvertJob}>
                Convert
              </Button>
            </div>
          </>
        )}

        {showProgress && (
          <div className="space-y-1.5">
            <Progress value={percent} />
            <div className="text-xs text-muted-foreground">{progressLabel}</div>
          </div>
        )}

        {showDone && (
          <div className="space-y-1.5 text-sm">
            <div>
              Saved as <span className="font-medium">{doneFile}</span>
            </div>
            <div className="truncate text-xs text-muted-foreground">{donePathDisplay}</div>
            <Button type="button" size="sm" variant="outline" onClick={() => window.api.reveal(doneFilepath)}>
              Show in Finder
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
