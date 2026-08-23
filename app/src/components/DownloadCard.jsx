import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runJob } from "@/hooks/useJob";

const VIDEO_FORMAT_OPTIONS = [
  { value: "mp4", label: "MP4" },
  { value: "mkv", label: "MKV" },
  { value: "webm", label: "WebM" },
];
const AUDIO_FORMAT_OPTIONS = [
  { value: "mp3", label: "MP3" },
  { value: "m4a", label: "M4A" },
  { value: "wav", label: "WAV" },
  { value: "flac", label: "FLAC" },
  { value: "opus", label: "Opus" },
];

// One card in the queue for a URL that was submitted via "Check". Mirrors
// the original `download-card-template` flow (pre-React implementation) plus
// download.js: resolve info -> pick quality/format -> download -> done.
export default function DownloadCard({ url, getDefaultFolder, markUsedFolder, registerJob, unregisterJob, onStatus, onRemove }) {
  // Tracks the in-flight job so dismissing the card can kill its child process
  // instead of leaving yt-dlp running with nothing listening.
  const jobIdRef = useRef(null);
  const [error, setError] = useState(null);
  const [retryFn, setRetryFn] = useState(null);

  const [info, setInfo] = useState(null);
  const [folder, setFolder] = useState("");
  const [filename, setFilename] = useState("");

  const [selectedChoice, setSelectedChoice] = useState(null);
  const [format, setFormat] = useState("mp4");

  const [showProgress, setShowProgress] = useState(false);
  const [percent, setPercent] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Starting…");

  const [showDone, setShowDone] = useState(false);
  const [doneFile, setDoneFile] = useState("");
  const [donePathDisplay, setDonePathDisplay] = useState("");
  const [doneFilepath, setDoneFilepath] = useState("");

  const checkInfo = useCallback(async () => {
    setError(null);
    setRetryFn(null);
    try {
      const data = await window.api.fetchInfo(url);
      if (data.error) {
        setError(data.error);
        setRetryFn(() => checkInfo);
        return;
      }
      setInfo(data);
      setFilename(data.suggested_filename || "");
      setFormat("mp4");
    } catch (e) {
      setError("Something went wrong.");
      setRetryFn(() => checkInfo);
    }
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const f = await getDefaultFolder();
      if (!cancelled) setFolder(f);
    })();
    checkInfo();
    return () => {
      cancelled = true;
    };
    // Deliberately runs once on mount only: `checkInfo` is derived from the
    // `url` prop, which is fixed for the lifetime of this card.
  }, []);

  const handleBrowse = async () => {
    const data = await window.api.browseFolder();
    if (data.folder) {
      setFolder(data.folder);
      markUsedFolder(data.folder);
    }
  };

  const handlePillClick = (value) => {
    setSelectedChoice(value);
    setFormat(value === "audio" ? "mp3" : "mp4");
  };

  const startDownloadJob = useCallback(() => {
    const payload = {
      url,
      choice: selectedChoice,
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
        callFn: window.api.startDownload,
        payload,
        registerJob,
        unregisterJob,
        onStatus,
        callbacks: {
          onStarted: (id) => {
            jobIdRef.current = id;
          },
          onError: (msg) => {
            jobIdRef.current = null;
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
  }, [url, selectedChoice, format, folder, filename, registerJob, unregisterJob, onStatus]);

  const choices = info
    ? [
        { label: "Best available", value: "best" },
        // `label`/`tag` are the site's own quality tier; `value` stays the real
        // pixel height so the format selector still filters exactly.
        ...(info.resolutions || []).map((r) =>
          typeof r === "number"
            ? { label: `${r}p`, value: String(r) }
            : { label: r.label, tag: r.tag, value: String(r.height) }
        ),
        ...(info.has_audio_only ? [{ label: "Audio only (mp3)", value: "audio" }] : []),
      ]
    : [];
  const formatOptions = selectedChoice === "audio" ? AUDIO_FORMAT_OPTIONS : VIDEO_FORMAT_OPTIONS;
  const showOptions = Boolean(info) && !showProgress && !showDone;
  // Cancelling first stops the child process; without it the card would vanish
  // while yt-dlp/ffmpeg kept writing to disk.
  const handleDismiss = useCallback(() => {
    if (jobIdRef.current) window.api.cancelJob(jobIdRef.current).catch(() => {});
    jobIdRef.current = null;
    onRemove?.();
  }, [onRemove]);

  const showSaveTo = Boolean(info) && !showProgress && !showDone;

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

        {info && (
          <div className="flex gap-3">
            {info.thumbnail && (
              <img
                src={info.thumbnail}
                alt=""
                className="h-16 w-28 shrink-0 rounded-md bg-muted object-cover"
              />
            )}
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs text-muted-foreground">{info.site || "Detected"}</div>
              <div className="truncate text-sm font-medium">{info.title || "Untitled"}</div>
              <div className="truncate text-xs text-muted-foreground">{info.uploader || ""}</div>
            </div>
          </div>
        )}

        {showSaveTo && (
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
        )}

        {showOptions && (
          <div className="space-y-2">
            <Label>Quality</Label>
            <div className="flex flex-wrap gap-2">
              {choices.map((c) => (
                <Button
                  key={c.value}
                  type="button"
                  size="sm"
                  variant={selectedChoice === c.value ? "default" : "outline"}
                  onClick={() => handlePillClick(c.value)}
                >
                  {c.label}
                  {c.tag && (
                    <span className="ml-0.5 self-start text-[9px] font-bold leading-none opacity-70">
                      {c.tag}
                    </span>
                  )}
                </Button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label>Format</Label>
                <Select value={format} onValueChange={setFormat}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {formatOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="button" onClick={startDownloadJob} disabled={!selectedChoice}>
                Download
              </Button>
            </div>
          </div>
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
