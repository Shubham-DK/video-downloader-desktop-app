import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  FileText,
  FolderSearch,
  GripVertical,
  Pause,
  Play,
  Repeat,
  ShieldCheck,
  Star,
  Volume2,
} from "lucide-react";
import Waveform from "@/components/Waveform.jsx";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CATEGORIES,
  GROUPS,
  MOODS,
  SCENES,
  LICENSE,
  LICENSE_ORDER,
  UCS_VERSION,
  categoryOf,
  confidenceLabel,
  formatBytes,
  formatDuration,
  licenseOf,
  subOf,
  subsOf,
  titleCase,
} from "@/lib/sfx";
import { cn } from "@/lib/utils";

const NONE = "__none__";

// Same small-caps field label the Frame Grabber inspector uses.
function FieldLabel({ className, ...props }) {
  return (
    <Label
      className={cn(
        "text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground",
        className
      )}
      {...props}
    />
  );
}

function Stat({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b py-1.5 last:border-b-0">
      <dt className="text-[11.5px] text-muted-foreground">{label}</dt>
      <dd className="font-mono text-[11.5px]">{value ?? "—"}</dd>
    </div>
  );
}

function Chip({ active, children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
        active
          ? "border-primary/70 bg-primary/15 text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}

export default function SfxDetail({
  row,
  playing,
  progress,
  loop,
  volume,
  onTogglePlay,
  onSeek,
  onToggleLoop,
  onVolume,
  onUpdate,
  onReveal,
}) {
  const cls = row?.cls || null;
  const [tags, setTags] = useState("");
  const [desc, setDesc] = useState("");
  const [note, setNote] = useState("");
  const [credit, setCredit] = useState("");
  const [copied, setCopied] = useState(false);

  // Reset the text fields whenever a different sound (or a fresh AI result)
  // lands, so edits never leak from one sound onto the next.
  useEffect(() => {
    setTags((cls?.tags || []).join(", "));
    setDesc(cls?.desc || "");
    setNote(row?.note || "");
    setCredit(row?.lic?.attribution || "");
  }, [row?.lic?.attribution, row?.rel, cls?.src, cls?.category, cls?.tags, cls?.desc, row?.note]);

  if (!row) {
    return (
      <Card className="gap-0 py-0" data-tour="sfx-detail">
        <CardHeader className="flex min-h-9.5 items-center border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
          <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
            Sound
          </CardTitle>
        </CardHeader>
        <CardContent className="p-5 text-center text-xs text-muted-foreground">
          Select a sound to audition it, see its waveform, and edit how it's filed.
        </CardContent>
      </Card>
    );
  }

  const a = row.a || {};
  const cat = categoryOf(cls?.category);
  const patchCls = (p) => onUpdate({ cls: p });
  const licStatus = licenseOf(row);

  const commitTags = () => {
    const next = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (next.join("|") !== (cls?.tags || []).join("|")) patchCls({ tags: next });
  };

  const toggleScene = (scene) => {
    const cur = cls?.scenes || [];
    patchCls({ scenes: cur.includes(scene) ? cur.filter((s) => s !== scene) : [...cur, scene] });
  };

  // Scenes the AI invented stay visible (and removable) next to the preset list.
  const customScenes = (cls?.scenes || []).filter((s) => !SCENES.includes(s));

  return (
    <Card className="gap-0 overflow-hidden py-0" data-tour="sfx-detail">
      <CardHeader className="flex min-h-9.5 items-center gap-2 border-b bg-panel-head px-3.5 py-2 [.border-b]:pb-2">
        <CardTitle className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
          Sound
        </CardTitle>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-6"
          onClick={() => onUpdate({ fav: !row.fav })}
          title="Favourite (F)"
        >
          <Star className={cn("size-3.5", row.fav && "fill-crop text-crop")} />
        </Button>
      </CardHeader>

      <CardContent className="space-y-3.5 p-3.5">
        <div>
          <div className="break-all text-[13px] font-semibold leading-snug">{row.name}</div>
          {row.folder && (
            <div className="truncate text-[11px] text-muted-foreground">{row.folder}</div>
          )}
        </div>

        <div className="rounded-md border bg-stage p-2" data-tour="sfx-waveform">
          <Waveform
            data={row.w}
            progress={playing || progress > 0 ? progress : null}
            onSeek={onSeek}
            height={64}
            active
          />
          <div className="mt-2 flex items-center gap-1.5">
            <Button
              size="icon"
              className="size-8"
              onClick={onTogglePlay}
              title="Play / pause (Space)"
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Button
              variant={loop ? "secondary" : "ghost"}
              size="icon"
              className={cn("size-8", loop && "text-primary")}
              onClick={onToggleLoop}
              title="Loop (L)"
            >
              <Repeat className="size-4" />
            </Button>
            <Volume2 className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(e) => onVolume(Number(e.target.value))}
              className="h-1 min-w-0 flex-1 accent-primary"
              aria-label="Volume"
            />
          </div>
        </div>

        <div
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            window.api.sfxStartDrag(row.path);
          }}
          data-tour="sfx-drag"
          title="Drag this into Premiere, Resolve, Final Cut — or any folder"
          className="flex cursor-grab items-center gap-2 rounded-md border border-dashed px-2.5 py-2 text-[12px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" />
          Drag into your editor
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-6"
            onClick={onReveal}
            title="Reveal in Finder"
            draggable={false}
          >
            <FolderSearch className="size-3.5" />
          </Button>
        </div>

        <div className="space-y-3" data-tour="sfx-classify-form">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              Filing
            </span>
            {cls && (
              <Badge variant="outline" className="text-[10px]">
                {confidenceLabel(cls)}
              </Badge>
            )}
          </div>

          <div className="space-y-1.5">
            <FieldLabel>Category</FieldLabel>
            <Select
              value={cls?.category || NONE}
              onValueChange={(v) => patchCls({ category: v === NONE ? null : v })}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Unsorted" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Unsorted</SelectItem>
                {GROUPS.map((g) => (
                  <SelectGroup key={g.id}>
                    <SelectLabel>{g.label}</SelectLabel>
                    {CATEGORIES.filter((c) => c.group === g.id).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <FieldLabel>Subcategory</FieldLabel>
              <Select
                value={cls?.sub || NONE}
                disabled={!cat}
                onValueChange={(v) => patchCls({ sub: v === NONE ? "" : v })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>—</SelectItem>
                  {subsOf(cls?.category).map((x) => (
                    <SelectItem key={x.id} value={x.n}>
                      {titleCase(x.n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Mood</FieldLabel>
              <Select
                value={cls?.mood || NONE}
                onValueChange={(v) => patchCls({ mood: v === NONE ? null : v })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>—</SelectItem>
                  {MOODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {cat && (
            <p className="-mt-1 text-[10.5px] leading-snug text-muted-foreground">
              <span className="font-mono">
                UCS {UCS_VERSION} · {cls.catId || "—"}
              </span>
              {subOf(cls.category, cls.sub)?.x ? ` — ${subOf(cls.category, cls.sub).x}` : ""}
            </p>
          )}

          <div className="space-y-1.5">
            <FieldLabel htmlFor="sfx-tags">Tags</FieldLabel>
            <Input
              id="sfx-tags"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              onBlur={commitTags}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              placeholder="comma, separated, keywords"
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel>Good for</FieldLabel>
            <div className="flex flex-wrap gap-1">
              {[...SCENES, ...customScenes].map((s) => (
                <Chip
                  key={s}
                  active={(cls?.scenes || []).includes(s)}
                  onClick={() => toggleScene(s)}
                >
                  {s}
                </Chip>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="sfx-desc">Description</FieldLabel>
            <Input
              id="sfx-desc"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              onBlur={() => desc !== (cls?.desc || "") && patchCls({ desc })}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              placeholder="What it sounds like"
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="sfx-note">Private note</FieldLabel>
            <textarea
              id="sfx-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => note !== (row.note || "") && onUpdate({ note })}
              placeholder="Used in the Bali vlog…"
              className="w-full resize-none rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
            />
          </div>
        </div>

        <div className="space-y-2.5" data-tour="sfx-license">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-muted-foreground">
              <ShieldCheck className="size-3.5" /> License
            </span>
            <Badge variant="outline" className={cn("max-w-[60%] truncate text-[10px]", LICENSE[licStatus].tone)}>
              {LICENSE[licStatus].label}
              {row.lic?.kind ? ` · ${row.lic.kind}` : ""}
            </Badge>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            {row.lic?.src === "user" ? "Set by you." : LICENSE[licStatus].hint}
          </p>

          {(row.lic?.evidence || []).length > 0 && (
            <ul className="space-y-1 rounded-md border bg-inset p-2 text-[11px] leading-snug">
              {row.lic.evidence.map((ev, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <FileText className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 break-words">{ev.text}</span>
                  {ev.file && !/^https?:/.test(ev.file) && (
                    <button
                      type="button"
                      className="shrink-0 text-primary hover:underline"
                      onClick={() => window.api.reveal(ev.file)}
                    >
                      Show
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-1.5">
            <FieldLabel>Mark as</FieldLabel>
            <Select value={licStatus} onValueChange={(v) => onUpdate({ lic: { status: v } })}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LICENSE_ORDER.map((id) => (
                  <SelectItem key={id} value={id}>
                    {LICENSE[id].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="sfx-credit">Credit line</FieldLabel>
            <div className="flex gap-1.5">
              <Input
                id="sfx-credit"
                value={credit}
                onChange={(e) => setCredit(e.target.value)}
                onBlur={() =>
                  credit !== (row.lic?.attribution || "") &&
                  onUpdate({ lic: { attribution: credit } })
                }
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                placeholder="“Door slam” by Jane — link or licence"
              />
              <Button
                variant="outline"
                size="icon"
                disabled={!credit}
                title="Copy credit line"
                onClick={() => {
                  window.api.writeClipboard(credit);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                }}
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            </div>
          </div>
          <p className="text-[10.5px] leading-snug text-muted-foreground">
            This is evidence found in your files, not legal advice. When it matters, check the
            source's own terms.
          </p>
        </div>

        <dl>
          <Stat label="Length" value={formatDuration(a.dur)} />
          <Stat
            label="Format"
            value={[
              a.codec,
              a.sr && `${a.sr / 1000} kHz`,
              a.ch && (a.ch === 1 ? "mono" : a.ch === 2 ? "stereo" : `${a.ch} ch`),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <Stat label="Peak" value={a.peakDb != null ? `${a.peakDb} dBFS` : null} />
          <Stat label="Shape" value={a.shape} />
          <Stat label="Size" value={formatBytes(row.size)} />
        </dl>
      </CardContent>
    </Card>
  );
}
