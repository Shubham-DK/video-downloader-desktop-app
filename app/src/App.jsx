import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aperture, AudioLines, CircleHelp, Download, Film, ImageDown, Monitor, Moon, PanelLeftClose, PanelLeftOpen, ScanFace, Sun, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import Tour, { TourPicker } from "@/components/Tour.jsx";
import WhatsNew from "@/components/WhatsNew.jsx";
import DownloadPage from "@/pages/DownloadPage.jsx";
import FramesPage from "@/pages/FramesPage.jsx";
import ImagesPage from "@/pages/ImagesPage.jsx";
import SfxPage from "@/pages/SfxPage.jsx";
import TrackingPage from "@/pages/TrackingPage.jsx";
import { PAGE_TOUR, TOURS } from "@/lib/tours";
import { cn } from "@/lib/utils";

// Adding a feature means adding one entry here plus its page component.
const PAGES = [
  { id: "download", label: "Download & Convert", icon: Download },
  { id: "frames", label: "Frame Grabber", icon: Film },
  { id: "sfx", label: "Sound Library", icon: AudioLines },
  { id: "images", label: "Image Compressor", icon: ImageDown },
  { id: "tracking", label: "Tracking Overlays", icon: ScanFace },
];

const THEMES = ["system", "dark", "light"];
const THEME_ICON = { system: Monitor, dark: Moon, light: Sun };

