import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../utils/http.js";

export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// Outside "uploads", which is public. These photos are only for the customer, the owner and admins.
export const photoDir = () => path.resolve(process.env.REFUND_PHOTO_DIR || "private/refund-photos");

// The type is read from the file itself. The name and type the browser sends are ignored.
const extensionOf = (buffer) => {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return ".jpg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return ".webp";
  throw new HttpError(400, "Photos must be JPG, PNG or WebP images");
};

export const savePhotos = async (buffers) => {
  const files = buffers.map((buffer) => ({ name: `${crypto.randomUUID()}${extensionOf(buffer)}`, buffer }));
  await fs.mkdir(photoDir(), { recursive: true });
  await Promise.all(files.map(({ name, buffer }) => fs.writeFile(path.join(photoDir(), name), buffer)));
  return files.map((file) => file.name);
};

export const deletePhotos = (names) =>
  Promise.all(names.map((name) => fs.rm(path.join(photoDir(), name), { force: true })));
