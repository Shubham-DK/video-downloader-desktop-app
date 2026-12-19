# CLAUDE.md

Guidance for Claude Code sessions working in this repository.

## Project overview

Creator Toolkit is a local, macOS-first Electron desktop app. Its features
include **Download & Convert** (paste a URL, download via `yt-dlp`, or
convert a local file via `ffmpeg`), **Frame Grabber** (scrub a local
video's filmstrip and save any frame losslessly at native resolution, with
an optional aspect-ratio crop overlay), **Sound Library**, and **Image
Compressor** (batch-shrink images by quality or target size, with a
before/after compare), and **Tracking Overlays** (MediaPipe lip / hand / pen
tracking rendered as transparent ProRes 4444 overlay videos). There is no server. The renderer is a
React 19 + Vite single-page app styled with Tailwind CSS v4 and shadcn/ui —
it is bundled, not hand-loaded classic scripts.

`legacy-renderer/` is the pre-React implementation, kept temporarily as a
behavioral reference for the rewrite. It is not loaded by the app, is not
linted or built, and is slated for deletion — never edit it as if it were
live source.

## Commands

```bash
npm run dev          # vite dev server + electron with renderer hot reload
npm start             # build renderer once, then launch electron . (production-like)
npm run build:renderer # vite build -> dist-renderer/
npm run lint           # eslint .
npm run lint:fix        # eslint . --fix
npm run format           # prettier --write .
npm run format:check      # prettier --check .
npm run dist               # build:renderer, then electron-builder -> dist/*.dmg
```

## Versioning and changelog — do this on every change

