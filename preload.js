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
  getFramePrefs: () => ipcRenderer.invoke("frames:get-prefs"),
  setFramePrefs: (patch) => ipcRenderer.invoke("frames:set-prefs", patch),
  onFilmstripThumb: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("frames:thumb", listener);
    return () => ipcRenderer.removeListener("frames:thumb", listener);
  },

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
