# Creator Toolkit

A local, macOS-first Electron desktop app for two everyday video chores:
download/convert clips, and pull lossless still frames out of a local video.
No account, no server, no telemetry — it drives `yt-dlp` and `ffmpeg` as child
processes on your own machine.

<!-- ![Creator Toolkit screenshot](docs/screenshot.png) -->

## Features

### Download & Convert
- Paste a URL (YouTube, Instagram, and anything else `yt-dlp` supports) and
  fetch its title, thumbnail, uploader, and available resolutions.
- Pick a quality (or "Audio only"), a container/codec, a destination folder,
  and a file name, then download with a live progress bar.
- Queue as many links as you like — each one gets its own card and downloads
  independently.
- Convert an existing local file to another container/codec via `ffmpeg`,
  with the same folder/filename/progress UI.
- If a downloaded MP4/MOV doesn't come back as H.264, it's transparently
  re-encoded for compatibility before being reported as done.

### Frame Grabber
- Open a local video (file picker or drag-and-drop) and scrub it with a
  filmstrip timeline built from evenly-spaced `ffmpeg` thumbnails.
- Frame-accurate transport: step one frame at a time, jump by 5 or 10, jump
  to the start/end, or just play/pause the preview.
- Falls back to server-rendered stills (via `ffmpeg`) when Chromium can't
  decode the source container/codec, so scrubbing still works.
- Optional aspect-ratio crop overlay (16:9, 4:3, 1:1, 9:16, free-form, …)
  that you can drag and resize directly on the video.
- **Captures are lossless**: the saved frame is re-decoded straight from the
  source file at its native resolution — nothing is scaled or re-compressed
  from the on-screen preview. A crop is a pure pixel-region selection on the
  decoded frame (even-aligned automatically for chroma-subsampled sources,
  so the reported size always matches the written file).
- PNG (lossless) or JPEG (quality 1) output.

## Tech stack

- **Electron** — native window, app menu, and all filesystem/process access.
- **React 19** + **Vite 8** — the renderer is a bundled single-page app, not
  classic scripts.
- **Tailwind CSS v4** — configured entirely in CSS (`@import "tailwindcss"`
  plus an `@theme inline` block in `app/src/index.css`); there's deliberately
  no `tailwind.config.js`.
- **shadcn/ui** components on top of **Radix UI** primitives, with
  **lucide-react** for icons.
- Plain JavaScript + JSX — no TypeScript.
- `yt-dlp`, `ffmpeg`, and `ffprobe` are driven as child processes from the
  main process; nothing video-related runs in the renderer itself.

## Requirements

- **Node.js 22** (see `.nvmrc`).
- **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** and **ffmpeg / ffprobe** on
  your machine. The app looks for each binary in, in order:
  1. `/opt/homebrew/bin`
  2. `/usr/local/bin`
  3. `/usr/bin`
  4. then falls back to a plain `PATH` lookup.

  The easiest way to get all three on macOS:

  ```bash
  brew install yt-dlp ffmpeg
  ```

## Install & Run

```bash
npm install
npm run dev
```

`npm run dev` starts the Vite dev server and Electron together, with hot
reload for the renderer — edit anything under `app/src/` and the window
updates in place without a restart.

If you'd rather run the app the way a production build would (renderer
pre-bundled, no dev server, no hot reload):

```bash
npm start
```

This builds the renderer once (`vite build`) and then launches `electron .`.
Use this to sanity-check a change the way it'll actually ship, or when you
don't need hot reload.

## Building a distributable

```bash
npm run dist
```

This builds the renderer (`vite build` → `dist-renderer/`) and then runs
`electron-builder`, which packages the app into a `.dmg` under `dist/` (see
the `build` field in `package.json` for the current target configuration).

Install the `.dmg` to `/Applications` as usual. Note that a Finder-launched app
inherits a minimal `PATH`, so `yt-dlp` and `ffmpeg` are located by absolute path
rather than relying on your shell environment.

## Versioning and release notes