This project is pre-stable and follows [Semantic Versioning](https://semver.org/)
from `0.1.0`. `CHANGELOG.md` at the repo root is the single source of truth: the
in-app **What's New** dialog imports it raw and parses it, so a changelog entry
is a user-visible deliverable, not bookkeeping.

**Whenever you make a user-facing change, before you finish:**

1. **Add an entry to `CHANGELOG.md`** under `## [Unreleased]`, in the right
   section — `Added`, `Changed`, `Fixed`, `Removed`, `Deprecated`, or
   `Security`. Create the `## [Unreleased]` heading if it isn't there.
2. **Write it for the user, not the commit log.** Say what changed and, when a
   fix had a non-obvious cause, say why it broke. "Fixed a bug in FramesPage" is
   useless; "Downloads that needed merging produced two unmerged files when
   launched from Finder, because a GUI app inherits a PATH without ffmpeg" is
   what belongs there.
3. **Skip purely internal work** — refactors, comments, test-only changes, and
   dependency bumps that change nothing observable. The changelog is a user
   document.

**When cutting a release:**

1. Pick the bump from what's in `Unreleased`: `Fixed` only → patch (`0.1.1`);
   any `Added`/`Changed` → minor (`0.2.0`). While the major is `0`, breaking
   changes bump the minor, not the major.
2. Set `version` in `package.json` to match — electron-builder reads it, and the
   app reports it through the `app:version` IPC.
3. Rename `## [Unreleased]` to `## [<version>] - YYYY-MM-DD` and add a fresh
   empty `## [Unreleased]` above it.
4. Run `npm run dist`. Verify the built app actually contains the change:
   `npx asar extract "dist/mac-arm64/Creator Toolkit.app/Contents/Resources/app.asar" /tmp/check`
   then grep the file you edited. (`asar extract-file` writes to a file in the
   cwd, not stdout — it will look empty if you pipe it.)

The renderer shows the dialog automatically the first time it runs a version the
user hasn't seen, tracked as `lastSeenVersion` in the UI prefs, and it is always
reachable from **Help → What's New**.

## Architecture map

| File | Owns |
| --- | --- |
| `main.js` | `BrowserWindow` creation, the native app menu, and every `ipcMain.handle` endpoint (dialogs, download/convert job start, frame-grabber probe/filmstrip/snapshot/capture, settings/UI-prefs). Loads `process.env.ELECTRON_RENDERER_URL` when set (dev), else `dist-renderer/index.html` (production). |
| `preload.js` | The **entire** `window.api` contextBridge surface. Every renderer↔main call is a method on this object. |
| `lib/backend.js` | Resolves the `yt-dlp`/`ffmpeg`/`ffprobe` binaries; runs download and convert jobs as child processes with streamed progress; reads/writes `settings.json` in Electron's userData dir (last folder, frame-grabber prefs, UI prefs). |
| `lib/images.js` | Image Compressor main-process side: expands dropped files/folders, reads image bytes (HEIC/TIFF converted to PNG via macOS `sips`, cached in a temp dir cleared on quit), `encodePng` (ffmpeg max-compression PNG, optional 256-colour palette), `saveCompressed` (never overwrites — `-compressed` suffix or a chosen folder), prefs under the `imageCompressor` key of `settings.json`. |
| `lib/tracking.js` | Tracking Overlays main-process side: finds a Python 3.9–3.12, builds/repairs the private venv in `userData/tracking-engine/venv` (marker `engine.json`), schedules runs: every (clip, tracker) is a separate engine process, up to `min(3, cores/4)` at once (`setConcurrency`), each in its own process group (cancel kills the whole tree and deletes that run's partial media, keeping `track_*.npz`/`captions.json`). `planRun`/`prepareRoot` handle existing outputs (replace / keep both), read-only folders and the disk estimate (main.js shows the dialogs). Verifies every output with ffprobe against the source (rotation-aware), stacks layers into `combined_overlay.mov` with ffmpeg, and writes into `<clip>-overlays/<tracker>/`. Prefs under the `trackingOverlays` key of `settings.json`. `CT_TRACKING_HOME` / `CT_TRACKING_ENGINE` / `CT_TRACKING_PYTHON` env vars override locations (used for testing). |
| `lib/tracking-engine.js` | **The only file that knows the engine's CLI**: flag building (`styleArgs`, `trackerArgs`, `runArgs`, `stillArgs`), log parsing (`parseLine`), output classification, requirements split (core vs captions), and the tracker-id → `--mode` map (`ENGINE_MODES`; anything else is "coming soon" in the UI). |
| `engine/tracking_overlay/` | **Vendored** copy of the `mediapipe-tracking-overlay` skill's `scripts/` (+ `requirements.txt`, `ENGINE_VERSION.json`). Never edit by hand — run `npm run sync:engine` (`scripts/sync-tracking-engine.sh`) and adapt `lib/tracking-engine.js`. Shipped as an electron-builder `extraResources` entry because Python can't import from inside `app.asar`. |
| `engine/ct_helpers.py` | App-owned helper next to the vendored engine: `run` (wraps the engine's `main()` and prints machine-readable `PROGRESS {json}` / `ERROR {json}` lines by hooking `decode_small`, `media.encode`, `media.count_frames`, `asr.transcribe` — re-check these hooks after every engine sync), `still` (one frame in one style, seeding the same tracking cache the render uses) and `preview` (all layers on the tone-mapped source). |
| `lib/frames.js` | Everything `ffprobe`/`ffmpeg`-driven for the Frame Grabber: `probeVideo`, `extractFilmstrip` (parallel thumbnail workers), `snapshot` (single-frame preview fallback), `captureFrame` (the lossless save, including `cropFilter`/`evenFit`/`evenFloor` even-dimension math). |
| `vite.config.mjs` | Vite config: `root: "app"`, `base: "./"` (relative asset URLs — required because Electron loads the production build off disk, not from a server root), `@` alias → `app/src`, output to `dist-renderer/`. |
| `app/index.html` | Vite entry point for the renderer. |
| `app/src/main.jsx` | React root — mounts `App` into `#root`. |
| `app/src/App.jsx` | App shell: custom titlebar, rail nav (`PAGES` array), theme cycling, native-menu action dispatch, status bar. Owns page switching so it works no matter which page is on screen. |
| `app/src/index.css` | Tailwind v4 entry (`@import "tailwindcss"`) plus the operator-console theme tokens — standard shadcn CSS variables (`--background`, `--primary`, `--border`, …) in oklch on `:root`/`.dark`, plus app-specific `--panel-head`, `--inset`, `--crop`, `--ok`, `--stage`. No `tailwind.config.js` — v4 is configured in this file via `@theme inline`. |
| `app/src/pages/DownloadPage.jsx` | Download & Convert page: URL info fetch, quality/format picking, job cards, progress. |
| `app/src/pages/FramesPage.jsx` | Frame Grabber page: video preview, seek queue, filmstrip scrubbing, crop overlay, capture. |
| `app/src/pages/TrackingPage.jsx` | Tracking Overlays page: clip stage (with pen-colour picking and still/preview views), tracker toggle cards with looping samples, style editor, options, engine setup card, and the run queue (per-tracker Track/Render/Encode bars, per-job and cancel-all) with outputs. Catalog/defaults in `app/src/lib/tracking.js`; sample loops in `app/src/assets/tracking/`. |
| `app/src/pages/ImagesPage.jsx` | Image Compressor page: file list, live before/after split compare with 100% zoom, Redact mode, settings, batch save. |
| `app/src/components/RedactOverlay.jsx` | Draw/move/resize black redaction boxes over the letterboxed picture. Boxes are normalized (0..1) per image and burned into pixels by `compress.js` (edges rounded outward to whole pixels so no antialiased sliver leaks) before encoding. |
| `app/src/lib/compress.js` | Renderer-side encoding: decode via `createImageBitmap` (applies EXIF orientation, drops metadata), resize, JPEG/WebP through `OffscreenCanvas.convertToBlob`, binary search for target size; PNG goes to `lib/images.js`. |
| `app/src/components/` | `CropOverlay.jsx` (imperative overlay positioning), `Filmstrip.jsx` (thumbnail strip + `reqId` staleness guard), plus download/convert cards. |
| `app/src/components/ui/` | shadcn/ui primitives (button, card, select, tooltip, progress, scroll-area, …) built on Radix UI. |
| `app/src/lib/utils.js` | `cn()` (clsx + tailwind-merge) and `formatTime`/`clamp`/`folderOf`. |
| `app/src/lib/crop.js` | Pure crop geometry: ratio presets, `resizeRect`, `fitRectToRatio`, and `evenFit` — the renderer-side mirror of `lib/frames.js`'s even-dimension rounding. |

## Key conventions and gotchas

- **`window.api` is the only bridge.** Every renderer↔main call goes through
  the object `preload.js` builds with `contextBridge.exposeInMainWorld`
  (`getDefaultFolder`, `browseFolder`/`browseFile`/`browseVideo`,
  `fetchInfo`, `startDownload`/`startConvert`, `reveal`, `onJobUpdate`,
  `openVideoPath`, `buildFilmstrip`, `frameSnapshot`, `captureFrame`,
  `getFramePrefs`/`setFramePrefs`, `onFilmstripThumb`, `getUiPrefs`/
  `setUiPrefs`, `onMenuAction`, `pathForFile`). Never `require` Electron (or
  anything Node) directly in renderer code — `contextIsolation` is on and
  `nodeIntegration` is off.
- **Adding a page** = add `{ id, label, icon }` to the `PAGES` array in
  `app/src/App.jsx` plus a page component rendered alongside
  `DownloadPage`/`FramesPage`. Pages are all kept mounted and hidden with a
  CSS class (`hidden` toggled by `page !== id`) rather than unmounted, so an
  open video, its filmstrip, and an in-progress crop survive switching tabs.
  Give the new page an `onStatus`/`registerMenu` pair like the existing two
  if it needs the status bar or native-menu actions.
- **Build step / restart vs. hot reload:**
  - Changes to `main.js`, `preload.js`, or anything under `lib/**` run in the
    Electron main process and always need a full restart (quit and re-run
    `npm run dev` or `npm start`) — nothing reloads these automatically.
  - Under `npm run dev`, renderer changes (`app/src/**`) hot-reload via Vite
    — no restart needed.
  - Under `npm start`, the renderer is a static bundle in `dist-renderer/`;
    renderer changes need a rebuild (`npm run build:renderer`, or just rerun
    `npm start`) before they show up.
- **Settings persistence:** `settings.json` in Electron's
  `app.getPath("userData")` directory, read/written via
  `backend.getFramePrefs()`/`backend.setFramePrefs()` and the `ui:get-prefs`/
  `ui:set-prefs` IPC handlers in `main.js` (theme lives under the `ui` key).
  Don't invent a second persistence path — add new keys to this same file.
- **Even-dimension crop rounding:** `ffmpeg`'s `crop` filter silently rounds
  to even sizes/offsets on chroma-subsampled (yuv420p) sources. `lib/frames.js`
  (`cropFilter`/`evenFit`/`evenFloor`) does that rounding explicitly *before*
  invoking ffmpeg so the size it reports back matches the file actually
  written. `app/src/lib/crop.js` (`evenFit`) mirrors the exact same math so
  the on-screen crop-size readout never disagrees with the saved PNG/JPEG.
  If you touch one, touch the other.
- **The stuck-preview bug:** the `<video>` element fires no `seeked` event
  when `currentTime` is set to a value it's already at. The seek queue in
  `app/src/pages/FramesPage.jsx` (`startSeek`) explicitly compares against
  the current time before assuming a real seek will fire, and carries a 3s
  watchdog (`seekWatchdog`) that force-ends the seek if the decoder stalls.
  Removing that guard strands the queue and silently freezes the preview
  during fast scrubbing.
- **Crop overlay positioning is imperative, not CSS.** `CropOverlay.jsx`
  reads the media element's `getBoundingClientRect()` and offsets by the
  stage's `clientLeft`/`clientTop`, because absolutely-positioned children
  are placed against the padding box while `getBoundingClientRect()` includes
  the border — and the video is letterboxed, so only the real picture box
  (not the stage box) may be cropped. Don't try to replace this with plain
  CSS positioning.
- **Crop rects are normalized (0..1 of the source frame)** so one crop
  setting maps across resolutions. `fitRectToRatio` (in `crop.js`) re-shapes
  a rect to a new ratio while preserving center and area, and is idempotent
  when the rect already matches the ratio.
- **Filmstrip requests carry a `reqId`** (`Filmstrip.jsx` / `main.js`'s
  `frames:filmstrip` handler) so thumbnails from an abandoned strip (new file
  opened, or a resize-driven redraw) are ignored instead of overwriting the
  current one.
- **The Edit menu in `buildAppMenu()` is load-bearing, not decoration.**
  `Menu.setApplicationMenu` *replaces* Electron's default menu, and on macOS
  ⌘X/⌘C/⌘V only work because the `cut`/`copy`/`paste` roles are registered in
  a menu. Drop the Edit submenu and pasting into every text input in the app
  silently stops working, with no error anywhere. This regressed once already.
- **Clipboard reads go through the main process** (`clipboard:read` IPC →
  `window.api.readClipboard()`), because `navigator.clipboard` requires a
  secure context and a permission grant that a `file://` renderer doesn't get.

## Verifying UI changes

Screenshots may not be available in this environment. Launch the app with
remote debugging and drive it over the Chrome DevTools Protocol instead:

```bash
npx electron . --remote-debugging-port=9222
```

Then fetch `http://127.0.0.1:9222/json` for the list of inspectable targets,
open a websocket to the target's `webSocketDebuggerUrl`, and send
`Runtime.evaluate` calls to inspect or poke live DOM/state (e.g.
`document.querySelector(...)`) — useful when screenshots are unavailable.
