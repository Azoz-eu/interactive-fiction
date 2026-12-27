import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const MEDIA_ROOT = path.resolve(process.env.MEDIA_DIR ?? path.join(process.cwd(), "media"));
export const MEDIA_LIMITS = Object.freeze({
  image: 5 * 1024 * 1024,
  video: 30 * 1024 * 1024,
});

const MEDIA_RULES = {
  image: {
    folder: "scene-images",
    maxBytes: MEDIA_LIMITS.image,
    types: {
      jpeg: { extension: "jpg", contentType: "image/jpeg" },
      png: { extension: "png", contentType: "image/png" },
      webp: { extension: "webp", contentType: "image/webp" },
    },
  },
  video: {
    folder: "story-videos",
    maxBytes: MEDIA_LIMITS.video,
    types: {
      mp4: { extension: "mp4", contentType: "video/mp4" },
      webm: { extension: "webm", contentType: "video/webm" },
    },
  },
};

export class MediaValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function hasBytes(buffer, bytes, offset = 0) {
  return buffer.length >= offset + bytes.length && bytes.every((byte, index) => buffer[offset + index] === byte);
}

function detectType(buffer) {
  if (hasBytes(buffer, [0xff, 0xd8, 0xff])) return "jpeg";
  if (hasBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.length >= 8 && buffer.toString("ascii", 4, 8) === "ftyp") return "mp4";
  if (hasBytes(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return "webm";
  return null;
}

export function validateUpload(file, kind) {
  const rules = MEDIA_RULES[kind];
  if (!rules || !file?.buffer || !Buffer.isBuffer(file.buffer)) {
    throw new MediaValidationError("a media file is required");
  }
  if (file.size > rules.maxBytes || file.buffer.length > rules.maxBytes) {
    throw new MediaValidationError(`${kind} file exceeds the ${rules.maxBytes / (1024 * 1024)} MB limit`);
  }
  const type = detectType(file.buffer);
  const definition = type ? rules.types[type] : undefined;
  if (!definition) {
    const accepted = kind === "image" ? "JPEG, PNG or WebP" : "MP4 or WebM";
    throw new MediaValidationError(`file content must be a valid ${accepted} file`);
  }
  return { ...definition, type };
}

export async function saveMedia(buffer, definition, kind) {
  const folder = MEDIA_RULES[kind]?.folder;
  if (!folder || !definition?.extension) throw new Error("unsupported media storage target");
  await mkdir(path.join(MEDIA_ROOT, folder), { recursive: true });
  const reference = `${folder}/${randomUUID()}.${definition.extension}`;
  const absolutePath = resolveMediaPath(reference);
  await writeFile(absolutePath, buffer, { flag: "wx" });
  return reference;
}

export function resolveMediaPath(reference) {
  if (typeof reference !== "string" || !/^(scene-images|story-videos)\/[a-f0-9-]+\.(jpg|png|webp|mp4|webm)$/.test(reference)) {
    throw new Error("invalid stored media reference");
  }
  const resolved = path.resolve(MEDIA_ROOT, reference);
  const root = MEDIA_ROOT.endsWith(path.sep) ? MEDIA_ROOT : MEDIA_ROOT + path.sep;
  if (!resolved.startsWith(root)) throw new Error("media path escapes storage root");
  return resolved;
}

export async function removeMedia(reference) {
  if (!reference) return;
  await unlink(resolveMediaPath(reference)).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}
