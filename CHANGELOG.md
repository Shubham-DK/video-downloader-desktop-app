# Changelog

All notable changes to Creator Toolkit are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project uses [Semantic Versioning](https://semver.org/). While the major
version is `0`, the API and UI may still change between minor releases.

## [Unreleased]

### Added

- **Tracking Overlays** — a new screen (⌘5) that turns any clip into motion-tracked, transparent overlay videos: the “AI lip reading”, fingertip-trail and handwriting-reconstruction looks, without After Effects and without any AI or API cost. Tracking runs on your Mac with Google's MediaPipe. Pick what to track — **Lips** (the lip contour, following speech), **Hand & fingertip** (a fingertip trail, with an optional hand skeleton) or **Pen tip** (pause on the pen and click its cap to pick the colour to follow) — or several at once; each becomes its own layer. Each option shows a short looping sample, and more trackers (face mesh, iris, body pose, person outline, gestures) are listed as coming soon.
- **Overlay styles.** Choose a look — white hexagon, neon green, cyan, magenta, amber, forensic red, ice white or gradient — then change the accent colour, glow and line weight, and turn the light pulse, corner markers, draw-on intro and hexagon pattern on or off. Use one style for every tracker or a different one each. **Preview style** draws one frame of your clip in that style before you render; the first preview tracks the clip and the render reuses that work.
- **What you get.** Every layer is a ProRes 4444 .mov with transparency at the clip's exact size, frame rate and length — checked after rendering — so it lines up when placed above the clip at the same start frame, including iPhone footage that's stored sideways or in HDR. Optional extras: WebM copies, one combined layer with every tracked layer stacked, and a preview MP4 of the overlays on the clip. Files go next to the clip in a “-overlays” folder (one sub-folder per tracker), and **Show in Finder** opens it.
- **Captions read “from the lips”.** Turn on Auto-transcribe to have the speech written out as an animated, translated caption layer (with .srt subtitle files). Choose the spoken language for best results. Fix any word in captions.json and generate again — your edits are kept unless you tick Re-transcribe.
- **Mirrored footage.** Un-mirror flips the handwriting / trajectory card for front-camera or writer-facing-camera footage, so the writing reads the right way round.
- **Live progress, several at once.** Every selected tracker runs as its own job, side by side, with Track, Render and Encode bars that show the frame it's on (for example frame 812/1919), its speed and the time left, plus an overall bar for the clip. Queue more clips while one is working (**Add to queue**). Up to three jobs run at once by default (fewer on Macs with fewer cores); change it with **Parallel**. Cancel one clip or **Cancel all**. Cancelling stops all the work behind it and removes the half-written files, and the tracking done so far is kept for the next try.
- **Safe re-runs.** Generating a clip that already has overlays asks whether to **Replace** them or **Keep Both**, which writes a new “-overlays (2)” folder. Either way the earlier tracking is reused, so it's much faster. If the clip's folder is read-only, you're asked where to save. Before starting, the screen shows how much space the overlays could need: about 15 MB per second of 4K per layer. It stops you if the disk is too full and asks first for very large or very long jobs.
- **HDR clips.** An HDR badge on iPhone HLG and PQ clips explains that the overlays are Rec.709 graphics and how to set the clip to match in Resolve or Premiere. If your ffmpeg can't write WebM or MP4, those options are turned off with the command that fixes it. If it can't write ProRes 4444, the screen tells you how to reinstall it.
- The first time, **Set up tracking engine** installs MediaPipe and OpenCV into the app's own private Python environment (about 150 MB; captions add about 250 MB). If the download is interrupted, press Set up again to carry on from where it stopped. It needs Python 3.9–3.12, which macOS's developer tools or `brew install python@3.12` provide; if none is found the screen says exactly what to install.
- **Image Compressor** — a new screen (⌘4) for making images smaller. Drop in photos or whole folders (JPEG, PNG, WebP, HEIC from iPhone, AVIF, TIFF, BMP), or press ⌘⇧O. Compress by quality, or type a target like 500 KB and the app finds the best quality that fits under it, image by image, which helps with upload limits. Optionally shrink the longest side (3840 px down to 800 px) and convert to WebP for the smallest files. Drag the divider to compare before and after, and press Z or double-click to check the detail at actual pixels. The size you'd save shows live, before anything is written. PNGs can be reduced to 256 colours (usually 60–80% smaller) while keeping transparency. New files go next to the originals with "-compressed" in the name, or into a folder you choose. Originals are never changed, a result that would be bigger than the original isn't saved, and camera and GPS location data are stripped from the copies.
- **Redact sensitive details before sharing.** In the Image Compressor, press **Redact** (or R) and drag solid black boxes over passport and ID numbers, names, addresses, signatures, faces or barcodes. Move a box by dragging it, resize it from its corners, and press Delete to remove it. The boxes are burned into the saved pixels, so nothing underneath can be recovered from the file, and the copy is named "-redacted". The camera data that's stripped includes the small preview that phones embed in a photo, which would otherwise still show the unmasked picture. For a stack of scans with the same layout, "Use on all images" copies the boxes to every image. A redacted image is always saved, even if the result is larger than the original.
- **Photo editor for captured frames.** Click the pencil on any capture (in the Captures list or the full-size viewer), or tick "Open the photo editor after each capture" to go straight there. Adjust exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation and sharpening, or start from Auto or a preset (Punchy, Soft, Moody, Warm, B&W). Double-click a slider to reset it.
- **Scopes to judge the picture by, not just your eyes.** A live RGB or luma histogram (with a dotted outline of the original), a waveform, an RGB parade, a tone-curve graph showing exactly what your sliders do, and readouts for how much of the frame is crushed or blown out. "Clipping" paints those pixels blue and red on the picture.
- **Scale numbers on every scope.** The histogram and waveform now show levels as 0–100% or 0–255 (click to switch), hovering a scope or the picture reads out the exact value (R, G, B and luma under the pointer), and a "Legal 16–235" switch marks the broadcast-safe limits and counts how much of the frame falls outside them. With it on, "Clipping" flags luma outside 16–235 instead of only full black and white.
- **HDR footage option in Frame Grabber.** When the open video is HLG or PQ, the Output box offers "Convert to SDR (sRGB / Rec.709)" (the default) or "Keep as shot".
- Hold "Original" (or the `\` key) to compare against the untouched frame. Edits save as a new `_edit` file beside the capture at full resolution, so the original is never changed, and can also be copied to the clipboard.

### Fixed

- **Frames captured from iPhone / HDR clips came out blown out.** Those clips are HLG in the wide BT.2020 colour space, and the capture kept those raw values, which every ordinary viewer and editor reads as sRGB, so highlights clipped and colours were off. Frames are now converted to sRGB / Rec.709 when saved, matching what the monitor shows (the PNG is now an ordinary 8-bit sRGB image). Choose "Keep as shot" to get the old behaviour.

## [0.2.0] - 2026-10-31

### Added

- **Sound Library** — a new screen (⌘3) for finding sound effects fast. Point it
  at any folder, such as one on your Desktop, and it scans sub-folders, measures
  every file with ffmpeg (length, loudness, attack, brightness, waveform) and
  sorts it offline using the official Universal Category System (UCS v8.2.1) —
  the same 82 categories, 750+ subcategories and CatIDs (like `DOORCreak`) that
  Soundly, Soundminer and Pro Sound Effects use. Risers, stingers, braams,
  glitches and whooshes are all real UCS subcategories. Search by what you need
  ("door slam", "tension build", "transition"), filter by category, length, mood,
  license, favourites or "needs review", audition with a waveform player
  (↑ ↓ Space F L), and drag a sound straight into Premiere, Resolve or Final Cut.
  Edit any category, tag, mood or "good for" scene by hand — your edits are never
  overwritten by a later sort — and export the whole library as CSV. Sorting
  never moves or renames your files.
- **AI sorting for the Sound Library.** Let an AI pick the UCS category and
  subcategory, tags, mood and "good for" scenes for each sound. Connect Claude,
  Groq, Hugging Face or any OpenAI-compatible model (OpenAI, OpenRouter, or a
  local Ollama / LM Studio server) with an API key, **or skip the key entirely**
  and reuse the plan you already pay for: "Claude app login" drives your signed-in
  Claude Code, and "ChatGPT login" drives your signed-in Codex CLI. Runs then
  count toward that plan's usage limits. API keys are encrypted with your system
  keychain, and only file names, folder names and audio measurements are sent —
  never the audio. You see the size of a run before it starts and can cancel it
  at any time.
- **License flags for sounds.** Every sound shows whether it looks safe to use:
  Cleared (CC0, public domain, royalty-free), Credit required (CC BY and
  similar), Restricted (non-commercial, no-derivatives, editorial or personal use
  only), Check license, or Unknown. A license can't be worked out from the audio,
  so this reads only evidence that exists in your files: copyright and license
  tags embedded in the file, a note beside the sound (`door.txt`), `LICENSE` /
  `README` / credits files in its folder or any folder above it (a license PDF is
  listed for you to open), and patterns in file and folder names. Each flag shows
  the exact line it came from. Mark a sound yourself (your choice is never
  overwritten), copy a credit line, and find the flags in the CSV export. Sounds
  with no evidence stay Unknown — treat that as not free to use.
- **Write tags into files.** Your sorting normally lives only in the app's index.
  The new Tags button embeds it in the audio files themselves — Genre (category /
  subcategory), Comment (UCS CatID, tags, scenes, description) and Keywords, plus
  the BWF Description in WAV files that Premiere and Resolve read — for WAV, MP3,
  FLAC, M4A, AIFF, OGG and Opus. It asks first because it rewrites files in
  place: the audio isn't re-encoded, each file is checked before it replaces the
  original, a comment you wrote is kept, and running it again replaces the old
  tags instead of adding more.
- **Light / dark mode switch in the title bar.** A System · Dark · Light selector
  replaces the single cycling button, so the current mode is visible and one
  click away. ⌘⇧L still cycles through them.
- **Guided tours.** A new Help button in the title bar (and Help menu entries)
  opens tours for the whole app, Download & Convert, the Frame Grabber and the
  Sound Library. Each page also offers its tour once, the first time you open it.

### Fixed

- AI sorting with OpenAI-compatible servers failed on newer models that refuse
  `max_tokens` or a custom temperature; the app now retries with the parameters
  the server accepts.
- Frame Grabber reported portrait phone clips as landscape (e.g. 3840×2160
  instead of 2160×3840), so crop sizes were computed against the wrong
  dimensions. Such files store landscape pixels plus a rotation tag; the
  reported size now accounts for it.
- Frame Grabber's preview showed portrait phone clips upside down while
  scrubbing, until the window was moved to another screen. Chromium's video
  player applies the rotation tag unreliably on hardware-decoded HEVC, so
  rotated clips now preview through ffmpeg stills, which always honour it.
  Playback is unavailable for those clips; scrubbing, stepping and capture work.

## [0.1.1] - 2026-08-16

### Fixed

- Download quality options showed odd numbers like `2026p` and `1350p` for
  videos that aren't 16:9. YouTube encodes every rung at a standard width and
  labels it by that rung, so a 1.9:1 cinemascope trailer's "2160p" is really
  3840x2026 — labelling by raw pixel height matched nothing you saw on the site.
  The options now read `2160p 4K`, `1440p HD`, `1080p HD`, `720p` and so on,
  matching the site's own quality menu, while still downloading the exact
  rendition you picked.

## [0.1.0] - 2026-08-16

First tracked release. Everything below was built before versioning started and
is listed here as the starting baseline.

### Added

- **Frame Grabber** — open a local video, scrub a filmstrip timeline, and save
  any frame losslessly at its native resolution. Captures are re-decoded from
  the source by ffmpeg and written as PNG, so nothing is rescaled or
  re-compressed.
- **Crop overlay** with aspect-ratio presets (16:9, 4:3, 3:2, 1:1, 4:5, 2:3,
  9:16, 21:9) plus a free mode. Drag to reposition, drag any edge or corner to
  resize; a locked ratio is maintained throughout. The chosen ratio and rect
  persist across restarts.
- **Capture gallery** — browse every frame captured from a video, with a
  thumbnail-size slider and a full-screen lightbox. Arrow keys, `Home`/`End`,
  and a thumbnail strip navigate; `Esc` returns to the grid.
- **Captures panel** listing this video's frames with previews, reveal, and a
  delete that moves files to the Trash rather than erasing them.
- **Download & Convert** — queue downloads from any yt-dlp-supported URL, pick
  quality and container, or convert a local file. Jobs run in parallel and can
  be cancelled individually.
- Keyboard-driven scrubbing: `←`/`→` step one frame, `⇧`+arrow steps 5, `⌥`+arrow
  steps 10, `Space` plays, `C` captures.
- Native application menu, three-state theme (system / light / dark), a
  collapsible sidebar, and a status bar showing the detected yt-dlp and ffmpeg
  versions.
- Captures are written to a `<video name>-frames` folder beside the source, so
  several videos can share a directory without their frames mixing.
- **Close Video** (`⌘⇧W`) releases the open file and everything it holds — the
  decoder, pending work, and cached filmstrip and gallery images — so you can
  move on to another video cleanly.
- **What's New** dialog, reachable from Help or the version badge in the title
  bar, showing the release notes. It appears once automatically after an
  upgrade.

### Fixed

- Downloads that required merging separate video and audio streams silently
  produced two unmerged files when the app was launched from Finder. A
  GUI-launched app inherits a minimal `PATH` without Homebrew, so yt-dlp could
  not find ffmpeg; it warns and still exits `0`. yt-dlp is now given an explicit
  `--ffmpeg-location`, every spawned tool receives an augmented `PATH`, and a
  completed download is verified on disk before being reported as saved.
- Pasting into text fields did nothing. Setting a custom application menu
  replaces Electron's default one, and `⌘X`/`⌘C`/`⌘V` only work when an Edit
  menu registers those roles.
- The video preview froze while scrubbing. Chromium fires no `seeked` event when
  `currentTime` does not actually change, which stranded the seek queue and
  swallowed every later scrub.
- Hovering the filmstrip after locking a moment overwrote that locked position,
  so leaving the strip returned to the wrong frame.
- Crop dimensions reported in the UI could differ by a pixel from the file
  written, because ffmpeg silently rounds crops to even sizes on
  chroma-subsampled sources. Both sides now apply the same rounding.
- The crop overlay sat one pixel off the picture; absolutely-positioned children
  are placed against the padding box while `getBoundingClientRect()` includes
  the border.
- Lightbox buttons were unclickable because the overlay covers the window's
  titlebar drag region, where the OS consumes mouse events.
- Gallery tiles collapsed into thin bands and the grid loaded full-resolution
  4K PNGs, making it crawl. Tiles now size to their content and the grid uses
  small generated thumbnails, while the lightbox still shows the original file.

[Unreleased]: https://example.invalid/compare/v0.1.1...HEAD
[0.1.1]: https://example.invalid/releases/tag/v0.1.1
[0.1.0]: https://example.invalid/releases/tag/v0.1.0
