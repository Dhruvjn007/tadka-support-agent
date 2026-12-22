import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { picture, setup } from "./helpers.js";
import { fakeProvider } from "../payments/fakeProvider.js";
import { setStripeForTests, stripeProvider } from "../payments/stripeProvider.js";

let t;
before(async () => { t = await setup(); });
after(() => t?.teardown());

const PNG = await (await picture("food")).png().toBuffer();
let keys = 0;

const ask = (as, order, { items, photos = [PNG], ...fields } = {}) => {
  const form = new FormData();
  const values = {
    orderId: String(order._id), restaurantId: String(t.rolls._id), reason: "bad_quality", description: "It was cold",
    idempotencyKey: `key-${++keys}`, items: JSON.stringify(items || t.items([t.roll, 1])), ...fields,
  };
  Object.entries(values).forEach(([name, value]) => form.set(name, value));
  photos.forEach((photo, i) => form.append("photos", new Blob([photo], { type: "image/png" }), `p${i}.png`));
  return t.request("POST", "/refund/request", { as, body: form });
};
const decide = (as, refund, body) => t.request("POST", `/refund/${refund._id}/decide`, { as, body });
const deliver = (order) => t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status: "Delivered" } });

const delivered = async (lines, { card = false, as = t.asha, ...extra } = {}) => {
  const { order, body } = await t.order(as, lines, extra, card ? "/order/place" : undefined);
  if (card) {
    const session = new URL(body.session_url).searchParams.get("session");
    await t.request("POST", `/fake-payment/${session}`, { body: { action: "pay" } });
    await t.request("POST", "/order/verify", { as, body: { orderId: order._id } });
  }
  assert.equal((await deliver(order)).status, 200);
  return t.Order.findById(order._id);
};
const credit = async (user) => (await t.User.findById(user._id)).storeCreditPaise;

test("a request always waits for the owner, however small", async () => {
  const user = await t.makeUser();
  const order = await delivered([[t.roll, 1]], { as: user });
  const res = await ask(user, order);
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, "pending");
  assert.equal(res.body.data.requestedAmount, 149, "delivery is not refunded when food arrived");
  assert.equal(await credit(user), 0);
  assert.equal((await t.Order.findById(order._id)).subOrders[0].refundedAmount, 0);
});

test("a photo of the food is required, unless nothing arrived", async () => {
  const order = await delivered([[t.roll, 1]]);
  for (const reason of ["missing_item", "wrong_item", "bad_quality", "damaged"]) {
    const res = await ask(t.asha, order, { photos: [], reason });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /photo/);
  }
  const res = await ask(t.asha, order, { photos: [], reason: "not_received", items: [] });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.requestedAmount, 189, "includes delivery");
});

test("only real images within the limits are accepted", async () => {
  const order = await delivered([[t.roll, 1]]);
  assert.equal((await ask(t.asha, order, { photos: [Buffer.from("<script>alert(1)</script>")] })).status, 400);
  assert.equal((await ask(t.asha, order, { photos: [PNG.subarray(0, 200)] })).status, 400, "a broken file");
  assert.equal((await ask(t.asha, order, { photos: [PNG, PNG, PNG, PNG] })).status, 400);
  assert.equal((await ask(t.asha, order, { photos: [Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])] })).status, 400);
  // This used to lose the connection most of the time.
  const big = await Promise.all(Array.from({ length: 4 }, () => ask(t.asha, order, { photos: [Buffer.alloc(5.3 * 1024 * 1024)] })));
  assert.deepEqual(big.map((res) => res.body.message), Array(4).fill("Each photo must be 5 MB or smaller"));
});

test("only the customer's own, paid order within 24 hours of delivery", async () => {
  const { order: cooking } = await t.order(t.asha, [[t.roll, 1]]);
  assert.equal((await ask(t.asha, cooking)).status, 400, "not delivered");
  const order = await delivered([[t.roll, 1]]);
  assert.equal((await ask(undefined, order)).status, 401);
  assert.equal((await ask(t.ravi, order)).status, 404);
  assert.equal((await ask(t.asha, order, { restaurantId: String(t.sweets._id) })).status, 404);

  const hoursAgo = (h) => t.Order.updateOne({ _id: order._id }, { "subOrders.0.deliveredAt": new Date(Date.now() - h * 3600000) });
  await hoursAgo(24.1);
  assert.equal((await ask(t.asha, order)).status, 400, "too late");
  await hoursAgo(23.9);
  await t.Order.updateOne({ _id: order._id }, { payment: false });
  assert.equal((await ask(t.asha, order)).status, 400, "unpaid");
  await t.Order.updateOne({ _id: order._id }, { payment: true });
  assert.equal((await ask(t.asha, order)).status, 201);
});

