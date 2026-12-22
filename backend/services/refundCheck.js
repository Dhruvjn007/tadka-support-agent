import path from "node:path";
import fs from "node:fs/promises";
import sharp from "sharp";
import foodModel from "../models/foodModel.js";
import orderModel from "../models/orderModel.js";
import refundModel from "../models/refundModel.js";
import { distance, fingerprint } from "./images.js";
import { readPhoto } from "./refundPhotos.js";
import { assess } from "./refundSignals.js";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
// Out of 256. Copies that were resized, brightened or flipped measured mostly under 60, different dishes never under 96.
const SAME_PICTURE = 60;
const LOOK_BACK_DAYS = 180;
const RETRY_MINUTES = [1, 5, 20, 60]; // Gemini is often busy for a while
const LEASE_MINUTES = 3; // if the server stops during a check, it is tried again after this

const looksLikeAny = (prints, others) => prints.some((a) => others.some((b) => distance(a, b) <= SAME_PICTURE));

// Another request for the same order may use the same photo: one picture can show two dishes.
const findSamePhoto = async (refund, prints) => {
  if (!prints.length) return null;
  // ponytail: reads every recent fingerprint. Fine for thousands of requests; a vector index is the next step.
  const earlier = refundModel
    .find(
      {
        _id: { $lt: refund._id },
        orderId: { $ne: refund.orderId },
        createdAt: { $gte: new Date(refund.createdAt - LOOK_BACK_DAYS * DAY) },
        "photoFacts.fingerprint": { $ne: null },
      },
      { userId: 1, photoFacts: 1 }
    )
    .lean()
    .cursor();
  let found = null;
  for await (const other of earlier) {
    if (!looksLikeAny(prints, other.photoFacts.map((photo) => photo.fingerprint))) continue;
    if (String(other.userId) === String(refund.userId)) return "same";
    found = "other";
  }
  return found;
};

const menuPicture = async (image) => {
  try {
    if (!/^https:\/\//.test(image)) return await fingerprint(await fs.readFile(path.join("uploads", path.basename(image))));
    const res = await fetch(image, { signal: AbortSignal.timeout(10000) });
    return res.ok ? await fingerprint(Buffer.from(await res.arrayBuffer())) : null;
  } catch {
    return null;
  }
};

const isMenuPicture = async (refund, prints) => {
  if (!prints.length) return false;
  const dishes = await foodModel.find({ restaurantId: refund.restaurantId }, { image: 1 }).lean();
  for (const { image } of dishes) if (looksLikeAny(prints, [await menuPicture(image)])) return true;
  return false;
};

const photoReader = () => {
  const { AGENT_URL, PHOTO_CHECK_SECRET, AGENT_ENABLED } = process.env;
  return AGENT_ENABLED !== "false" && AGENT_URL && PHOTO_CHECK_SECRET ? { url: AGENT_URL, secret: PHOTO_CHECK_SECRET } : null;
};

// The assistant service holds the Gemini key. It gets the photos and the complaint, but not who the customer is.
const describePhotos = async (refund) => {
  const { url, secret } = photoReader();
  const photos = await Promise.all(
    refund.photos.map(async (name) => {
      const small = await sharp(await readPhoto(name)).resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true });
      return (await small.jpeg({ quality: 80 }).toBuffer()).toString("base64");
    })
  );
  const res = await fetch(`${url.replace(/\/$/, "")}/photo-check`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    body: JSON.stringify({
      reason: refund.reason,
      description: refund.description,
      dishes: refund.items.map((item) => item.name),
      photos,
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`The photo reader answered ${res.status}`);
  return res.json();
};

const check = async (refund) => {
  const order = await orderModel.findById(refund.orderId).lean();
  const part = order?.subOrders.find((sub) => String(sub.restaurantId) === String(refund.restaurantId));
  const prints = refund.photoFacts.map((photo) => photo.fingerprint).filter(Boolean);
  const [sameAs, onMenu, otherRequests] = await Promise.all([
    findSamePhoto(refund, prints),
    isMenuPicture(refund, prints),
    refundModel.countDocuments({
      userId: refund.userId,
      _id: { $lt: refund._id },
      createdAt: { $gte: new Date(refund.createdAt - 30 * DAY) },
    }),
  ]);
  const facts = {
    reason: refund.reason,
    orderedAt: order?._id.getTimestamp(),
    deliveredAt: part?.deliveredAt,
    requestedAt: refund.createdAt,
    takenAt: refund.photoFacts.map((photo) => photo.takenAt),
    sameAs,
    onMenu,
    otherRequests,
  };
  const save = (fields) =>
    refundModel.updateOne(
      { _id: refund._id },
      { $set: Object.fromEntries(Object.entries(fields).map(([key, value]) => [`check.${key}`, value])) }
    );

  // What we can tell without a model is saved first, so the owner sees it at once.
  await save(assess(facts));
  if (!refund.photos.length) return save({ state: "done" });
  if (!photoReader()) return save({ state: "unavailable" });
  try {
    const report = await describePhotos(refund);
    await save({ ...assess({ ...facts, report }), report, state: "done" });
  } catch (error) {
    console.error(`Photos of refund ${refund._id} were not described:`, error.message);
    const wait = RETRY_MINUTES[refund.check.attempts - 1];
    await save(wait ? { nextAt: new Date(Date.now() + wait * MINUTE) } : { state: "unavailable" });
  }
};

// Checks every request that is due. Each is taken by one server at a time, and survives a restart.
export const checkWaitingRefunds = async () => {
  for (;;) {
    const refund = await refundModel.findOneAndUpdate(
      { status: "pending", "check.state": "waiting", "check.nextAt": { $lte: new Date() } },
      { $inc: { "check.attempts": 1 }, $set: { "check.nextAt": new Date(Date.now() + LEASE_MINUTES * MINUTE) } },
      { returnDocument: "after", sort: { _id: 1 } }
    );
    if (!refund) return;
    if (refund.check.attempts > RETRY_MINUTES.length + 1) {
      await refundModel.updateOne({ _id: refund._id }, { "check.state": "unavailable" });
      continue;
    }
    // One broken request must not stop the others. Its lease runs out and it is tried again.
    await check(refund).catch((error) => console.error(`Refund ${refund._id} was not checked:`, error.message));
  }
};

// The customer does not wait for this.
export const checkSoon = () => {
  checkWaitingRefunds().catch((error) => console.error("Refund checks stopped:", error.message));
};
