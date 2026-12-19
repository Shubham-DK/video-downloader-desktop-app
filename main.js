const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const backend = require("./lib/backend");
const frames = require("./lib/frames");
const images = require("./lib/images");
const sfx = require("./lib/sfx");
const sfxAi = require("./lib/ai");
const tracking = require("./lib/tracking");

app.setName("Creator Toolkit");

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    title: "Creator Toolkit",
    titleBarStyle: "hiddenInset",
    backgroundColor: "#0b0e14",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Vite serves the renderer with hot reload in dev; production loads the
  // bundle Vite emitted into dist-renderer/.
  const devServer = process.env.ELECTRON_RENDERER_URL;
  if (devServer) {
    mainWindow.loadURL(devServer);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "dist-renderer", "index.html"));
  }
  buildAppMenu();
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// The Sound Library index is saved on a short debounce; flush it on the way
// out so the last few edits aren't lost.
app.on("before-quit", () => sfx.flush());

// HEIC/TIFF files are converted to PNG in a temp folder for the compressor.
app.on("will-quit", () => images.cleanup());

// Tracking engine runs live in their own process groups (so a cancel reaches
// the worker processes too), which also means they would outlive the app.
app.on("will-quit", () => tracking.cancelAll());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---------- Menu ----------

function sendMenuAction(action) {
  if (mainWindow) mainWindow.webContents.send("menu:action", action);
}

