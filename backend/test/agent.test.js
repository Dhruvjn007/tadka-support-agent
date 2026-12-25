import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { picture, setup } from "./helpers.js";
import { AGENT_SCOPES, issueAgentToken } from "../middleware/agentAuth.js";

let t;
before(async () => { t = await setup(); });
after(() => t?.teardown());

const PNG = await (await picture("food")).png().toBuffer();
const agent = (user, scopes) => issueAgentToken(user._id, scopes).token;
const call = (user, method, path, body) => t.request(method, `/agent${path}`, { token: agent(user), body });
const confirm = (as, action, photos = []) => {
  const form = new FormData();
  photos.forEach((photo) => form.append("photos", new Blob([photo]), "p.png"));
  return t.request("POST", `/agent/actions/${action.actionId}/confirm`, { as, body: form });
};
const setStatus = (order, status) => t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status } });
const delivered = async (as, lines) => {
  const { order } = await t.order(as, lines);
  await setStatus(order, "Delivered");
  return order;
};
const refundInput = (order, extra = {}) => ({
  orderId: order._id, restaurantId: t.rolls._id, items: t.items([t.roll, 1]), reason: "bad_quality", description: "Cold", ...extra,
});
const audit = () => mongoose.models.agentAudit;

test("the customer's login gets a ten-minute agent token", async () => {
  assert.equal((await t.request("POST", "/agent/session", { body: {} })).status, 401);
  const { body } = await t.request("POST", "/agent/session", { as: t.asha, body: {} });
  const claims = jwt.decode(body.token);
  assert.equal(claims.exp - claims.iat, 600);
  assert.equal((await t.request("GET", "/agent/me", { token: body.token })).body.data.id, String(t.asha._id));
});

test("an agent token opens nothing except the agent routes, even for an admin", async () => {
  const token = agent(t.admin);
  for (const [method, path] of [
    ["GET", "/user/list"], ["GET", "/order/list"], ["GET", "/order/metrics/revenue"], ["POST", "/order/status"],
    ["GET", "/refund/list"], ["GET", "/refund/mine"], ["POST", `/refund/${t.roll._id}/decide`], ["POST", "/food/remove"],
    ["POST", "/city/add"], ["POST", "/order/userorders"], ["POST", "/order/place-cod"], ["POST", "/agent/session"],
    ["POST", `/agent/actions/${t.roll._id}/confirm`],
  ]) {
    assert.equal((await t.request(method, path, { token, body: method === "POST" ? {} : undefined })).status, 401, path);
  }
  assert.ok(!AGENT_SCOPES.some((scope) => /approve|decide|price|admin/.test(scope)));
});

test("login tokens, expired tokens and missing permissions are refused", async () => {
  assert.equal((await t.request("GET", "/agent/orders", { as: t.asha })).status, 401);
  const expired = jwt.sign({ scopes: AGENT_SCOPES }, process.env.AGENT_JWT_SECRET, {
    subject: String(t.asha._id), audience: "tadka-agent", expiresIn: -1,
  });
  assert.equal((await t.request("GET", "/agent/orders", { token: expired })).status, 401);
  const readOnly = agent(t.asha, ["menu:read"]);
  assert.equal((await t.request("GET", "/agent/menu", { token: readOnly })).status, 200);
  for (const [method, path] of [["GET", "/orders"], ["GET", "/cart"], ["POST", "/cart/add"], ["POST", "/propose/cancel"], ["POST", "/propose/refund"], ["POST", "/escalate"]]) {
    assert.equal((await t.request(method, `/agent${path}`, { token: readOnly, body: method === "POST" ? {} : undefined })).status, 403, path);
  }
});

test("the assistant can be switched off", async (ctx) => {
  process.env.AGENT_ENABLED = "false";
  ctx.after(() => { delete process.env.AGENT_ENABLED; });
  assert.equal((await t.request("POST", "/agent/session", { as: t.asha, body: {} })).status, 503);
  assert.equal((await call(t.asha, "GET", "/orders")).status, 503);
});

