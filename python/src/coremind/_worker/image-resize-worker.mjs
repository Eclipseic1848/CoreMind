// node_modules/@earendil-works/pi-coding-agent/dist/utils/image-resize-worker.js
import { parentPort } from "node:worker_threads";

// node_modules/@earendil-works/pi-coding-agent/dist/utils/exif-orientation.js
function readOrientationFromTiff(bytes, tiffStart) {
  if (tiffStart + 8 > bytes.length)
    return 1;
  const byteOrder = bytes[tiffStart] << 8 | bytes[tiffStart + 1];
  const le = byteOrder === 18761;
  const read16 = (pos) => {
    if (le)
      return bytes[pos] | bytes[pos + 1] << 8;
    return bytes[pos] << 8 | bytes[pos + 1];
  };
  const read32 = (pos) => {
    if (le)
      return bytes[pos] | bytes[pos + 1] << 8 | bytes[pos + 2] << 16 | bytes[pos + 3] << 24;
    return (bytes[pos] << 24 | bytes[pos + 1] << 16 | bytes[pos + 2] << 8 | bytes[pos + 3]) >>> 0;
  };
  const ifdOffset = read32(tiffStart + 4);
  const ifdStart = tiffStart + ifdOffset;
  if (ifdStart + 2 > bytes.length)
    return 1;
  const entryCount = read16(ifdStart);
  for (let i = 0; i < entryCount; i++) {
    const entryPos = ifdStart + 2 + i * 12;
    if (entryPos + 12 > bytes.length)
      return 1;
    if (read16(entryPos) === 274) {
      const value = read16(entryPos + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
function findJpegTiffOffset(bytes) {
  let offset = 2;
  while (offset < bytes.length - 1) {
    if (bytes[offset] !== 255)
      return -1;
    const marker = bytes[offset + 1];
    if (marker === 255) {
      offset++;
      continue;
    }
    if (marker === 225) {
      if (offset + 4 >= bytes.length)
        return -1;
      const segmentStart = offset + 4;
      if (segmentStart + 6 > bytes.length)
        return -1;
      if (hasExifHeader(bytes, segmentStart))
        return segmentStart + 6;
    }
    if (offset + 4 > bytes.length)
      return -1;
    const length = bytes[offset + 2] << 8 | bytes[offset + 3];
    offset += 2 + length;
  }
  return -1;
}
function findWebpTiffOffset(bytes) {
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const chunkSize = bytes[offset + 4] | bytes[offset + 5] << 8 | bytes[offset + 6] << 16 | bytes[offset + 7] << 24;
    const dataStart = offset + 8;
    if (chunkId === "EXIF") {
      if (dataStart + chunkSize > bytes.length)
        return -1;
      const tiffStart = chunkSize >= 6 && hasExifHeader(bytes, dataStart) ? dataStart + 6 : dataStart;
      return tiffStart;
    }
    offset = dataStart + chunkSize + chunkSize % 2;
  }
  return -1;
}
function hasExifHeader(bytes, offset) {
  return bytes[offset] === 69 && bytes[offset + 1] === 120 && bytes[offset + 2] === 105 && bytes[offset + 3] === 102 && bytes[offset + 4] === 0 && bytes[offset + 5] === 0;
}
function getExifOrientation(bytes) {
  let tiffOffset = -1;
  if (bytes.length >= 2 && bytes[0] === 255 && bytes[1] === 216) {
    tiffOffset = findJpegTiffOffset(bytes);
  } else if (bytes.length >= 12 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
    tiffOffset = findWebpTiffOffset(bytes);
  }
  if (tiffOffset === -1)
    return 1;
  return readOrientationFromTiff(bytes, tiffOffset);
}
function rotate90(photon, image, dstIndex) {
  const w = image.get_width();
  const h = image.get_height();
  const src = image.get_raw_pixels();
  const dst = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const srcIdx = (y * w + x) * 4;
      const dstIdx = dstIndex(x, y, w, h) * 4;
      dst[dstIdx] = src[srcIdx];
      dst[dstIdx + 1] = src[srcIdx + 1];
      dst[dstIdx + 2] = src[srcIdx + 2];
      dst[dstIdx + 3] = src[srcIdx + 3];
    }
  }
  return new photon.PhotonImage(dst, h, w);
}
function applyExifOrientation(photon, image, originalBytes) {
  const orientation = getExifOrientation(originalBytes);
  if (orientation === 1)
    return image;
  switch (orientation) {
    case 2:
      photon.fliph(image);
      return image;
    case 3:
      photon.fliph(image);
      photon.flipv(image);
      return image;
    case 4:
      photon.flipv(image);
      return image;
    case 5: {
      const rotated = rotate90(photon, image, (x, y, _w, h) => x * h + (h - 1 - y));
      photon.fliph(rotated);
      return rotated;
    }
    case 6:
      return rotate90(photon, image, (x, y, _w, h) => x * h + (h - 1 - y));
    case 7: {
      const rotated = rotate90(photon, image, (x, y, w, h) => (w - 1 - x) * h + y);
      photon.fliph(rotated);
      return rotated;
    }
    case 8:
      return rotate90(photon, image, (x, y, w, h) => (w - 1 - x) * h + y);
    default:
      return image;
  }
}

// node_modules/@earendil-works/pi-coding-agent/dist/utils/photon.js
import { createRequire } from "module";
import * as path from "path";
import { fileURLToPath } from "url";
var require2 = createRequire(import.meta.url);
var fs = require2("fs");
var WASM_FILENAME = "photon_rs_bg.wasm";
var photonModule = null;
var loadPromise = null;
function pathOrNull(file) {
  if (typeof file === "string") {
    return file;
  }
  if (file instanceof URL) {
    return fileURLToPath(file);
  }
  return null;
}
function getFallbackWasmPaths() {
  const execDir = path.dirname(process.execPath);
  return [
    path.join(execDir, WASM_FILENAME),
    path.join(execDir, "photon", WASM_FILENAME),
    path.join(process.cwd(), WASM_FILENAME)
  ];
}
function patchPhotonWasmRead() {
  const originalReadFileSync = fs.readFileSync.bind(fs);
  const fallbackPaths = getFallbackWasmPaths();
  const mutableFs = fs;
  const patchedReadFileSync = ((...args) => {
    const [file, options] = args;
    const resolvedPath = pathOrNull(file);
    if (resolvedPath?.endsWith(WASM_FILENAME)) {
      try {
        return originalReadFileSync(...args);
      } catch (error) {
        const err = error;
        if (err?.code && err.code !== "ENOENT") {
          throw error;
        }
        for (const fallbackPath of fallbackPaths) {
          if (!fs.existsSync(fallbackPath)) {
            continue;
          }
          if (options === void 0) {
            return originalReadFileSync(fallbackPath);
          }
          return originalReadFileSync(fallbackPath, options);
        }
        throw error;
      }
    }
    return originalReadFileSync(...args);
  });
  try {
    mutableFs.readFileSync = patchedReadFileSync;
  } catch {
    Object.defineProperty(fs, "readFileSync", {
      value: patchedReadFileSync,
      writable: true,
      configurable: true
    });
  }
  return () => {
    try {
      mutableFs.readFileSync = originalReadFileSync;
    } catch {
      Object.defineProperty(fs, "readFileSync", {
        value: originalReadFileSync,
        writable: true,
        configurable: true
      });
    }
  };
}
async function loadPhoton() {
  if (photonModule) {
    return photonModule;
  }
  if (loadPromise) {
    return loadPromise;
  }
  loadPromise = (async () => {
    const restoreReadFileSync = patchPhotonWasmRead();
    try {
      photonModule = await import("./vendor/pi-tools/photon.cjs");
      return photonModule;
    } catch {
      photonModule = null;
      return photonModule;
    } finally {
      restoreReadFileSync();
    }
  })();
  return loadPromise;
}

// node_modules/@earendil-works/pi-coding-agent/dist/utils/image-resize-core.js
var IMAGE_RESIZE_WORKER_RESPONSE_TYPE = "pi:image-resize-response";
var DEFAULT_MAX_BYTES = 4.5 * 1024 * 1024;
var DEFAULT_OPTIONS = {
  maxWidth: 2e3,
  maxHeight: 2e3,
  maxBytes: DEFAULT_MAX_BYTES,
  jpegQuality: 80
};
function encodeCandidate(buffer, mimeType) {
  const data = Buffer.from(buffer).toString("base64");
  return {
    data,
    encodedSize: Buffer.byteLength(data, "utf-8"),
    mimeType
  };
}
async function resizeImageInProcess(inputBytes, mimeType, options) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const inputBase64Size = Math.ceil(inputBytes.byteLength / 3) * 4;
  const photon = await loadPhoton();
  if (!photon) {
    return null;
  }
  let image;
  try {
    let tryEncodings = function(width, height, jpegQualities) {
      const resized = photon.resize(image, width, height, photon.SamplingFilter.Lanczos3);
      try {
        const candidates = [encodeCandidate(resized.get_bytes(), "image/png")];
        for (const quality of jpegQualities) {
          candidates.push(encodeCandidate(resized.get_bytes_jpeg(quality), "image/jpeg"));
        }
        return candidates;
      } finally {
        resized.free();
      }
    };
    const rawImage = photon.PhotonImage.new_from_byteslice(inputBytes);
    image = applyExifOrientation(photon, rawImage, inputBytes);
    if (image !== rawImage)
      rawImage.free();
    const originalWidth = image.get_width();
    const originalHeight = image.get_height();
    const format = mimeType.split("/")[1] ?? "png";
    if (originalWidth <= opts.maxWidth && originalHeight <= opts.maxHeight && inputBase64Size < opts.maxBytes) {
      return {
        data: Buffer.from(inputBytes).toString("base64"),
        mimeType: mimeType || `image/${format}`,
        originalWidth,
        originalHeight,
        width: originalWidth,
        height: originalHeight,
        wasResized: false
      };
    }
    let targetWidth = originalWidth;
    let targetHeight = originalHeight;
    if (targetWidth > opts.maxWidth) {
      targetHeight = Math.round(targetHeight * opts.maxWidth / targetWidth);
      targetWidth = opts.maxWidth;
    }
    if (targetHeight > opts.maxHeight) {
      targetWidth = Math.round(targetWidth * opts.maxHeight / targetHeight);
      targetHeight = opts.maxHeight;
    }
    const qualitySteps = Array.from(/* @__PURE__ */ new Set([opts.jpegQuality, 85, 70, 55, 40]));
    let currentWidth = targetWidth;
    let currentHeight = targetHeight;
    while (true) {
      const [png, jpeg, ...lowerQualityJpegs] = tryEncodings(currentWidth, currentHeight, qualitySteps);
      const preferred = jpeg && jpeg.encodedSize < png.encodedSize ? [jpeg, png] : [png, jpeg];
      for (const candidate of [...preferred, ...lowerQualityJpegs]) {
        if (candidate && candidate.encodedSize < opts.maxBytes) {
          return {
            data: candidate.data,
            mimeType: candidate.mimeType,
            originalWidth,
            originalHeight,
            width: currentWidth,
            height: currentHeight,
            wasResized: true
          };
        }
      }
      if (currentWidth === 1 && currentHeight === 1) {
        break;
      }
      const nextWidth = currentWidth === 1 ? 1 : Math.max(1, Math.floor(currentWidth * 0.75));
      const nextHeight = currentHeight === 1 ? 1 : Math.max(1, Math.floor(currentHeight * 0.75));
      if (nextWidth === currentWidth && nextHeight === currentHeight) {
        break;
      }
      currentWidth = nextWidth;
      currentHeight = nextHeight;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (image) {
      image.free();
    }
  }
}

// node_modules/@earendil-works/pi-coding-agent/dist/utils/image-resize-worker.js
function isResizeImageWorkerRequest(value) {
  if (!value || typeof value !== "object")
    return false;
  const record = value;
  return record.inputBytes instanceof Uint8Array && typeof record.mimeType === "string";
}
var port = parentPort;
if (!port) {
  throw new Error("image resize worker requires parentPort");
}
port.once("message", (message) => {
  void (async () => {
    try {
      if (!isResizeImageWorkerRequest(message)) {
        throw new Error("Invalid image resize worker request");
      }
      const result = await resizeImageInProcess(message.inputBytes, message.mimeType, message.options);
      const response = { type: IMAGE_RESIZE_WORKER_RESPONSE_TYPE, result };
      port.postMessage(response);
    } catch (error) {
      const response = {
        type: IMAGE_RESIZE_WORKER_RESPONSE_TYPE,
        error: error instanceof Error ? error.message : String(error)
      };
      port.postMessage(response);
    }
  })();
});