function buildAppMenu() {
  const template = [];

  if (process.platform === "darwin") {
    template.push({
      label: "Creator Toolkit",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }

  template.push({
    label: "File",
    submenu: [
      {
        label: "Open Video…",
        accelerator: "CmdOrCtrl+O",
        click: () => sendMenuAction("open-video"),
      },
      {
        label: "Convert a File…",
        click: () => sendMenuAction("convert-file"),
      },
      {
        label: "Choose SFX Folder…",
        click: () => sendMenuAction("sfx-choose-folder"),
      },
      {
        label: "Compress Images…",
        accelerator: "CmdOrCtrl+Shift+O",
        click: () => sendMenuAction("images-add"),
      },
      { type: "separator" },
      {
        label: "Close Video",
        accelerator: "CmdOrCtrl+Shift+W",
        click: () => sendMenuAction("close-video"),
      },
      { type: "separator" },
      {
        label: "Show Frames Folder",
        click: () => sendMenuAction("reveal-frames"),
      },
    ],
  });

  // Required, not optional: setting a custom application menu replaces the
  // default one, and ⌘X/⌘C/⌘V only work because these roles are registered.
  // Without an Edit menu, pasting into any text input silently does nothing.
  template.push({
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      ...(process.platform === "darwin"
        ? [{ role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" }]
        : [{ role: "delete" }, { type: "separator" }, { role: "selectAll" }]),
    ],
  });

  template.push({
    label: "Capture",
    submenu: [
      {
        label: "Capture Frame",
        accelerator: "CmdOrCtrl+Shift+C",
        click: () => sendMenuAction("capture"),
      },
      { type: "separator" },
      {
        label: "Previous Frame  ←",
        click: () => sendMenuAction("step-back"),
      },
      {
        label: "Next Frame  →",
        click: () => sendMenuAction("step-forward"),
      },
      {
        label: "Back 10 Frames  ⇧←",
        click: () => sendMenuAction("step-back-10"),
      },
      {
        label: "Forward 10 Frames  ⇧→",
        click: () => sendMenuAction("step-forward-10"),
      },
      { type: "separator" },
      {
        label: "Play / Pause  Space",
        click: () => sendMenuAction("play-pause"),
      },
    ],
  });

  template.push({
    label: "View",
    submenu: [
      {
        label: "Download & Convert",
        accelerator: "CmdOrCtrl+1",
        click: () => sendMenuAction("page-download"),
      },
      {
        label: "Frame Grabber",
        accelerator: "CmdOrCtrl+2",
        click: () => sendMenuAction("page-frames"),
      },
      {
        label: "Sound Library",
        accelerator: "CmdOrCtrl+3",
        click: () => sendMenuAction("page-sfx"),
      },
      {
        label: "Image Compressor",
        accelerator: "CmdOrCtrl+4",
        click: () => sendMenuAction("page-images"),
      },
      {
        label: "Tracking Overlays",
        accelerator: "CmdOrCtrl+5",
        click: () => sendMenuAction("page-tracking"),
      },
      { type: "separator" },
      {
        label: "Toggle Theme",
        accelerator: "CmdOrCtrl+Shift+L",
        click: () => sendMenuAction("toggle-theme"),
      },
      { type: "separator" },
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  });

  template.push({
    label: "Window",
    submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
  });

  template.push({
    label: "Help",
    submenu: [
      {
        label: "Take the App Tour",
        click: () => sendMenuAction("tour-overview"),
      },
      {
        label: "Download & Convert Tour",
        click: () => sendMenuAction("tour-download"),
      },
      {
        label: "Frame Grabber Tour",
        click: () => sendMenuAction("tour-frames"),
      },
      {
        label: "Sound Library Tour",
        click: () => sendMenuAction("tour-sfx"),
      },
      {
        label: "Image Compressor Tour",
        click: () => sendMenuAction("tour-images"),
      },
      {
        label: "Tracking Overlays Tour",
        click: () => sendMenuAction("tour-tracking"),
      },
      { type: "separator" },
      {
        label: "What's New",
        click: () => sendMenuAction("whats-new"),
      },
      { type: "separator" },
      {
        label: "Creator Toolkit Help",
        click: () => {
          dialog.showMessageBox(mainWindow, {
            type: "info",
            title: "Creator Toolkit",
            message: "Creator Toolkit",
            detail: "A local desktop tool for downloading, converting, grabbing frames from video, organising sound effects, shrinking images, and making motion-tracked overlays. No account is required; the optional AI sorting in the Sound Library only contacts the provider you configure.",
          });
        },
      },
    ],
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- IPC ----------

ipcMain.handle("settings:get-folder", () => backend.getDefaultFolder());

ipcMain.handle("dialog:browse-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return { cancelled: true };
  const folder = result.filePaths[0];
  backend.rememberFolder(folder);
  return { folder };
});

ipcMain.handle("dialog:browse-file", async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"] });
  if (result.canceled || !result.filePaths[0]) return { cancelled: true };
  const filepath = result.filePaths[0];
  return { path: filepath, name: path.basename(filepath) };
});

ipcMain.handle("ytdlp:info", async (_event, url) => {
  try {
    return await backend.fetchInfo(url);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("job:start-download", (_event, payload) => {
  if (payload.folder) backend.rememberFolder(payload.folder);
  const jobId = backend.newJobId();
  backend.startDownload(
    payload,
    (patch) => {
      if (mainWindow) mainWindow.webContents.send("job:update", { jobId, ...patch });
    },
    jobId
  );
  return { job_id: jobId };
});

ipcMain.handle("job:start-convert", (_event, payload) => {
  if (payload.folder) backend.rememberFolder(payload.folder);
  const jobId = backend.newJobId();
  backend.startConvert(
    payload,
    (patch) => {
      if (mainWindow) mainWindow.webContents.send("job:update", { jobId, ...patch });
    },
    jobId
  );
  return { job_id: jobId };
});

ipcMain.handle("job:cancel", (_event, jobId) => backend.cancelJob(jobId));

ipcMain.handle("tools:versions", () => backend.getToolVersions());

ipcMain.handle("app:version", () => app.getVersion());

ipcMain.handle("job:reveal", (_event, filepath) => {
  if (filepath) shell.showItemInFolder(filepath);
  return { ok: true };
});

// ---------- Frame grabber ----------

const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "mpg", "mpeg", "wmv", "flv", "ts", "m2ts"];

ipcMain.handle("dialog:browse-video", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: [{ name: "Video", extensions: VIDEO_EXTENSIONS }, { name: "All files", extensions: ["*"] }],
  });
  if (result.canceled || !result.filePaths[0]) return { cancelled: true };
  return describeVideo(result.filePaths[0]);
});

ipcMain.handle("frames:open-path", (_event, filepath) => describeVideo(filepath));

async function describeVideo(filepath) {
  try {
    const info = await frames.probeVideo(filepath);
    return {
      path: filepath,
      name: path.basename(filepath),
      url: pathToFileURL(filepath).href,
      captureFolder: frames.captureFolderFor(filepath),
      overlayFolder: tracking.overlayFolderFor(filepath),
      ...info,
    };
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

// Each filmstrip request carries a reqId so the renderer can ignore thumbnails
// from a strip it has already abandoned (new file, or a resize-driven redraw).
let filmstripToken = 0;

ipcMain.handle("frames:filmstrip", async (event, { path: filepath, count, duration, height, reqId }) => {
  filmstripToken += 1;
  const myToken = filmstripToken;
  const cancelled = () => myToken !== filmstripToken || event.sender.isDestroyed();

  try {
    await frames.extractFilmstrip(
      filepath,
      { count, duration, height: height || 72 },
      (index, dataUri, time) => {
        if (cancelled()) return;
        event.sender.send("frames:thumb", { reqId, index, dataUri, time });
      },
      cancelled
    );
  } catch (e) {
    if (!cancelled()) return { error: e.message || String(e) };
  }
  return { ok: true, done: !cancelled() };
});

ipcMain.handle("frames:snapshot", async (_event, { path: filepath, time }) => {
  try {
    return { dataUri: await frames.snapshot(filepath, time) };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("frames:capture", async (_event, { path: filepath, time, format, crop, hdr }) => {
  try {
    return await frames.captureFrame(filepath, time, format, crop, hdr);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

// ---------- Capture editor ----------

// The editor needs the pixels in the renderer, but a file:// image taints a
// canvas and blocks getImageData, so the bytes travel over IPC instead.
ipcMain.handle("photo:read", (_event, filepath) => {
  try {
    if (!/\.(png|jpe?g)$/i.test(String(filepath))) return { error: "Only PNG and JPEG captures can be edited." };
    const buf = fs.readFileSync(filepath);
    return { bytes: buf, mime: /\.png$/i.test(filepath) ? "image/png" : "image/jpeg" };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("photo:save", (_event, { source, bytes, format }) => {
  try {
    return frames.saveEdited(source, Buffer.from(bytes), format);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("clipboard:write-image", (_event, bytes) => {
  const img = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (img.isEmpty()) return { error: "Could not read that image." };
  clipboard.writeImage(img);
  return { ok: true };
});

// Read through the main process: navigator.clipboard needs a secure context
// and a permission prompt, neither of which applies to a file:// renderer.
ipcMain.handle("clipboard:write", (_event, text) => {
  clipboard.writeText(String(text || ""));
  return true;
});

ipcMain.handle("clipboard:read", () => clipboard.readText());

ipcMain.handle("frames:list-captures", (_event, videoPath) => {
  try {
    return { captures: frames.listCaptures(videoPath) };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

// Bumping both tokens makes every in-flight ffmpeg worker see itself as
// cancelled, so closing a video doesn't leave a filmstrip or thumbnail pass
// grinding away on a file nobody is looking at any more.
ipcMain.handle("frames:cancel-work", () => {
  filmstripToken += 1;
  captureThumbToken += 1;
  return { ok: true };
});

let captureThumbToken = 0;

ipcMain.handle("frames:capture-thumbs", async (event, { paths, height, reqId }) => {
  captureThumbToken += 1;
  const myToken = captureThumbToken;
  const cancelled = () => myToken !== captureThumbToken || event.sender.isDestroyed();

  try {
    await frames.buildCaptureThumbs(paths, height, (index, thumb) => {
      if (cancelled()) return;
      event.sender.send("frames:capture-thumb", { reqId, index, thumb });
    }, cancelled);
  } catch (e) {
    if (!cancelled()) return { error: e.message || String(e) };
  }
  return { ok: true };
});

// Trash rather than unlink: deleting a capture should be recoverable from
// Finder if the user hits the button by accident.
ipcMain.handle("file:trash", async (_event, filepath) => {
  try {
    await shell.trashItem(filepath);
    return { ok: true };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("frames:get-prefs", () => backend.getFramePrefs());
ipcMain.handle("frames:set-prefs", (_event, patch) => backend.setFramePrefs(patch));

// ---------- Image compressor ----------

ipcMain.handle("images:browse", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose images or folders to compress",
    properties: ["openFile", "openDirectory", "multiSelections"],
    filters: [{ name: "Images", extensions: images.IMAGE_EXTENSIONS }],
  });
  if (result.canceled || !result.filePaths.length) return { cancelled: true };
  return images.expandPaths(result.filePaths);
});

ipcMain.handle("images:expand", (_event, paths) => images.expandPaths(Array.isArray(paths) ? paths : []));

ipcMain.handle("images:read", async (_event, filepath) => {
  try {
    return await images.readImage(filepath);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("images:encode-png", async (_event, { bytes, quantize }) => {
  try {
    return { bytes: await images.encodePng(bytes, quantize) };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("images:save", (_event, payload) => {
  try {
    return images.saveCompressed(payload);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("images:pick-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Save compressed images to…",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return { cancelled: true };
  return { folder: result.filePaths[0] };
});

ipcMain.handle("images:get-prefs", () => images.getImagePrefs());
ipcMain.handle("images:set-prefs", (_event, patch) => images.setImagePrefs(patch));

// ---------- Tracking overlays ----------

// One update channel for all three job kinds (engine setup, render, style
// still); `kind` tells the renderer which one a patch belongs to.
function startTrackingJob(kind, fn, payload) {
  const jobId = backend.newJobId();
  fn(payload || {}, (patch) => sendToRenderer("tracking:update", { jobId, kind, ...patch }), jobId);
  return { job_id: jobId };
}

ipcMain.handle("tracking:status", async () => {
  try {
    return await tracking.engineStatus();
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("tracking:styles", () => {
  try {
    return { styles: tracking.listStyles() };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("tracking:setup", (_event, opts) => startTrackingJob("setup", tracking.setupEngine, opts));
ipcMain.handle("tracking:still", (_event, payload) => startTrackingJob("still", tracking.styleStill, payload));
ipcMain.handle("tracking:cancel", (_event, jobId) => tracking.cancelJob(jobId));
ipcMain.handle("tracking:cancel-all", () => tracking.cancelAll());
ipcMain.handle("tracking:runs", () => tracking.listRuns());
ipcMain.handle("tracking:clear-finished", () => tracking.clearFinished());
ipcMain.handle("tracking:concurrency", (_event, n) => (n ? tracking.setConcurrency(n) : tracking.getConcurrency()));

ipcMain.handle("tracking:plan", async (_event, payload) => {
  try {
    return await tracking.planRun(payload || {});
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

const GB = 1024 ** 3;
const fmtGB = (b) => `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB`;

// Everything that needs a decision from the user happens here, before the
// run is queued: a read-only source folder, earlier overlays for the same
// clip, and disk space for ProRes 4444.
ipcMain.handle("tracking:run", async (_event, payload) => {
  try {
    const status = await tracking.engineStatus();
    if (!status.ready) return { error: "Set up the tracking engine first." };
    if (!status.encoders.prores) {
      return { error: "Your ffmpeg can't write ProRes 4444 (prores_ks). Reinstall it with: brew reinstall ffmpeg" };
    }
    if (payload.captions && payload.captions.mode === "auto" && !status.captions) {
      return { error: "Captions need the speech-to-text add-on. Press “Add captions support” first." };
    }
    const req = { ...payload, webm: payload.webm && status.encoders.vp9, preview: payload.preview && status.encoders.x264 };
    let plan = await tracking.planRun(req);

    if (!plan.writable) {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: "Choose where to save the overlays",
        message: `The folder holding ${path.basename(req.path)} is read-only. Choose another folder for the overlays.`,
        properties: ["openDirectory", "createDirectory"],
      });
      if (res.canceled || !res.filePaths[0]) return { cancelled: true };
      plan = await tracking.planRun({ ...req, outRoot: path.join(res.filePaths[0], path.basename(plan.defaultRoot)) });
      if (!plan.writable) return { error: "That folder isn't writable either." };
    }

    let decision = "new";
    if (plan.existing.length) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: "question",
        buttons: ["Replace", "Keep Both", "Cancel"],
        defaultId: 0,
        cancelId: 2,
        message: `${path.basename(req.path)} already has ${plan.existing.join(" + ")} overlays.`,
        detail:
          "Replace overwrites those layers (the tracking is reused, so it's faster). Keep Both writes a new “-overlays (2)” folder and leaves the old one alone.",
      });
      if (response === 2) return { cancelled: true };
      decision = response === 0 ? "replace" : "keep";
    }

    if (plan.free !== null && plan.estimate > plan.free) {
      await dialog.showMessageBox(mainWindow, {
        type: "warning",
        message: "Not enough disk space",
        detail: `These overlays could need up to ${fmtGB(plan.estimate)} (ProRes 4444 with transparency), and only ${fmtGB(plan.free)} is free on that disk. Free some space, choose fewer layers, or trim the clip.`,
      });
      return { cancelled: true };
    }
    const long = (plan.source.duration || 0) > 600;
    if (plan.estimate > 20 * GB || (plan.free !== null && plan.estimate > plan.free * 0.5) || long) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: "warning",
        buttons: ["Continue", "Cancel"],
        defaultId: 0,
        cancelId: 1,
        message: `This will write up to ${fmtGB(plan.estimate)}.`,
        detail: `ProRes 4444 with transparency is large — roughly 15 MB per second of 4K per layer.${long ? " This is a long clip, so tracking will also take a while." : ""}${plan.free !== null ? ` ${fmtGB(plan.free)} is free.` : ""}`,
      });
      if (response === 1) return { cancelled: true };
    }

    const trackers = (req.trackers || []).filter((t) => status.modes.includes(t));
    const root = tracking.prepareRoot(plan.root, trackers, decision);
    const jobId = backend.newJobId();
    tracking.enqueueRun(
      { ...req, trackers, outRoot: root, source: plan.source },
      (job) => sendToRenderer("tracking:update", { jobId, kind: "run", job }),
      jobId
    );
    return { job_id: jobId, root };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("tracking:list-outputs", (_event, videoPath, root) => {
  try {
    return tracking.listOutputs(videoPath, root);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("tracking:open-folder", async (_event, folder) => {
  if (!folder || !fs.existsSync(folder)) return { error: "That folder doesn't exist yet." };
  const err = await shell.openPath(folder);
  return err ? { error: err } : { ok: true };
});

ipcMain.handle("tracking:get-prefs", () => tracking.getPrefs());
ipcMain.handle("tracking:set-prefs", (_event, patch) => tracking.setPrefs(patch || {}));

// ---------- UI prefs (theme, etc.) ----------

ipcMain.handle("ui:get-prefs", () => backend.getFramePrefs().ui || {});
ipcMain.handle("ui:set-prefs", (_e, patch) => {
  const cur = backend.getFramePrefs().ui || {};
  const next = { ...cur, ...patch };
  backend.setFramePrefs({ ui: next });
  return next;
});

// ---------- Sound Library ----------

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

const sfxEvents = {
  onProgress: (p) => sendToRenderer("sfx:progress", p),
  onRows: (rows) => sendToRenderer("sfx:rows", rows),
};

ipcMain.handle("sfx:state", () => ({
  root: sfx.getRoot(),
  rows: sfx.getRoot() ? sfx.allRows() : [],
  ai: sfxAi.getConfig(),
}));

ipcMain.handle("sfx:pick-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose your sound effects folder",
    defaultPath: app.getPath("desktop"),
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return { cancelled: true };
  sfx.setRoot(result.filePaths[0]);
  return { root: result.filePaths[0] };
});

ipcMain.handle("sfx:set-root", (_event, folder) => {
  try {
    if (!fs.statSync(folder).isDirectory()) return { error: "Drop a folder, not a file." };
  } catch (e) {
    return { error: "That folder isn't available." };
  }
  sfx.setRoot(folder);
  return { root: folder };
});

ipcMain.handle("sfx:scan", async () => {
  try {
    return await sfx.scan(sfxEvents);
  } catch (e) {
    return { error: e.message || String(e), rows: sfx.allRows() };
  }
});

ipcMain.handle("sfx:update", (_event, { rel, patch }) => sfx.updateEntry(rel, patch || {}));

ipcMain.handle("sfx:estimate", (_event, opts) => sfx.estimateRun(opts || {}));

ipcMain.handle("sfx:classify", async (_event, opts) => {
  try {
    return await sfx.classifyRun(opts || {}, sfxEvents);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:cancel", () => {
  sfx.cancelClassify();
  return { ok: true };
});

ipcMain.handle("sfx:ai-get", () => sfxAi.getConfig());
ipcMain.handle("sfx:ai-cli-status", () => sfxAi.cliStatus());
ipcMain.handle("sfx:ai-models", async () => {
  try {
    return { models: await sfxAi.listModels() };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:write-tags", async (_event, opts) => {
  try {
    return await sfx.writeTags({ rels: (opts && opts.rels) || [] }, sfxEvents);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});
ipcMain.handle("sfx:license-scan", async () => {
  try {
    return await sfx.licenseScan({ ...sfxEvents, force: true });
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:ai-set", (_event, payload) => {
  try {
    return { config: sfxAi.setConfig(payload || {}) };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:ai-test", async () => {
  try {
    return await sfxAi.test();
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:preview", async (_event, rel) => {
  try {
    return { url: await sfx.previewFor(rel) };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

ipcMain.handle("sfx:export-csv", async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "Export sound library",
    defaultPath: path.join(app.getPath("desktop"), "sfx-library.csv"),
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (result.canceled || !result.filePath) return { cancelled: true };
  try {
    fs.writeFileSync(result.filePath, sfx.toCsv());
    return { path: result.filePath };
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

// Dragging a row into Premiere/Resolve/Final Cut: the renderer cancels the DOM
// drag and asks the main process to start a native file drag instead.
let dragIconCache = null;
function dragIcon() {
  if (!dragIconCache) {
    const size = 28;
    const buf = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i += 1) {
      buf[i * 4] = 0xf0; // B
      buf[i * 4 + 1] = 0x9a; // G
      buf[i * 4 + 2] = 0x38; // R
      buf[i * 4 + 3] = 0xd0; // A
    }
    dragIconCache = nativeImage.createFromBitmap(buf, { width: size, height: size });
  }
  return dragIconCache;
}

ipcMain.on("sfx:drag-start", (event, filepath) => {
  const root = sfx.getRoot();
  if (!root || typeof filepath !== "string" || !filepath.startsWith(root + path.sep)) return;
  event.sender.startDrag({ file: filepath, icon: dragIcon() });
});
