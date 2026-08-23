const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const backend = require("./lib/backend");
const frames = require("./lib/frames");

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
            detail: "A local desktop tool for downloading, converting, and grabbing frames from video. No account or network service required.",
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

ipcMain.handle("frames:capture", async (_event, { path: filepath, time, format, crop }) => {
  try {
    return await frames.captureFrame(filepath, time, format, crop);
  } catch (e) {
    return { error: e.message || String(e) };
  }
});

// Read through the main process: navigator.clipboard needs a secure context
// and a permission prompt, neither of which applies to a file:// renderer.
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

// ---------- UI prefs (theme, etc.) ----------

ipcMain.handle("ui:get-prefs", () => backend.getFramePrefs().ui || {});
ipcMain.handle("ui:set-prefs", (_e, patch) => {
  const cur = backend.getFramePrefs().ui || {};
  const next = { ...cur, ...patch };
  backend.setFramePrefs({ ui: next });
  return next;
});
