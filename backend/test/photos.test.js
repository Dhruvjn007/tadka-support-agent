import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import sharp from "sharp";
import { picture, setup } from "./helpers.js";
import { distance, fingerprint } from "../services/images.js";
import { checkWaitingRefunds } from "../services/refundCheck.js";
import { assess } from "../services/refundSignals.js";

let t;
let reader; // stands in for the assistant service
const REPORT = {
  description: "A roll with dark spots.", shows_food: true, dish_match: "yes", problem_visible: "yes", edited: "no",
  of_a_screen: "no", confidence: 0.9, model: "test",
};

before(async () => {
  t = await setup();
  reader = { calls: [], status: 200, report: REPORT };
  reader.server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    reader.calls.push({ path: req.url, secret: req.headers.authorization, body: JSON.parse(body) });
    res.writeHead(reader.status, { "content-type": "application/json" }).end(JSON.stringify(reader.report));
  });
  await new Promise((resolve) => reader.server.listen(0, "127.0.0.1", resolve));
  process.env.AGENT_URL = `http://127.0.0.1:${reader.server.address().port}`;
  process.env.PHOTO_CHECK_SECRET = "photo-secret";
});
after(async () => {
  reader?.server.closeAllConnections();
  reader?.server.close();
  await t?.teardown();
});

