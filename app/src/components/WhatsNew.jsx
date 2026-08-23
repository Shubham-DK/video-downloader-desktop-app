import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { releases } from "@/lib/changelog";
import { cn } from "@/lib/utils";

// Section labels get a subtle colour cue so a skim of the list distinguishes
// what shipped from what was fixed without reading every line.
const SECTION_COLORS = {
  Added: "text-ok",
  Fixed: "text-primary",
};

function sectionColor(title) {
  return SECTION_COLORS[title] || "text-muted-foreground";
}

export default function WhatsNew({ open, onOpenChange, version }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            What's New
            {version ? <Badge variant="secondary">{version}</Badge> : null}
          </DialogTitle>
          <DialogDescription>Everything that's changed in Creator Toolkit.</DialogDescription>
        </DialogHeader>

        {releases.length === 0 ? (
          <p className="text-sm text-muted-foreground">No release notes available.</p>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto pr-1">
            <div className="flex flex-col gap-6">
              {releases.map((release, index) => (
                <div key={`${release.version}-${index}`} className="flex flex-col gap-3">
                  <div className="flex items-baseline gap-2">
                    <h3 className="text-sm font-semibold">{release.version}</h3>
                    {release.date ? (
                      <span className="text-[11px] text-muted-foreground">{release.date}</span>
                    ) : null}
                    {release.version === version ? <Badge>current</Badge> : null}
                  </div>

                  <div className="flex flex-col gap-3">
                    {release.sections.map((section) => (
                      <div key={section.title} className="flex flex-col gap-1">
                        <span
                          className={cn(
                            "text-[11px] font-medium uppercase tracking-wide",
                            sectionColor(section.title),
                          )}
                        >
                          {section.title}
                        </span>
                        <ul className="flex flex-col gap-1 pl-4 text-[13px] text-foreground list-disc marker:text-muted-foreground">
                          {section.items.map((item, itemIndex) => (
                            <li key={itemIndex}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>

                  {index < releases.length - 1 ? <Separator className="mt-3" /> : null}
                </div>
              ))}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button onClick={() => onOpenChange?.(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