test("the server sets the amount, less the discount, for dishes in the order", async () => {
  await t.Promo.create({ code: "TEN", type: "percent", value: 10 });
  const order = await delivered([[t.roll, 2], [t.cake, 1]], { promoCode: "TEN" });
  for (const items of [[], t.items([t.cake, 1]), t.items([t.roll, 3]), t.items([t.roll, 0]), t.items([t.roll, 1.5])]) {
    assert.ok([400, 409].includes((await ask(t.asha, order, { items })).status), JSON.stringify(items));
  }
  const res = await ask(t.asha, order, { requestedAmount: "9999", amount: "9999" });
  assert.equal(res.body.data.requestedAmount, 134.1);
});

test("the same request sent many times is one refund", async () => {
  const order = await delivered([[t.roll, 2]]);
  const same = await Promise.all(Array.from({ length: 5 }, () => ask(t.asha, order, { idempotencyKey: "same" })));
  assert.deepEqual(new Set(same.map((r) => r.status)), new Set([201]));
  assert.equal(new Set(same.map((r) => r.body.data._id)).size, 1);

  const other = await delivered([[t.roll, 2]]);
  const different = await Promise.all(Array.from({ length: 5 }, () => ask(t.asha, other)));
  assert.equal(different.filter((r) => r.status === 201).length, 1);
  assert.equal(await t.Refund.countDocuments({ orderId: other._id }), 1);

  const { photos } = await t.Refund.findOne({ orderId: other._id });
  const kept = (await t.Refund.find()).flatMap((r) => r.photos);
  assert.ok(kept.includes(photos[0]));
  assert.equal((await fs.readdir(process.env.REFUND_PHOTO_DIR)).length, kept.length, "photos of refused requests are deleted");
});

test("only that restaurant's owner can decide", async () => {
  const order = await delivered([[t.roll, 1]]);
  const refund = (await ask(t.asha, order)).body.data;
  for (const as of [t.asha, t.ravi, t.sweetsOwner, t.admin]) {
    assert.equal((await decide(as, refund, { decision: "approve" })).status, 403);
  }
  assert.equal((await decide(undefined, refund, { decision: "approve" })).status, 401);
  assert.equal((await t.Refund.findById(refund._id)).status, "pending");

  const seenBy = async (as) => (await t.request("GET", "/refund/list", { as })).body.data?.some((r) => r._id === refund._id);
  assert.equal(await seenBy(t.rollsOwner), true);
  assert.equal(await seenBy(t.sweetsOwner), false);
  assert.equal(await seenBy(t.admin), true);
  assert.equal((await t.request("GET", "/refund/list", { as: t.asha })).status, 403);
  const mine = async (as) => (await t.request("GET", "/refund/mine", { as })).body.data.some((r) => r._id === refund._id);
  assert.deepEqual([await mine(t.asha), await mine(t.ravi)], [true, false]);
});

test("photos are private", async () => {
  const order = await delivered([[t.roll, 1]]);
  const refund = (await ask(t.asha, order)).body.data;
  const get = (as, index = 0) => t.request("GET", `/refund/${refund._id}/photos/${index}`, { as });
  for (const as of [t.asha, t.rollsOwner, t.admin]) {
    const res = await get(as);
    assert.equal(res.status, 200);
    assert.equal(res.body.subarray(0, 3).toString("hex"), "ffd8ff");
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    assert.match(res.headers.get("cache-control"), /no-store/);
  }
  assert.equal((await get(undefined)).status, 401);
  for (const as of [t.ravi, t.sweetsOwner]) assert.equal((await get(as)).status, 404);
  assert.equal((await get(t.asha, 1)).status, 404);
});

test("cash orders are refunded as store credit, once, even with parallel clicks", async () => {
  const user = await t.makeUser();
  const order = await delivered([[t.roll, 2]], { as: user });
  const refund = (await ask(user, order)).body.data;
  const clicks = await Promise.all(Array.from({ length: 6 }, () => decide(t.rollsOwner, refund, { decision: "approve" })));
  assert.equal(clicks.filter((r) => r.status === 200).length, 1);
  assert.equal(clicks.filter((r) => r.status === 409).length, 5);
  assert.equal(await credit(user), 14900);
  assert.equal((await t.request("GET", "/refund/mine", { as: user })).body.storeCredit, 149);
  assert.equal((await t.Order.findById(order._id)).subOrders[0].refundedAmount, 149);
});

