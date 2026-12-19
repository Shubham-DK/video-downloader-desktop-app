const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("api", {
  getDefaultFolder: () => ipcRenderer.invoke("settings:get-folder"),
  browseFolder: () => ipcRenderer.invoke("dialog:browse-folder"),
  browseFile: () => ipcRenderer.invoke("dialog:browse-file"),
  fetchInfo: (url) => ipcRenderer.invoke("ytdlp:info", url),
  startDownload: (payload) => ipcRenderer.invoke("job:start-download", payload),
  startConvert: (payload) => ipcRenderer.invoke("job:start-convert", payload),
  reveal: (filepath) => ipcRenderer.invoke("job:reveal", filepath),
  cancelJob: (jobId) => ipcRenderer.invoke("job:cancel", jobId),
  trashFile: (filepath) => ipcRenderer.invoke("file:trash", filepath),
  listCaptures: (videoPath) => ipcRenderer.invoke("frames:list-captures", videoPath),
  buildCaptureThumbs: (payload) => ipcRenderer.invoke("frames:capture-thumbs", payload),
  cancelFrameWork: () => ipcRenderer.invoke("frames:cancel-work"),
  onCaptureThumb: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("frames:capture-thumb", listener);
    return () => ipcRenderer.removeListener("frames:capture-thumb", listener);
  },
  getToolVersions: () => ipcRenderer.invoke("tools:versions"),
  getAppVersion: () => ipcRenderer.invoke("app:version"),
  onJobUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("job:update", listener);
    return () => ipcRenderer.removeListener("job:update", listener);
  },

  // Frame grabber
  browseVideo: () => ipcRenderer.invoke("dialog:browse-video"),
  openVideoPath: (filepath) => ipcRenderer.invoke("frames:open-path", filepath),
  buildFilmstrip: (payload) => ipcRenderer.invoke("frames:filmstrip", payload),
  frameSnapshot: (payload) => ipcRenderer.invoke("frames:snapshot", payload),
  captureFrame: (payload) => ipcRenderer.invoke("frames:capture", payload),
  readPhoto: (filepath) => ipcRenderer.invoke("photo:read", filepath),
  savePhoto: (payload) => ipcRenderer.invoke("photo:save", payload),
  writeClipboardImage: (bytes) => ipcRenderer.invoke("clipboard:write-image", bytes),
  getFramePrefs: () => ipcRenderer.invoke("frames:get-prefs"),
  setFramePrefs: (patch) => ipcRenderer.invoke("frames:set-prefs", patch),
  onFilmstripThumb: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("frames:thumb", listener);
    return () => ipcRenderer.removeListener("frames:thumb", listener);
  },

  // Sound Library
  sfxState: () => ipcRenderer.invoke("sfx:state"),
  sfxPickFolder: () => ipcRenderer.invoke("sfx:pick-folder"),
  sfxSetRoot: (folder) => ipcRenderer.invoke("sfx:set-root", folder),
  sfxScan: () => ipcRenderer.invoke("sfx:scan"),
  sfxUpdate: (rel, patch) => ipcRenderer.invoke("sfx:update", { rel, patch }),
  sfxEstimate: (opts) => ipcRenderer.invoke("sfx:estimate", opts),
  sfxClassify: (opts) => ipcRenderer.invoke("sfx:classify", opts),
  sfxCancel: () => ipcRenderer.invoke("sfx:cancel"),
  sfxAiGet: () => ipcRenderer.invoke("sfx:ai-get"),
  sfxAiCliStatus: () => ipcRenderer.invoke("sfx:ai-cli-status"),
  sfxAiModels: () => ipcRenderer.invoke("sfx:ai-models"),
  sfxWriteTags: (rels) => ipcRenderer.invoke("sfx:write-tags", { rels }),
  sfxLicenseScan: () => ipcRenderer.invoke("sfx:license-scan"),
  sfxAiSet: (payload) => ipcRenderer.invoke("sfx:ai-set", payload),
  sfxAiTest: () => ipcRenderer.invoke("sfx:ai-test"),
  sfxPreview: (rel) => ipcRenderer.invoke("sfx:preview", rel),
  sfxExportCsv: () => ipcRenderer.invoke("sfx:export-csv"),
  sfxStartDrag: (filepath) => ipcRenderer.send("sfx:drag-start", filepath),
  onSfxProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("sfx:progress", listener);
    return () => ipcRenderer.removeListener("sfx:progress", listener);
  },
  onSfxRows: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("sfx:rows", listener);
    return () => ipcRenderer.removeListener("sfx:rows", listener);
  },

  // Image compressor
  imagesBrowse: () => ipcRenderer.invoke("images:browse"),
  imagesExpand: (paths) => ipcRenderer.invoke("images:expand", paths),
  imagesRead: (filepath) => ipcRenderer.invoke("images:read", filepath),
  imagesEncodePng: (payload) => ipcRenderer.invoke("images:encode-png", payload),
  imagesSave: (payload) => ipcRenderer.invoke("images:save", payload),
  imagesPickFolder: () => ipcRenderer.invoke("images:pick-folder"),
  imagesGetPrefs: () => ipcRenderer.invoke("images:get-prefs"),
  imagesSetPrefs: (patch) => ipcRenderer.invoke("images:set-prefs", patch),

  // Tracking overlays
  trackingStatus: () => ipcRenderer.invoke("tracking:status"),
  trackingStyles: () => ipcRenderer.invoke("tracking:styles"),
  trackingSetup: (opts) => ipcRenderer.invoke("tracking:setup", opts),
  trackingRun: (payload) => ipcRenderer.invoke("tracking:run", payload),
  trackingStill: (payload) => ipcRenderer.invoke("tracking:still", payload),
  trackingCancel: (jobId) => ipcRenderer.invoke("tracking:cancel", jobId),
  trackingCancelAll: () => ipcRenderer.invoke("tracking:cancel-all"),
  trackingRuns: () => ipcRenderer.invoke("tracking:runs"),
  trackingClearFinished: () => ipcRenderer.invoke("tracking:clear-finished"),
  trackingConcurrency: (n) => ipcRenderer.invoke("tracking:concurrency", n),
  trackingPlan: (payload) => ipcRenderer.invoke("tracking:plan", payload),
  trackingListOutputs: (videoPath, root) => ipcRenderer.invoke("tracking:list-outputs", videoPath, root),
  trackingGetPrefs: () => ipcRenderer.invoke("tracking:get-prefs"),
  trackingSetPrefs: (patch) => ipcRenderer.invoke("tracking:set-prefs", patch),
  openFolder: (folder) => ipcRenderer.invoke("tracking:open-folder", folder),
  onTrackingUpdate: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("tracking:update", listener);
    return () => ipcRenderer.removeListener("tracking:update", listener);
  },

  writeClipboard: (text) => ipcRenderer.invoke("clipboard:write", text),
  readClipboard: () => ipcRenderer.invoke("clipboard:read"),

  // UI prefs
  getUiPrefs: () => ipcRenderer.invoke("ui:get-prefs"),
  setUiPrefs: (patch) => ipcRenderer.invoke("ui:set-prefs", patch),
  onMenuAction: (callback) => {
    const l = (_e, action) => callback(action);
    ipcRenderer.on("menu:action", l);
    return () => ipcRenderer.removeListener("menu:action", l);
  },
  // webUtils is the supported way to read a dropped file's real path.
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (e) {
      return file.path || "";
    }
  },
});
