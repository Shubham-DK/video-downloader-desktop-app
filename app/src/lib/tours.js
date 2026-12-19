// Guided tours. A step points at a `data-tour="…"` anchor; without a target (or
// when the anchor isn't on screen, e.g. a page's empty state) it renders as a
// centred card. `page` makes the shell switch to that page before measuring.
//
// Adding a feature: give its key elements data-tour anchors, add a tour here,
// and list it in TOUR_ORDER and PAGE_TOUR.

export const TOURS = {
  overview: {
    id: "overview",
    title: "App tour",
    blurb: "A one-minute look at the whole app.",
    steps: [
      {
        title: "Welcome to Creator Toolkit",
        body: "Five tools for the fiddly parts of making videos: get media, grab perfect frames, find the right sound, shrink images, and make motion-tracked overlays. Everything runs on your Mac — no account, no uploads.",
      },
      {
        target: "rail",
        placement: "right",
        title: "Your tools",
        body: "Switch tools from the sidebar, or press ⌘1 to ⌘5. Each tool keeps its state while you're away — an open video stays open and a download keeps running.",
      },
      {
        target: "nav-download",
        placement: "right",
        title: "Download & Convert",
        body: "Paste a link to download video or audio at the quality you choose, or convert a file you already have into another format.",
      },
      {
        target: "nav-frames",
        placement: "right",
        title: "Frame Grabber",
        body: "Scrub through a video and save any frame as a lossless image at full resolution, optionally cropped to a social-media aspect ratio.",
      },
      {
        target: "nav-sfx",
        placement: "right",
        title: "Sound Library",
        body: "Point it at your sound-effects folder. It measures and sorts every file into industry-standard categories so you can find a sound by what the scene needs.",
      },
      {
        target: "nav-images",
        placement: "right",
        title: "Image Compressor",
        body: "Shrink photos and graphics for upload — by quality or to a target file size — compare before and after, and black out private details on IDs and documents.",
      },
      {
        target: "nav-tracking",
        placement: "right",
        title: "Tracking Overlays",
        body: "Track lips, a fingertip or a pen in any clip and get transparent overlay videos — the “AI lip reading” and handwriting-reconstruction look — ready to stack in Resolve, Premiere or Final Cut.",
      },
      {
        target: "collapse",
        placement: "right",
        title: "Make room",
        body: "Collapse the sidebar down to icons when you want more space to work.",
      },
      {
        target: "theme",
        placement: "bottom",
        title: "Light, dark or system",
        body: "Flip between System, Light and Dark right here, or press ⌘⇧L to cycle.",
      },
      {
        target: "version",
        placement: "bottom",
        title: "What's New",
        body: "Click the version number to read what changed in each release.",
      },
      {
        target: "help",
        placement: "bottom",
        title: "Tours live here",
        body: "Replay any tour from this button or from the Help menu. Each tool also has its own tour.",
      },
      {
        target: "tools",
        placement: "top",
        title: "Behind the scenes",
        body: "The status bar shows which yt-dlp and ffmpeg the app found. If one reads “not found” in red, downloads and frame work won't run until it's installed.",
      },
    ],
  },

  download: {
    id: "download",
    title: "Download & Convert",
    blurb: "Paste a link, pick a quality, or convert a local file.",
    steps: [
      {
        page: "download",
        target: "dl-url",
        placement: "bottom",
        title: "Paste a link",
        body: "Paste a video or post URL — YouTube and hundreds of other sites work — then press Check (or Enter). The Paste button reads your clipboard for you.",
      },
      {
        page: "download",
        target: "dl-convert",
        placement: "bottom",
        title: "Already have the file?",
        body: "Convert a file on your disk to MP4, MKV, WebM, MOV or AVI, or pull out the audio as MP3, M4A, WAV, FLAC or Opus.",
      },
      {
        page: "download",
        target: "dl-queue",
        placement: "top",
        title: "Your queue",
        body: "Every link or file becomes a card. Choose Quality and Format, pick where to save and what to call it, then start. Cards run side by side with live progress, and finished ones have a Reveal button that opens the file in Finder.",
      },
    ],
  },

  frames: {
    id: "frames",
    title: "Frame Grabber",
    blurb: "Save any frame losslessly, cropped to the ratio you need.",
    steps: [
      {
        page: "frames",
        target: "fg-monitor",
        placement: "right",
        title: "The monitor",
        body: "Open a video with ⌘O or by dropping it onto the window. The monitor shows the frame you're on — what you see is what gets saved.",
      },
      {
        page: "frames",
        target: "fg-timeline",
        placement: "top",
        title: "Scrub the timeline",
        body: "Move across the filmstrip to preview, and click to lock a spot. ← → steps one frame, add ⇧ for 5 and ⌥ for 10. Space plays and pauses.",
      },
      {
        page: "frames",
        target: "fg-source",
        placement: "left",
        title: "Source details",
        body: "Resolution, frame rate and codec of the open video. Use the ✕ to close it and free its memory.",
      },
      {
        page: "frames",
        target: "fg-framing",
        placement: "left",
        title: "Crop to a ratio",
        body: "Pick an aspect ratio — 16:9, 9:16, 1:1, 4:5 and more — or Free, then drag the overlay on the monitor. The Output box shows the exact pixel size that will be saved.",
      },
      {
        page: "frames",
        target: "fg-output",
        placement: "left",
        title: "Capture",
        body: "Choose lossless PNG or top-quality JPEG, then press Capture frame — or simply hit C. Frames save at the video's native resolution into a folder next to it.",
      },
      {
        page: "frames",
        target: "fg-captures",
        placement: "left",
        title: "Your captures",
        body: "Every capture lands here. Click the header to open a full-size gallery where you can review frames and send the bad ones to the Trash. The pencil on any capture opens the photo editor — exposure, contrast, highlights, shadows and colour, with a live histogram, waveform and clipping warnings. Tick “Open the photo editor after each capture” to land there automatically.",
      },
    ],
  },

  sfx: {
    id: "sfx",
    title: "Sound Library",
    blurb: "Find the right sound effect fast, sorted the industry way.",
    steps: [
      {
        page: "sfx",
        target: "sfx-folder",
        placement: "bottom",
        title: "Your sound folder",
        body: "Choose any folder — your Desktop, an external drive, a downloaded pack. Sub-folders are included. Your files are never moved or renamed; the app only keeps a small index.",
      },
      {
        page: "sfx",
        target: "sfx-search",
        placement: "bottom",
        title: "Search by what you need",
        body: "Type a sound (“door slam”) or a use (“tension build”, “transition”, “comedic”). Every word has to match, in any order. Press / anywhere on this page to jump here.",
      },
      {
        page: "sfx",
        target: "sfx-filters",
        placement: "right",
        title: "Browse the industry way",
        body: "Categories are the official Universal Category System (UCS) — the same 82 categories and 750+ subcategories used by Soundly, Soundminer and Pro Sound Effects — so your library matches how pro libraries are labelled. Narrow by length and mood, or open Favourites and Needs review.",
      },
      {
        page: "sfx",
        target: "sfx-list",
        placement: "top",
        title: "Audition fast",
        body: "Click a sound to select it — with “Play on select” on, it plays straight away. ↑ ↓ moves, Space plays, F favourites, L loops. You can also drag any row straight into your editor.",
      },
      {
        page: "sfx",
        target: "sfx-waveform",
        placement: "left",
        title: "Waveform & player",
        body: "Click the waveform to jump to any point. Loop and volume are right below it.",
      },
      {
        page: "sfx",
        target: "sfx-drag",
        placement: "left",
        title: "Into your editor",
        body: "Drag this handle into Premiere, DaVinci Resolve, Final Cut or Finder. It hands over the original file — nothing is copied.",
      },
      {
        page: "sfx",
        target: "sfx-classify-form",
        placement: "left",
        title: "Fix anything, instantly",
        body: "Change the category, mood, tags and “good for” scenes. Anything you edit is marked “Set by you” and is never overwritten by a later sort.",
      },
      {
        page: "sfx",
        target: "sfx-license",
        placement: "left",
        title: "Is it safe to use?",
        body: "Every sound gets a license flag: Cleared, Credit required, Restricted (e.g. non-commercial) or Unknown. It's read from tags inside the file, a note next to the sound, license or readme files in its folders, and file names. Filter by it on the left before you publish — and treat Unknown as not free to use.",
      },
      {
        page: "sfx",
        target: "sfx-ai",
        placement: "bottom",
        title: "Sort with AI",
        body: "Keyword sorting happens automatically and offline. For better results, let Claude or ChatGPT categorise everything — with an API key, or by using the Claude / Codex app you're already signed in to. You'll see the size of the run before it starts, and can cancel any time.",
      },
      {
        page: "sfx",
        target: "sfx-ai-settings",
        placement: "bottom",
        title: "Connect a provider",
        body: "Use an API key (encrypted in your system keychain) or pick “Claude app login” / “ChatGPT login” to reuse the subscription you already have. Only file names, folder names and audio measurements are sent — never the audio itself.",
      },
      {
        page: "sfx",
        target: "sfx-write-tags",
        placement: "bottom",
        title: "Tags inside the files",
        body: "Your sorting normally lives in this app's index. This button can also embed it into the audio files themselves — category, UCS CatID, tags and scenes — so Premiere, Resolve and other sound tools can read it. It rewrites files in place, so it asks first.",
      },
      {
        page: "sfx",
        target: "sfx-export",
        placement: "bottom",
        title: "Take it with you",
        body: "Export the whole library — categories, tags, scenes and notes — as a CSV spreadsheet.",
      },
    ],
  },

  images: {
    id: "images",
    title: "Image Compressor",
    blurb: "Make images smaller without making them look worse.",
    steps: [
      {
        page: "images",
        target: "img-preview",
        placement: "right",
        title: "Drop in images",
        body: "Drag photos or whole folders anywhere on this screen, or press ⌘⇧O. JPEG, PNG, WebP, HEIC (iPhone), AVIF, TIFF and BMP all work.",
      },
      {
        page: "images",
        target: "img-preview",
        placement: "right",
        title: "Before and after",
        body: "Drag the divider to compare the original with the compressed version. Press Z or double-click to zoom to actual pixels — that's where compression shows first. The size you'd save is shown underneath, live.",
      },
      {
        page: "images",
        target: "img-settings",
        placement: "left",
        title: "Choose how small",
        body: "Pick a quality, or give a target like 500 KB and the app finds the best quality that fits — handy for upload limits. Resize the longest side for big savings, and switch to WebP for the smallest files.",
      },
      {
        page: "images",
        target: "img-redact",
        placement: "bottom",
        title: "Hide what's private",
        body: "Sharing a passport, ID card or bank statement? Press Redact (or R) and drag black boxes over numbers, names, signatures or faces. The boxes are burned into the saved pixels — nothing underneath can be recovered — and the copy is named “-redacted”. “Use on all images” copies the boxes to every scan with the same layout.",
      },
      {
        page: "images",
        target: "img-list",
        placement: "top",
        title: "Your batch",
        body: "Every image uses the same settings. Click one to preview it, or use ↑ and ↓. After compressing, each row shows the new size; click it to find the file.",
      },
      {
        page: "images",
        target: "img-save",
        placement: "left",
        title: "Safe by design",
        body: "New files go next to the originals with “-compressed” in the name, or into a folder you choose. Originals are never touched, and camera and GPS data are stripped from the copies.",
      },
    ],
  },
  tracking: {
    id: "tracking",
    title: "Tracking Overlays",
    blurb: "Motion-tracked overlay videos, made on your Mac.",
    steps: [
      {
        page: "tracking",
        target: "trk-engine",
        placement: "left",
        title: "One-time setup",
        body: "Tracking uses Google's MediaPipe, which runs locally — free, offline, no API key. The first time, press Set up to install it into the app's own Python environment (about 150 MB). It needs Python 3.9–3.12 on your Mac.",
      },
      {
        page: "tracking",
        target: "trk-clip",
        placement: "right",
        title: "Open a clip",
        body: "Drop a video here or press Open. Phone footage is fine — rotation and HDR are handled, and the overlays come out at the clip's exact size, frame rate and length.",
      },
      {
        page: "tracking",
        target: "trk-trackers",
        placement: "top",
        title: "Choose what to track",
        body: "Lips, a fingertip or a pen tip — pick several and each becomes its own layer. For a pen, pause where the cap is clearly visible and click it with “Pick pen colour”.",
      },
      {
        page: "tracking",
        target: "trk-style",
        placement: "left",
        title: "Make it yours",
        body: "Pick a look (white hexagon, neon green, cyan…), change the accent colour, glow and line weight, and press Preview style to see one frame before rendering. The first preview tracks the clip; the render reuses that work.",
      },
      {
        page: "tracking",
        target: "trk-options",
        placement: "left",
        title: "Captions and outputs",
        body: "Auto-transcribe speech into a translated “read from the lips” caption layer, flip mirrored front-camera handwriting, and add WebM copies, a combined layer or a preview MP4.",
      },
      {
        page: "tracking",
        target: "trk-run",
        placement: "left",
        title: "Stack them in your editor",
        body: "Files land next to the clip in a “-overlays” folder: transparent ProRes 4444 layers you place above the clip at the same start frame. To zoom, nest the clip with the tracked layers and zoom the nest; keep captions outside.",
      },
    ],
  },
};

export const TOUR_ORDER = ["overview", "download", "frames", "sfx", "images", "tracking"];

// The tour offered the first time each page is opened.
export const PAGE_TOUR = {
  download: "download",
  frames: "frames",
  sfx: "sfx",
  images: "images",
  tracking: "tracking",
};