function useTheme() {
  const [theme, setTheme] = useState("system");

  useEffect(() => {
    window.api
      .getUiPrefs()
      .then((prefs) => {
        if (prefs && THEMES.includes(prefs.theme)) setTheme(prefs.theme);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "system" ? media.matches : theme === "dark";
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  const cycle = useCallback(() => {
    setTheme((current) => {
      const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
      window.api.setUiPrefs({ theme: next }).catch(() => {});
      return next;
    });
  }, []);

  const choose = useCallback((next) => {
    setTheme(next);
    window.api.setUiPrefs({ theme: next }).catch(() => {});
  }, []);

  return { theme, cycle, choose };
}

export default function App() {
  const [page, setPage] = useState("frames");
  const [status, setStatus] = useState({ text: "Ready", tone: "ok" });
  const [tools, setTools] = useState(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [tourId, setTourId] = useState(null);
  const [tourPickerOpen, setTourPickerOpen] = useState(false);
  const [tourPrompt, setTourPrompt] = useState(null); // page id whose tour is on offer
  const [toursSeen, setToursSeen] = useState(null); // null until prefs have loaded
  const { theme, cycle, choose } = useTheme();
  const resetTimer = useRef(null);

  // Pages register the native-menu actions they implement; the shell owns page
  // switching and theme so those work no matter which page is on screen.
  const menuActions = useRef({});
  const registerMenu = useCallback((actions) => {
    Object.assign(menuActions.current, actions);
  }, []);

  const pushStatus = useCallback((text, tone = "ok") => {
    setStatus({ text, tone });
    clearTimeout(resetTimer.current);
    if (tone !== "busy") {
      resetTimer.current = setTimeout(() => setStatus({ text: "Ready", tone: "ok" }), 6000);
    }
  }, []);

  const startTour = useCallback((id) => {
    if (!TOURS[id]) return;
    setTourPickerOpen(false);
    setTourPrompt(null);
    setTourId(id);
  }, []);

  const markTourSeen = useCallback((id) => {
    setToursSeen((cur) => {
      const next = { ...(cur || {}), [id]: true };
      window.api.setUiPrefs({ toursSeen: next }).catch(() => {});
      return next;
    });
  }, []);

  const closeTour = useCallback(
    (id) => {
      setTourId(null);
      markTourSeen(id);
    },
    [markTourSeen]
  );

  // Offer a page's tour the first time it is opened — but never on top of the
  // What's New dialog or a tour that is already running.
  useEffect(() => {
    const id = PAGE_TOUR[page];
    if (!id || !toursSeen || toursSeen[id] || whatsNewOpen || tourId) {
      setTourPrompt(null);
      return undefined;
    }
    const timer = setTimeout(() => setTourPrompt(id), 900);
    return () => clearTimeout(timer);
  }, [page, toursSeen, whatsNewOpen, tourId]);

  useEffect(() => {
    return window.api.onMenuAction((action) => {
      if (action.startsWith("page-")) {
        setPage(action.slice("page-".length));
        return;
      }
      if (action.startsWith("tour-")) {
        startTour(action.slice("tour-".length));
        return;
      }
      if (action === "sfx-choose-folder" || action === "images-add") {
        setPage(action === "images-add" ? "images" : "sfx");
        setTimeout(() => menuActions.current[action]?.(), 0);
        return;
      }
      if (action === "toggle-theme") {
        cycle();
        return;
      }
      if (action === "whats-new") {
        setWhatsNewOpen(true);
        return;
      }
      const handler = menuActions.current[action];
      if (handler) handler();
    });
  }, [cycle, startTour]);

  useEffect(() => {
    window.api
      .getToolVersions()
      .then(setTools)
      .catch(() => {});
    // Version and prefs are read together so What's New can be shown exactly
    // once per upgrade, rather than on every launch.
    Promise.all([window.api.getAppVersion(), window.api.getUiPrefs()])
      .then(([version, prefs]) => {
        setAppVersion(version || "");
        if (prefs && typeof prefs.railCollapsed === "boolean") setRailCollapsed(prefs.railCollapsed);
        setToursSeen(prefs?.toursSeen || {});
        if (version && prefs?.lastSeenVersion !== version) {
          setWhatsNewOpen(true);
          window.api.setUiPrefs({ lastSeenVersion: version }).catch(() => {});
        }
      })
      .catch(() => setToursSeen({}));
  }, []);

  const toggleRail = useCallback(() => {
    setRailCollapsed((collapsed) => {
      const next = !collapsed;
      window.api.setUiPrefs({ railCollapsed: next }).catch(() => {});
      return next;
    });
  }, []);

  const isMac = useMemo(() => navigator.platform.startsWith("Mac"), []);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto]">
        <header
          className={cn(
            "drag-region flex h-11 items-center gap-3 border-b bg-panel-head px-3",
            isMac && "pl-21"
          )}
        >
          <div className="flex items-center gap-2">
            <Aperture className="size-4 text-primary" />
            <span className="text-[13px] font-bold tracking-wide">Creator Toolkit</span>
            {appVersion && (
              <button
                type="button"
                onClick={() => setWhatsNewOpen(true)}
                title="What's New"
                data-tour="version"
                className="no-drag rounded-full border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
              >
                v{appVersion}
              </button>
            )}
          </div>
          <div className="flex-1" />
          <Button
            variant="ghost"
            size="icon"
            className="no-drag size-8"
            onClick={() => setTourPickerOpen(true)}
            title="Guided tours"
            data-tour="help"
          >
            <CircleHelp className="size-4" />
          </Button>
          <div
            role="radiogroup"
            aria-label="Theme"
            data-tour="theme"
            className="no-drag flex items-center rounded-md border bg-inset p-0.5"
          >
            {THEMES.map((t) => {
              const Icon = THEME_ICON[t];
              const active = theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${t[0].toUpperCase()}${t.slice(1)} theme`}
                  title={t === "system" ? "Match system (⌘⇧L cycles)" : `${t[0].toUpperCase()}${t.slice(1)} mode`}
                  onClick={() => choose(t)}
                  className={cn(
                    "flex size-6.5 items-center justify-center rounded-[5px] transition-colors",
                    active ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              );
            })}
          </div>
        </header>

        <div
          className="grid min-h-0 transition-[grid-template-columns] duration-150"
          style={{ gridTemplateColumns: `${railCollapsed ? 56 : 190}px minmax(0,1fr)` }}
        >
          <nav
            className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overflow-x-hidden border-r bg-card p-2.5"
            data-tour="rail"
          >
            {PAGES.map(({ id, label, icon: Icon }) => (
              <Tooltip key={id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setPage(id)}
                    data-tour={`nav-${id}`}
                    aria-selected={page === id}
                    aria-label={label}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md border border-transparent py-2.5 text-left text-[12.5px] font-semibold transition-colors",
                      railCollapsed ? "justify-center px-0" : "px-3",
                      page === id
                        ? "border-primary/60 bg-primary/10 text-foreground"
                        : "text-muted-foreground hover:bg-panel-head hover:text-foreground"
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", page === id && "text-primary")} />
                    {!railCollapsed && <span className="truncate">{label}</span>}
                  </button>
                </TooltipTrigger>
                {/* Only useful once the label is hidden. */}
                {railCollapsed && <TooltipContent side="right">{label}</TooltipContent>}
              </Tooltip>
            ))}

            <div className="flex-1" />
            {/* Full-width row so it reads as part of the rail rather than a
                button floating in the middle of empty space. */}
            <button
              type="button"
              onClick={toggleRail}
              data-tour="collapse"
              className={cn(
                "flex w-full shrink-0 items-center gap-2.5 rounded-md border border-transparent py-2.5 text-left text-[12.5px] font-semibold text-muted-foreground transition-colors hover:bg-panel-head hover:text-foreground",
                railCollapsed ? "justify-center px-0" : "px-3"
              )}
              title={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {railCollapsed ? (
                <PanelLeftOpen className="size-4 shrink-0" />
              ) : (
                <PanelLeftClose className="size-4 shrink-0" />
              )}
              {!railCollapsed && <span className="truncate">Collapse</span>}
            </button>
          </nav>

          <div className="min-h-0 min-w-0 overflow-hidden">
            <div className={cn("h-full", page !== "download" && "hidden")}>
              <DownloadPage onStatus={pushStatus} registerMenu={registerMenu} />
            </div>
            {/* Kept mounted so an open video, its filmstrip and crop survive a
                trip to the other page. */}
            <div className={cn("h-full", page !== "frames" && "hidden")}>
              <FramesPage onStatus={pushStatus} registerMenu={registerMenu} active={page === "frames"} />
            </div>
            <div className={cn("h-full", page !== "sfx" && "hidden")}>
              <SfxPage onStatus={pushStatus} registerMenu={registerMenu} active={page === "sfx"} />
            </div>
            <div className={cn("h-full", page !== "images" && "hidden")}>
              <ImagesPage onStatus={pushStatus} registerMenu={registerMenu} active={page === "images"} />
            </div>
            <div className={cn("h-full", page !== "tracking" && "hidden")}>
              <TrackingPage onStatus={pushStatus} registerMenu={registerMenu} active={page === "tracking"} />
            </div>
          </div>
        </div>

        <footer className="flex h-6.5 items-center gap-2 border-t bg-panel-head px-3 text-[11px] text-muted-foreground">
          <span
            className={cn(
              "size-[7px] shrink-0 rounded-full",
              status.tone === "error" && "bg-destructive",
              status.tone === "busy" && "bg-crop",
              status.tone === "ok" && "bg-ok"
            )}
          />
          <span className="truncate">{status.text}</span>
          <span className="flex-1" />
          {/* A missing binary is worth surfacing: every job depends on them. */}
          <span
            className="font-mono text-[10px]"
            data-tour="tools"
            title={tools ? `${tools.ytDlpPath}\n${tools.ffmpegPath}` : undefined}
          >
            <span className={tools && !tools.ytDlp ? "text-destructive" : undefined}>
              yt-dlp {tools?.ytDlp || (tools ? "not found" : "…")}
            </span>
            {" · "}
            <span className={tools && !tools.ffmpeg ? "text-destructive" : undefined}>
              ffmpeg {tools?.ffmpeg || (tools ? "not found" : "…")}
            </span>
          </span>
        </footer>
        <WhatsNew open={whatsNewOpen} onOpenChange={setWhatsNewOpen} version={appVersion} />
        <TourPicker open={tourPickerOpen} onOpenChange={setTourPickerOpen} onStart={startTour} />
        <Tour tour={tourId ? TOURS[tourId] : null} onClose={closeTour} onNavigate={setPage} />

        {tourPrompt && !tourId && (
          <div className="fixed bottom-10 right-4 z-[200] w-72 rounded-xl border bg-popover p-3.5 text-popover-foreground shadow-xl">
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                markTourSeen(tourPrompt);
                setTourPrompt(null);
              }}
              className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
            <div className="text-[13px] font-semibold">New here? Take a quick tour</div>
            <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
              {TOURS[tourPrompt].title}: {TOURS[tourPrompt].blurb}
            </p>
            <div className="mt-2.5 flex gap-2">
              <Button size="sm" onClick={() => startTour(tourPrompt)}>
                Start tour
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  markTourSeen(tourPrompt);
                  setTourPrompt(null);
                }}
              >
                Not now
              </Button>
            </div>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