let count = 0;
const request = async (photo, { as = t.asha, reason = "bad_quality", order } = {}) => {
  if (!order) {
    ({ order } = await t.order(as, [[t.roll, 2]]));
    await t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status: "Delivered" } });
  }
  const form = new FormData();
  Object.entries({
    orderId: String(order._id), restaurantId: String(t.rolls._id), reason, description: "It had mould",
    idempotencyKey: `photo-${++count}`, items: JSON.stringify(t.items([t.roll, 1])),
  }).forEach(([name, value]) => form.set(name, value));
  if (photo) form.append("photos", new Blob([photo]), "p.jpg");
  const res = await t.request("POST", "/refund/request", { as, body: form });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { order, id: res.body.data._id, body: res.body.data };
};
const settled = async (id, done = (check) => check.state !== "waiting") => {
  for (let i = 0; i < 100; i++) {
    const refund = await t.Refund.findById(id).lean();
    if (done(refund.check)) return refund;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The check did not finish");
};
const ownerSees = async (id) =>
  (await t.request("GET", "/refund/list", { as: t.rollsOwner })).body.data.find((refund) => refund._id === id).check;

test("stored photos have no location, camera or other hidden data", async () => {
  const original = await (await picture("exif")).jpeg()
    .withExif({ IFD0: { Model: "SecretCamera" }, IFD2: { DateTimeOriginal: "2020:01:01 10:00:00" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "26/1 55/1 0/1" } })
    .toBuffer();
  assert.ok((await sharp(original).metadata()).exif && original.includes("SecretCamera"), "the test photo has hidden data");
  const { id } = await request(original);
  const refund = await settled(id);
  const stored = await fs.readFile(path.join(process.env.REFUND_PHOTO_DIR, refund.photos[0]));
  const meta = await sharp(stored).metadata();
  assert.deepEqual([meta.format, meta.exif, meta.xmp, meta.iptc], ["jpeg", undefined, undefined, undefined]);
  assert.ok(!stored.includes("SecretCamera"));
  assert.ok(refund.check.reasons.some((reason) => /camera's date is before/.test(reason)));
});

test("the owner gets hints; the customer and the assistant never do", async () => {
  reader.calls.length = 0;
  const { id, body } = await request(await (await picture("hints")).jpeg().toBuffer());
  assert.equal(body.check, undefined);
  await settled(id);
  const hints = await ownerSees(id);
  assert.deepEqual([hints.state, hints.level, hints.description], ["done", "low", REPORT.description]);
  assert.ok(hints.reasons.includes("The photo shows the problem described"));

  const [call] = reader.calls;
  assert.deepEqual([call.path, call.secret], ["/photo-check", "Bearer photo-secret"]);
  assert.deepEqual(Object.keys(call.body).sort(), ["description", "dishes", "photos", "reason"], "nothing about who asked");
  assert.deepEqual(call.body.dishes, ["Roll"]);

  const { token } = (await t.request("POST", "/agent/session", { as: t.asha, body: {} })).body;
  const mine = await t.request("GET", "/refund/mine", { as: t.asha });
  const orders = await t.request("GET", "/agent/orders", { headers: { authorization: `Bearer ${token}` } });
  assert.deepEqual([mine.status, orders.status], [200, 200]);
  for (const res of [mine, orders]) assert.doesNotMatch(JSON.stringify(res.body), /photoFacts|fingerprint|reasons|"level"|dark spots/);
});

test("a photo used for another order is found, even after small edits", async () => {
  const photo = await picture("reused");
  const first = await request(await photo.jpeg().toBuffer(), { as: t.ravi });
  assert.equal((await settled(first.id)).check.level, "low");
  const edited = await photo.clone().flop().modulate({ brightness: 1.1 }).jpeg({ quality: 50 }).toBuffer();
  const again = await settled((await request(edited, { as: t.ravi })).id);
  assert.equal(again.check.level, "high");
  assert.match(again.check.reasons[0], /this customer's earlier request/);
  const other = await settled((await request(edited, { as: await t.makeUser() })).id);
  assert.match(other.check.reasons[0], /another account/);
  assert.equal((await settled(first.id)).check.level, "low", "the first request is not blamed for later ones");
});

test("one photo may be used twice for the same order", async () => {
  const user = await t.makeUser();
  const photo = await (await picture("two dishes")).jpeg().toBuffer();
  const { order, id } = await request(photo, { as: user });
  await settled(id);
  await t.request("POST", `/refund/${id}/decide`, { as: t.rollsOwner, body: { decision: "reject", note: "Other dish please" } });
  assert.equal((await settled((await request(photo, { as: user, order })).id)).check.level, "low");
});

test("a picture from the menu is recognised", async () => {
  const name = `test-${Date.now()}.png`;
  const file = path.join("uploads", name);
  await fs.writeFile(file, await (await picture("menu")).png().toBuffer());
  try {
    await t.Food.updateOne({ _id: t.roll._id }, { image: name });
    const refund = await settled((await request(await (await picture("menu")).resize(200).jpeg().toBuffer(), { as: await t.makeUser() })).id);
    assert.ok(refund.check.reasons.includes("The photo looks the same as a picture on the menu"));
  } finally {
    await fs.rm(file, { force: true });
  }
});

test("a busy photo reader never blocks a request, and is asked again", async () => {
  const user = await t.makeUser();
  reader.status = 503;
  const { id } = await request(await (await picture("busy")).jpeg().toBuffer(), { as: user });
  const waiting = await settled(id, (check) => check.level && check.attempts === 1 && check.nextAt > Date.now() && check.nextAt < Date.now() + 70000);
  assert.equal(waiting.check.state, "waiting");
  assert.equal((await ownerSees(id)).level, "low", "what is known already is shown");

  reader.status = 200;
  await checkWaitingRefunds();
  assert.equal((await t.Refund.findById(id)).check.state, "waiting", "not before it is due");
  await t.Refund.updateOne({ _id: id }, { "check.nextAt": new Date() });
  reader.calls.length = 0;
  await Promise.all([checkWaitingRefunds(), checkWaitingRefunds(), checkWaitingRefunds()]);
  assert.equal((await settled(id)).check.state, "done");
  assert.equal(reader.calls.length, 1, "parallel servers do the work once");
});

test("it gives up after a few tries, and the owner can still decide", async () => {
  reader.status = 503;
  const { id } = await request(await (await picture("down")).jpeg().toBuffer(), { as: await t.makeUser() });
  await settled(id, (check) => check.level);
  await t.Refund.updateOne({ _id: id }, { "check.attempts": 4, "check.nextAt": new Date() });
  await checkWaitingRefunds();
  assert.equal((await settled(id)).check.state, "unavailable");
  reader.status = 200;
  const res = await t.request("POST", `/refund/${id}/decide`, { as: t.rollsOwner, body: { decision: "approve" } });
  assert.equal(res.body.data.status, "refunded");
});

test("a request without a photo is checked without the reader", async () => {
  reader.calls.length = 0;
  const refund = await settled((await request(null, { as: await t.makeUser(), reason: "not_received" })).id);
  assert.deepEqual([refund.check.state, refund.check.level, reader.calls.length], ["done", "low", 0]);
});

test("the score follows the rules, and never accuses", () => {
  const now = Date.now();
  const base = { reason: "bad_quality", orderedAt: new Date(now - 3 * 3600000), deliveredAt: new Date(now - 3600000), requestedAt: new Date(now) };
  const level = (facts, report) => assess({ ...base, ...facts, ...(report && { report: { ...REPORT, ...report } }) });
  const cases = [
    ["low", {}, {}],
    ["low", {}, { problem_visible: "no" }], // cold food never shows
    ["medium", {}, { dish_match: "no" }],
    ["low", { reason: "wrong_item" }, { dish_match: "no" }], // that is the complaint itself
    ["low", { reason: "missing_item" }, { dish_match: "no" }],
    ["medium", { reason: "wrong_item" }, { problem_visible: "no" }],
    ["medium", { reason: "damaged" }, { problem_visible: "no" }],
    ["medium", {}, { shows_food: false }],
    ["medium", {}, { edited: "yes" }],
    ["unclear", {}, { dish_match: "no", confidence: 0.4 }], // an unsure model does not count
    ["unclear", {}, { dish_match: "unsure", problem_visible: "unsure" }],
    ["high", {}, { shows_food: false, confidence: 0.9 }, { sameAs: "other" }],
    ["high", { onMenu: true }],
    ["low", { otherRequests: 3 }],
    ["medium", { otherRequests: 6 }],
    ["low", { takenAt: [new Date(now - 10 * 3600000)] }], // clocks may be wrong by hours
    ["medium", { takenAt: [null, new Date(now - 48 * 3600000)] }],
    ["high", { otherRequests: 6 }, { of_a_screen: "yes" }],
  ];
  for (const [expected, facts, report, more] of cases) {
    const result = level({ ...facts, ...more }, report);
    assert.equal(result.level, expected, JSON.stringify([facts, report, result]));
    assert.doesNotMatch(result.reasons.join(" "), /fraud|fake|cheat|lie|lying|scam|suspicious/i);
  }
});

test("fingerprints: copies are close, other pictures and plain ones are not", async () => {
  const print = async (image) => fingerprint(await image.jpeg().toBuffer());
  const one = await print(await picture("one"));
  assert.ok(distance(one, await print((await picture("one")).resize(150))) < 40);
  assert.ok(distance(one, await print(await picture("two"))) > 80);
  const plain = await fingerprint(await sharp({ create: { width: 90, height: 90, channels: 3, background: "#222" } }).png().toBuffer());
  assert.equal(plain, null);
  assert.equal(distance(plain, plain), Infinity);
});

test("menu photos are checked by content and stored clean", async () => {
  const add = async (bytes) => {
    const form = new FormData();
    Object.entries({ name: "New", description: "New", price: "10", category: "Rolls", restaurantId: String(t.rolls._id) })
      .forEach(([name, value]) => form.set(name, value));
    form.append("image", new Blob([bytes], { type: "image/png" }), "x.png");
    return t.request("POST", "/food/add", { as: t.rollsOwner, body: form });
  };
  assert.equal((await add(Buffer.from("<script>alert(1)</script>"))).status, 400);
  const res = await add(await (await picture("dish")).png().toBuffer());
  assert.equal(res.status, 201);
  const file = path.join("uploads", res.body.data.image);
  try {
    assert.equal((await sharp(await fs.readFile(file)).metadata()).format, "webp");
  } finally {
    await fs.rm(file, { force: true });
  }
});
