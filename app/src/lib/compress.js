// Image compression for the Image Compressor page. JPEG and WebP are encoded by
// Chromium itself (libjpeg-turbo / libwebp behind canvas.convertToBlob); PNG is
// drawn here and then handed to ffmpeg in the main process, which compresses it
// far harder than the canvas encoder and can quantise it to 256 colours.
//
// Drawing through a canvas also applies EXIF orientation (createImageBitmap's
// default) and drops all metadata — camera details and GPS location included.

export const FORMATS = {
  jpg: { label: "JPEG", mime: "image/jpeg" },
  webp: { label: "WebP", mime: "image/webp" },
  png: { label: "PNG", mime: "image/png" },
};

// Long-edge caps offered by the Resize control. Never upscales.
export const MAX_EDGES = [0, 3840, 2560, 2048, 1920, 1600, 1280, 1080, 800];

export function outputFormat(choice, ext) {
  if (choice !== "same") return choice;
  if (ext === "png") return "png";
  if (ext === "webp") return "webp";
  return "jpg"; // jpeg, heic, tiff, avif, bmp
}

export function fitSize(width, height, maxEdge) {
  const long = Math.max(width, height);
  if (!maxEdge || long <= maxEdge) return { width, height };
  const scale = maxEdge / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function formatBytes(bytes) {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1)} MB`;
}

// Reads a file's bytes over IPC (a file:// image would taint the canvas) and
// returns a Blob plus its oriented pixel size.
export async function loadSource(filepath) {
  const res = await window.api.imagesRead(filepath);
  if (res.error) throw new Error(res.error);
  const blob = new Blob([res.bytes], { type: res.mime });
  const bitmap = await createImageBitmap(blob);
  const source = { blob, width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return source;
}

export async function thumbnailUrl(source, height = 72) {
  const scale = Math.min(1, height / source.height);
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const bitmap = await createImageBitmap(source.blob, {
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: "medium",
  });
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close();
  return URL.createObjectURL(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 }));
}

async function drawCanvas(source, size, format, masks) {
  const resized = size.width !== source.width || size.height !== source.height;
  const bitmap = await createImageBitmap(
    source.blob,
    resized
      ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" }
      : undefined
  );
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  // JPEG has no alpha: without a fill, transparent pixels would turn black.
  if (format === "jpg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  // Redaction boxes replace the pixels before anything is encoded, so nothing
  // under them survives in the file. Edges are rounded outward to whole
  // pixels: fillRect on fractional coordinates would antialias the border
  // and let a sliver of the covered content bleed through at partial opacity.
  ctx.fillStyle = "#000000";
  for (const m of masks) {
    const x0 = Math.floor(m.x * size.width);
    const y0 = Math.floor(m.y * size.height);
    const x1 = Math.ceil((m.x + m.w) * size.width);
    const y1 = Math.ceil((m.y + m.h) * size.height);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  return canvas;
}

async function encodePng(canvas, quantize) {
  const raw = await canvas.convertToBlob({ type: "image/png" });
  const res = await window.api.imagesEncodePng({
    bytes: new Uint8Array(await raw.arrayBuffer()),
    quantize,
  });
  if (res.error) throw new Error(res.error);
  return new Blob([res.bytes], { type: "image/png" });
}

const encodeAt = (canvas, format, quality) =>
  canvas.convertToBlob({ type: FORMATS[format].mime, quality: quality / 100 });

// Binary-searches the highest quality whose output fits `targetBytes`. Seven
// encodes pin it to within 1 point on the 1–100 scale. If even the lowest
// quality is too big, returns that with `missed` set so the UI can suggest
// resizing instead.
async function encodeToTarget(canvas, format, targetBytes) {
  let lo = 1;
  let hi = 100;
  let best = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const blob = await encodeAt(canvas, format, mid);
    if (blob.size <= targetBytes) {
      best = { blob, quality: mid };
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best) return { ...best, missed: false };
  return { blob: await encodeAt(canvas, format, 1), quality: 1, missed: true };
}

// settings: { format: "same"|"jpg"|"webp"|"png", mode: "quality"|"target",
//             quality, targetKB, maxEdge, quantize }
// masks: redaction boxes, normalized 0..1 of the source picture.
export async function compress(source, ext, settings, masks = []) {
  const format = outputFormat(settings.format, ext);
  const size = fitSize(source.width, source.height, settings.maxEdge);
  const canvas = await drawCanvas(source, size, format, masks);

  let out;
  if (format === "png") {
    out = { blob: await encodePng(canvas, settings.quantize), quality: null, missed: false };
  } else if (settings.mode === "target") {
    out = await encodeToTarget(canvas, format, Math.max(1, settings.targetKB) * 1024);
  } else {
    out = {
      blob: await encodeAt(canvas, format, settings.quality),
      quality: settings.quality,
      missed: false,
    };
  }
  return { ...out, format, width: size.width, height: size.height };
}
