import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { cleanPhoto, fingerprint, takenAt } from "./images.js";

export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// Outside "uploads", which is public. These photos are only for the customer, the owner and admins.
export const photoDir = () => path.resolve(process.env.REFUND_PHOTO_DIR || "private/refund-photos");

export const readPhoto = (name) => fs.readFile(path.join(photoDir(), name));

// Keeps a clean copy of each photo, and what is needed later to check it.
export const savePhotos = async (buffers) => {
  const photos = await Promise.all(
    buffers.map(async (buffer) => {
      const image = await cleanPhoto(buffer);
      const [print, taken] = await Promise.all([fingerprint(image), takenAt(buffer)]);
      return { name: `${crypto.randomUUID()}.jpg`, image, fingerprint: print, takenAt: taken };
    })
  );
  await fs.mkdir(photoDir(), { recursive: true });
  await Promise.all(photos.map(({ name, image }) => fs.writeFile(path.join(photoDir(), name), image)));
  return photos.map(({ image: _image, ...photo }) => photo);
};

export const deletePhotos = (names) =>
  Promise.all(names.map((name) => fs.rm(path.join(photoDir(), name), { force: true })));