Creator Toolkit is pre-stable and follows [Semantic Versioning](https://semver.org/)
starting from `0.1.0`. All changes are recorded in
[`CHANGELOG.md`](CHANGELOG.md), which is also the source for the in-app
**What's New** dialog — reachable from **Help → What's New** or the version
badge in the title bar, and shown once automatically after an upgrade.

## Keyboard shortcuts (Frame Grabber)

| Shortcut | Action |
| --- | --- |
| `←` / `→` | Step 1 frame back / forward |
| `⇧` + `←`/`→` | Step 5 frames |
| `⌥` + `←`/`→` | Step 10 frames |
| `Home` / `End` | Jump to start / end |
| `Space` | Play / pause |
| `C` or `Enter` | Capture the current frame |
| `⌘⇧C` | Capture frame (from the Capture menu) |
| `⌘1` / `⌘2` | Switch to Download & Convert / Frame Grabber |
| `⌘O` | Open a video |
| `⌘⇧L` | Toggle light/dark theme |

Shortcuts that touch the transport are ignored while focus is in a text
field, and `⌘`/`Ctrl` combinations are left alone so the app menu equivalents
keep working.

## Where captures are saved

Every saved frame goes into a `frames/` folder created beside the source
video (e.g. `~/Movies/clip.mp4` → `~/Movies/frames/clip_00-01-23-456.png`).
The filename encodes the source name and an `HH-MM-SS-mmm` timecode; if that
name is already taken, a `(1)`, `(2)`, … suffix is appended.

## Project structure

```
.
├── main.js                 # Electron main process: window, app menu, IPC handlers
├── preload.js               # contextBridge: the entire renderer↔main API surface
├── lib/
│   ├── backend.js           # yt-dlp / ffmpeg download & convert jobs, settings.json
│   └── frames.js            # ffprobe probing, filmstrip thumbnails, snapshot, capture
├── vite.config.mjs          # Vite config: root "app", relative asset base, outDir dist-renderer
├── app/                     # Renderer source (React + Vite)
│   ├── index.html           # Vite entry
│   └── src/
│       ├── main.jsx         # React root
│       ├── App.jsx          # App shell: titlebar, rail nav, theme, menu dispatch, status bar
│       ├── index.css        # Tailwind v4 + the operator-console theme tokens
│       ├── pages/           # DownloadPage.jsx, FramesPage.jsx
│       ├── components/      # CropOverlay, Filmstrip, download/convert cards
│       ├── components/ui/   # shadcn/ui primitives
│       └── lib/             # utils.js (cn, formatTime, clamp, folderOf), crop.js (crop geometry)
├── dist-renderer/           # vite build output, loaded by main.js in production (git-ignored)
├── dist/                    # electron-builder output (git-ignored)
└── legacy-renderer/         # pre-React reference implementation, slated for removal
```

## Architecture

- **Main process** (`main.js`) owns the `BrowserWindow`, the native app menu,
  and every `ipcMain.handle` endpoint — dialogs, job orchestration, and
  frame-grabber probing/capture all live here. In development it loads the
  Vite dev server (`process.env.ELECTRON_RENDERER_URL`, opening DevTools
  detached); in production it loads the built `dist-renderer/index.html`.
- **Preload** (`preload.js`) exposes a single `window.api` object via
  `contextBridge`, with `contextIsolation` on and `nodeIntegration` off. The
  renderer never talks to Electron or Node directly.
- **Renderer** (`app/`) is a React 19 single-page app bundled by Vite, styled
  with Tailwind v4 and shadcn/ui components. `App.jsx` owns the titlebar,
  page navigation, theme, and native-menu dispatch; `DownloadPage.jsx` and
  `FramesPage.jsx` are the two feature pages, kept mounted simultaneously and
  toggled with a CSS class so in-progress state (an open video, its
  filmstrip, an in-flight crop) survives switching pages.
- **`lib/backend.js`** resolves the `yt-dlp` / `ffmpeg` / `ffprobe` binaries,
  runs download/convert jobs as child processes with streamed progress, and
  persists small bits of state (last-used folder, frame-grabber prefs, UI
  prefs) to a `settings.json` in Electron's userData directory.
- **`lib/frames.js`** drives `ffprobe`/`ffmpeg` for everything the Frame
  Grabber needs: probing a video's dimensions/fps/duration, generating
  filmstrip thumbnails in parallel workers, single-frame preview snapshots,
  and the final lossless capture (with even-aligned crop math for
  chroma-subsampled sources).
- **`legacy-renderer/`** is the original plain `<script>`-based renderer,
  kept temporarily as a reference for behavior the React rewrite should
  match. It isn't loaded by the app and is slated for deletion — don't build
  new features there.
