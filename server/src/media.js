import { open, rm } from "node:fs/promises";

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

const MIME_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "video/x-m4v": "m4v",
  "video/x-matroska": "mkv",
};

export function extensionForMime(mimeType) {
  return MIME_EXTENSIONS[mimeType] || null;
}

export function mediaKindForMime(mimeType) {
  if (mimeType.startsWith("image/") && extensionForMime(mimeType)) return "photo";
  if (mimeType.startsWith("video/") && extensionForMime(mimeType)) return "video";
  return null;
}

export async function hasValidSignature(filePath, mimeType) {
  const file = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(32);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (mimeType === "image/webp") return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (["image/heic", "image/heif", "image/avif"].includes(mimeType)) {
      return bytes.toString("ascii", 4, 8) === "ftyp"
        && /^(hei|mif|avif)/.test(bytes.toString("ascii", 8, 12));
    }
    if (mimeType === "video/webm" || mimeType === "video/x-matroska") {
      return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    }
    if (["video/mp4", "video/quicktime", "video/3gpp", "video/3gpp2", "video/x-m4v"].includes(mimeType)) {
      return bytes.toString("ascii", 4, 8) === "ftyp";
    }
    return false;
  } finally {
    await file.close();
  }
}

export async function removeUploadedFile(filePath) {
  if (filePath) await rm(filePath, { force: true });
}