test("it sees only this customer's orders, without personal details", async () => {
  const { order } = await t.order(t.ravi, [[t.roll, 1]]);
  assert.equal((await call(t.asha, "GET", `/orders/${order._id}`)).status, 404);
  assert.ok(!(await call(t.asha, "GET", "/orders")).body.data.some((o) => o.orderId === String(order._id)));
  const own = await call(t.ravi, "GET", `/orders/${order._id}`);
  assert.equal(own.body.data.total, 189);
  const text = JSON.stringify(own.body);
  for (const secret of [t.address.phone, t.address.street, t.address.email]) assert.ok(!text.includes(secret));
  assert.equal((await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).status, 404);
});

test("menu search and cart totals", async () => {
  const menu = await call(t.asha, "GET", "/menu?q=rolls&maxPrice=200");
  assert.deepEqual(menu.body.data.map((d) => d.name), ["Roll", ...menu.body.data.slice(1).map((d) => d.name)]);
  assert.ok(menu.body.data.every((d) => d.price <= 200));
  const cheapest = (await call(t.asha, "GET", "/menu?sort=price")).body.data.map((d) => d.price);
  assert.deepEqual(cheapest, [...cheapest].sort((a, b) => a - b));
  const priciest = (await call(t.asha, "GET", "/menu?sort=price_desc")).body.data.map((d) => d.price);
  assert.deepEqual(priciest, [...priciest].sort((a, b) => b - a));
  await call(t.asha, "POST", "/cart/add", { itemId: t.roll._id });
  await call(t.asha, "POST", "/cart/add", { itemId: t.roll._id });
  await call(t.asha, "POST", "/cart/remove", { itemId: t.roll._id });
  assert.equal((await call(t.asha, "GET", "/cart")).body.data.total, 189);
});

test("the restaurant list has cities, price ranges and ratings from approved reviews only", async () => {
  const Review = (await import("../models/reviewModel.js")).default;
  const orderId = new mongoose.Types.ObjectId();
  await Review.create([
    { orderId, userId: t.asha._id, restaurantId: t.rolls._id, ratingAvg: 4, status: "approved" },
    { orderId, userId: t.ravi._id, restaurantId: t.rolls._id, rating: 5, status: "approved" },
    { orderId, userId: t.ravi._id, restaurantId: t.sweets._id, ratingAvg: 1, status: "pending" },
  ]);
  const { body } = await call(t.asha, "GET", "/restaurants");
  assert.deepEqual(body.data.cities, ["Jaipur"]);
  const rolls = body.data.restaurants.find((r) => r.name === "Rolls");
  const sweets = body.data.restaurants.find((r) => r.name === "Sweets");
  assert.deepEqual(
    { city: rolls.city, rating: rolls.rating, reviews: rolls.reviews, cheapest: rolls.cheapestDish },
    { city: "Jaipur", rating: 4.5, reviews: 2, cheapest: 149 },
  );
  assert.deepEqual({ rating: sweets.rating, reviews: sweets.reviews, priciest: sweets.priciestDish }, { rating: null, reviews: 0, priciest: 229 });
  await Review.deleteMany({});
});

