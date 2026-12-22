import readExif from "exif-reader";
import sharp from "sharp";
import { HttpError } from "../utils/http.js";

const COLUMNS = 16;
const ROWS = 16;
const MAX_PIXELS = 50_000_000;

// The type is read from the file itself. The name and type the browser sends are ignored.
const isPhoto = (buffer) =>
  buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
  (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP");

// Draws the picture again as a new file. Location, camera details and anything hidden in the old file are left behind.
export const cleanPhoto = async (buffer, format = "jpeg") => {
  if (!isPhoto(buffer)) throw new HttpError(400, "Photos must be JPG, PNG or WebP images");
  try {
    const image = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .autoOrient()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
    if (format === "jpeg") image.flatten({ background: "#fff" });
    return await image.toFormat(format, { quality: 85 }).toBuffer();
  } catch {
    throw new HttpError(400, "This photo is damaged or too large. Please try another one.");
  }
};

// When the camera says the photo was taken, or null. Cameras store local time; without a zone we assume India.
export const takenAt = async (buffer) => {
  try {
    const { exif } = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
    const { Photo } = readExif(exif);
    const zone = /^[+-]\d\d:\d\d$/.test(Photo.OffsetTimeOriginal) ? Photo.OffsetTimeOriginal : "+05:30";
    const date = new Date(Photo.DateTimeOriginal.toISOString().replace("Z", zone));
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null; // most photos sent through chat apps have no date
  }
};

// A fingerprint of how the picture looks: is each spot darker than the one to its right?
// Resizing, compressing or brightening barely changes it. Plain pictures have no useful fingerprint.
export const fingerprint = async (buffer) => {
  const grey = sharp(await sharp(buffer).flatten({ background: "#fff" }).greyscale().toBuffer());
  if ((await grey.stats()).channels[0].stdev < 5) return null;
  const pixels = await grey.resize(COLUMNS + 1, ROWS, { fit: "fill" }).extractChannel(0).raw().toBuffer();
  let bits = "";
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLUMNS; x++) {
      const at = y * (COLUMNS + 1) + x;
      bits += pixels[at] < pixels[at + 1] ? "1" : "0";
    }
  }
  return bits;
};

// The fingerprint the picture would have if it were flipped left to right.
const mirrored = (bits) => {
  let flipped = "";
  for (let y = 0; y < ROWS; y++) {
    for (let x = COLUMNS - 1; x >= 0; x--) flipped += bits[y * COLUMNS + x] === "1" ? "0" : "1";
  }
  return flipped;
};

const differences = (a, b) => {
  let count = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) count++;
  return count;
};

export const distance = (a, b) => (a && b ? Math.min(differences(a, b), differences(mirrored(a), b)) : Infinity);