test("the owner can approve part of it or reject it, with a reason", async () => {
  const order = await delivered([[t.roll, 2]], { as: t.ravi });
  const first = (await ask(t.ravi, order)).body.data;
  for (const amount of [0, -5, 149.01, "149", null]) {
    assert.equal((await decide(t.rollsOwner, first, { decision: "approve", amount, note: "n" })).status, 400, String(amount));
  }
  assert.equal((await decide(t.rollsOwner, first, { decision: "approve", amount: 50 })).status, 400, "needs a reason");
  assert.equal((await decide(t.rollsOwner, first, { decision: "maybe" })).status, 400);
  const partial = await decide(t.rollsOwner, first, { decision: "approve", amount: 50, note: "Half was eaten" });
  assert.deepEqual([partial.body.data.status, partial.body.data.refundedAmount], ["refunded", 50]);

  const second = (await ask(t.ravi, order)).body.data;
  assert.equal((await decide(t.rollsOwner, second, { decision: "reject" })).status, 400, "needs a reason");
  const rejected = await decide(t.rollsOwner, second, { decision: "reject", note: "Photo shows a different dish" });
  assert.equal(rejected.body.data.status, "rejected");
  assert.equal((await decide(t.rollsOwner, second, { decision: "approve" })).status, 409);
  assert.equal(await credit(t.ravi), 5000);
  assert.equal((await ask(t.ravi, order)).status, 409, "each dish can be claimed once");
});

test("refunds never add up to more than was paid", async () => {
  const order = await delivered([[t.roll, 2]]);
  const refund = (await ask(t.asha, order)).body.data;
  const before = await credit(t.asha);
  await t.Order.updateOne({ _id: order._id }, { "subOrders.0.refundedAmount": 300 });
  assert.equal((await decide(t.rollsOwner, refund, { decision: "approve" })).status, 409);
  assert.equal((await t.Refund.findById(refund._id)).status, "pending", "nothing is half done");
  assert.equal(await credit(t.asha), before);
});

test("card orders are refunded to the card, and revenue goes down", async () => {
  const order = await delivered([[t.roll, 1], [t.cake, 1]], { card: true });
  const revenue = async () => (await t.request("GET", "/order/metrics/revenue", { as: t.admin })).body.data.summary.totalRevenue;
  const [creditBefore, revenueBefore] = [await credit(t.asha), await revenue()];
  const refund = (await ask(t.asha, order)).body.data;
  assert.equal(refund.method, "card");
  const res = await decide(t.rollsOwner, refund, { decision: "approve" });
  assert.equal(res.body.data.status, "refunded");
  const payment = await t.FakePayment.findOne({ orderId: String(order._id) });
  assert.deepEqual(payment.refunds.map((r) => r.amountPaise), [14900]);
  assert.equal((await t.Refund.findById(refund._id)).providerRefundId, payment.refunds[0].refundId);
  assert.equal(await credit(t.asha), creditBefore);
  assert.equal((revenueBefore - (await revenue())).toFixed(2), "149.00");
});

test("a failed card refund can be sent again without paying twice", async (ctx) => {
  const order = await delivered([[t.roll, 1]], { card: true });
  const refund = (await ask(t.asha, order)).body.data;
  const broken = ctx.mock.method(fakeProvider, "refund", async () => { throw new Error("provider down"); });
  assert.equal((await decide(t.rollsOwner, refund, { decision: "approve" })).body.data.status, "processing");
  const retry = (as) => t.request("POST", `/refund/${refund._id}/retry`, { as });
  assert.equal((await retry(t.rollsOwner)).status, 502);
  broken.mock.restore();

  assert.equal((await retry(t.sweetsOwner)).status, 403);
  await Promise.all(Array.from({ length: 4 }, () => retry(t.rollsOwner)));
  assert.equal((await t.Refund.findById(refund._id)).status, "refunded");
  assert.equal((await t.FakePayment.findOne({ orderId: String(order._id) })).refunds.length, 1);
  assert.equal((await retry(t.admin)).status, 409);
});

test("Stripe: a repeated refund finds the earlier one", async () => {
  const made = [];
  setStripeForTests({
    refunds: {
      list: async () => ({ data: made }),
      create: async (params) => { const r = { id: `re_${made.length + 1}`, status: "pending", ...params }; made.push(r); return r; },
    },
  });
  const input = { paymentId: "pi_1", amountPaise: 14900, idempotencyKey: "refund_1" };
  const first = await stripeProvider.refund(input);
  assert.deepEqual(await stripeProvider.refund(input), first);
  assert.equal(made.length, 1);
  assert.deepEqual([made[0].payment_intent, made[0].amount], ["pi_1", 14900]);
  made[0].status = "failed";
  assert.equal((await stripeProvider.refund(input)).refundId, "re_2");
});