test("the assistant sees only codes that work now, and what they do for this cart", async () => {
  const { Promo } = t;
  const day = 24 * 60 * 60 * 1000;
  await Promo.create([
    { code: "TEN", type: "percent", value: 10, minOrder: 200 },
    { code: "PAUSED", type: "amount", value: 50, active: false },
    { code: "OVER", type: "amount", value: 50, endAt: new Date(Date.now() - day) },
    { code: "SOON", type: "amount", value: 50, startAt: new Date(Date.now() + day) },
    { code: "CAKES", type: "amount", value: 50, restaurantId: t.sweets._id },
  ]);
  const user = await t.User.create({ name: "Promo", email: "promo@example.test", password: "x", cartData: {} });
  const codes = async () => new Map((await call(user, "GET", "/promotions")).body.data.map((promo) => [promo.code, promo]));
  assert.deepEqual([...(await codes()).keys()].sort(), ["CAKES", "TEN"]);
  assert.equal((await codes()).get("TEN").forThisCart, "the cart is empty");
  await call(user, "POST", "/cart/add", { itemId: t.roll._id });
  const one = await codes();
  assert.equal(one.get("TEN").forThisCart, "Minimum order is ₹200");
  assert.equal(one.get("CAKES").forThisCart, "This promo code is not valid for these dishes");
  assert.equal(one.get("CAKES").onlyRestaurant, t.sweets.name);
  await call(user, "POST", "/cart/add", { itemId: t.roll._id });
  assert.deepEqual((await codes()).get("TEN").forThisCart, { discount: 29.8 });
});

test("it is told whether a refund can be asked for, or why not", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1]]);
  const state = async () => (await call(t.asha, "GET", `/orders/${order._id}`)).body.data.parts[0].canAskForRefund;
  assert.match(await state(), /only after delivery/);
  await setStatus(order, "Delivered");
  assert.equal(await state(), "yes");
  await t.Order.updateOne({ _id: order._id }, { "subOrders.0.deliveredAt": new Date(Date.now() - 25 * 60 * 60 * 1000) });
  assert.match(await state(), /within 24 hours/);
});

test("cancelling needs the customer's own confirmation, and works once", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1]]);
  const action = (await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).body.data;
  assert.match(action.summary, /Cancel order .* \(₹189\)/);
  assert.equal((await t.Order.findById(order._id)).status, "Food Processing", "a proposal changes nothing");
  assert.equal((await confirm(t.ravi, action)).status, 409);

  const presses = await Promise.all(Array.from({ length: 5 }, () => confirm(t.asha, action)));
  assert.equal(presses.filter((r) => r.status === 200).length, 1);
  assert.equal((await t.Order.findById(order._id)).status, "Cancelled");
  assert.equal((await confirm(t.asha, action)).status, 409);
});

test("orders on the way, delivered or paid cannot be cancelled by the assistant", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1], [t.cake, 1]]);
  const action = (await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).body.data;
  await t.request("POST", "/order/status", { as: t.rollsOwner, body: { orderId: order._id, status: "Out For Delivery" } });
  assert.equal((await confirm(t.asha, action)).status, 409, "it left after the proposal");
  assert.equal((await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).status, 409);

  const { order: paid } = await t.order(t.asha, [[t.roll, 1]]);
  await t.Order.updateOne({ _id: paid._id }, { payment: true });
  const res = await call(t.asha, "POST", "/propose/cancel", { orderId: paid._id });
  assert.equal(res.status, 409);
  assert.match(res.body.message, /person/);
});

test("an unpaid card order can be cancelled, but not once it is paid", async () => {
  const place = async () => {
    const { order, body } = await t.order(t.asha, [[t.roll, 1]], {}, "/order/place");
    const action = (await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).body.data;
    return { order, action, session: new URL(body.session_url).searchParams.get("session") };
  };
  const first = await place();
  assert.equal((await confirm(t.asha, first.action)).status, 200);
  assert.equal((await t.Order.findById(first.order._id)).status, "Cancelled");

  const second = await place();
  await t.request("POST", `/fake-payment/${second.session}`, { body: { action: "pay" } });
  assert.equal((await confirm(t.asha, second.action)).status, 409);
  assert.equal((await t.Order.findById(second.order._id)).payment, true);
});

test("a refund proposal needs a photo and a press, then waits for the owner", async () => {
  const order = await delivered(t.asha, [[t.roll, 2]]);
  const action = (await call(t.asha, "POST", "/propose/refund", refundInput(order, { amount: 9999 }))).body.data;
  assert.deepEqual([action.amount, action.needsPhoto], [149, true]);
  assert.equal(await t.Refund.countDocuments({ orderId: order._id }), 0);

  assert.equal((await confirm(t.asha, action)).status, 400, "no photo");
  const presses = await Promise.all(Array.from({ length: 4 }, () => confirm(t.asha, action, [PNG])));
  assert.equal(presses.filter((r) => r.status === 200).length, 1);
  const refunds = await t.Refund.find({ orderId: order._id });
  assert.deepEqual(refunds.map((r) => [r.status, r.requestedAmount, r.photos.length]), [["pending", 149, 1]]);
  assert.equal((await t.User.findById(t.asha._id)).storeCreditPaise, 0);

  const shown = (await call(t.asha, "GET", `/orders/${order._id}`)).body.data.refunds[0];
  assert.match(shown.status, /waiting/);
  assert.equal((await call(t.asha, "POST", "/propose/refund", refundInput(order))).status, 409);
});

test("old, replaced and dismissed proposals do nothing", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1]]);
  const propose = async () => (await call(t.asha, "POST", "/propose/cancel", { orderId: order._id })).body.data;
  const [first, second] = [await propose(), await propose()];
  assert.equal((await confirm(t.asha, first)).status, 409, "replaced");
  await mongoose.models.agentAction.updateOne({ _id: second.actionId }, { expiresAt: new Date(Date.now() - 1) });
  assert.equal((await confirm(t.asha, second)).status, 409, "expired");
  const third = await propose();
  await t.request("POST", `/agent/actions/${third.actionId}/dismiss`, { as: t.asha, body: {} });
  assert.equal((await confirm(t.asha, third)).status, 409, "dismissed");
  assert.equal((await t.Order.findById(order._id)).status, "Food Processing");
});

test("a chat is handed over once", async () => {
  const send = () => call(t.asha, "POST", "/escalate", { chatId: "chat-1", summary: "Wants a person" });
  const results = [await send(), await send()];
  assert.equal(results[0].body.data.ticket, results[1].body.data.ticket);
  assert.equal(await t.Ticket.countDocuments({ chatId: "chat-1" }), 1);
});

test("every call is logged, refused ones too, and the log cannot be changed", async () => {
  await call(t.ravi, "GET", "/cart");
  await t.request("GET", "/agent/orders", { token: agent(t.ravi, []) });
  let rows = [];
  for (let i = 0; i < 20 && rows.length < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    rows = await audit().find({ userId: t.ravi._id }).sort({ at: -1 }).limit(2).lean();
  }
  assert.deepEqual(rows.map((r) => [r.action, r.status]).sort(), [["get_cart", 200], ["list_orders", 403]]);
  assert.ok(await audit().exists({ by: "customer", action: "confirm:cancel_order" }));
  for (const change of [
    () => audit().updateOne({}, { status: 1 }), () => audit().updateMany({}, { status: 1 }), () => audit().deleteOne({}),
    () => audit().deleteMany({}), () => audit().findOneAndDelete({}),
    async () => { const row = await audit().findOne(); row.status = 1; await row.save(); },
  ]) await assert.rejects(change, /cannot be changed/);
});

test("the site and the assistant show the same rough time for an order", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1]]);
  const times = async () => {
    const site = (await t.request("POST", "/order/userorders", { as: t.asha, body: {} })).body.data.find((o) => o._id === String(order._id));
    const assistant = (await call(t.asha, "GET", `/orders/${order._id}`)).body.data;
    return [site.typicalTime, assistant.typicalTime];
  };
  assert.deepEqual(await times(), ["12-18 min", "12-18 min"]);
  await t.Order.updateOne({ _id: order._id }, { status: "Out For Delivery" });
  assert.deepEqual(await times(), ["8-12 min", "8-12 min"]);
  await t.Order.updateOne({ _id: order._id }, { status: "Delivered" });
  assert.deepEqual(await times(), [null, null]);
});
