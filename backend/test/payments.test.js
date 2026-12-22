import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { setup } from "./helpers.js";
import { setStripeForTests } from "../payments/stripeProvider.js";

let t;
before(async () => { t = await setup(); });
after(() => t?.teardown());

const place = async (as) => {
  await t.request("POST", "/cart/add", { as, body: { itemId: t.roll._id } });
  const res = await t.order(as, [[t.roll, 1]], {}, "/order/place");
  return { ...res, session: new URL(res.body.session_url).searchParams.get("session") };
};
const verify = (as, order, extra = {}) => t.request("POST", "/order/verify", { as, body: { orderId: order._id, ...extra } });
const fakePay = (session, action) => t.request("POST", `/fake-payment/${session}`, { body: { action } });
const reload = (order) => t.Order.findById(order._id);

test("a card order is unpaid and hidden from the restaurant until payment", async () => {
  const { order } = await place(t.asha);
  assert.equal(order.payment, false);
  assert.equal(order.status, "Awaiting Payment");
  const list = await t.request("GET", "/order/list", { as: t.rollsOwner });
  assert.equal(list.body.data.length, 0);
  const move = await t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status: "Delivered" } });
  assert.equal(move.status, 409);
});

test("saying success does not make an order paid", async () => {
  const { order } = await place(t.asha);
  const res = await verify(t.asha, order, { success: "true" });
  assert.deepEqual([res.body.success, res.body.status], [false, "pending"]);
  assert.equal((await reload(order)).payment, false);
});

test("nobody else can verify or cancel an order", async () => {
  const { order, session } = await place(t.asha);
  assert.equal((await verify(undefined, order)).status, 401);
  assert.equal((await verify(t.ravi, order, { cancelled: true })).status, 404);
  await verify(t.ravi, order, { success: "false" });
  assert.equal((await reload(order)).status, "Awaiting Payment");
  await fakePay(session, "pay");
  assert.equal((await verify(t.ravi, order)).status, 404);
  assert.equal((await reload(order)).payment, false);
});

test("a confirmed payment is saved once, with its payment ID", async () => {
  const user = await t.makeUser();
  const { order, session } = await place(user);
  assert.equal((await t.User.findById(user._id)).cartData[t.roll._id], 1, "cart is kept until payment");
  assert.match((await fakePay(session, "pay")).body.redirectUrl, /\/verify\?orderId=/);

  const results = await Promise.all(Array.from({ length: 5 }, () => verify(user, order)));
  assert.ok(results.every((r) => r.body.success));
  const saved = await reload(order);
  assert.equal(saved.payment, true);
  assert.equal(saved.status, "Food Processing");
  assert.match(saved.paymentIntentId, /^fake_pi_/);
  assert.equal(saved.statusTimeline.filter((s) => s.status === "Paid").length, 1);
  assert.deepEqual((await t.User.findById(user._id)).cartData, {});

  await verify(user, order, { cancelled: true });
  assert.equal((await reload(order)).payment, true, "a paid order cannot be cancelled this way");
});

test("a cancelled payment cancels the order and cannot be paid later", async () => {
  const { order, session } = await place(t.asha);
  assert.equal((await verify(t.asha, order, { cancelled: true })).body.status, "cancelled");
  await fakePay(session, "pay");
  assert.equal((await verify(t.asha, order)).body.status, "cancelled");
  const saved = await reload(order);
  assert.deepEqual([saved.status, saved.payment], ["Cancelled", false]);
});

test("a payment for a different amount is refused", async () => {
  const { order, session } = await place(t.asha);
  await t.Order.updateOne({ _id: order._id }, { total: 9999 });
  await fakePay(session, "pay");
  assert.equal((await verify(t.asha, order)).status, 409);
  assert.equal((await reload(order)).payment, false);
});

test("Stripe: the webhook needs a valid signature and the paid session", async (ctx) => {
  process.env.PAYMENT_PROVIDER = "stripe";
  ctx.after(() => { process.env.PAYMENT_PROVIDER = "fake"; });
  const real = new Stripe("sk_test_unused");
  let session;
  setStripeForTests({
    webhooks: real.webhooks,
    checkout: {
      sessions: {
        create: async (p) => {
          session = {
            id: "cs_1", url: "https://checkout.stripe.test/?session=cs_1", status: "open", payment_status: "unpaid",
            client_reference_id: p.client_reference_id, amount_total: p.line_items[0].price_data.unit_amount, currency: "inr",
          };
          return session;
        },
        retrieve: async () => session,
        expire: async () => { session.status = "expired"; },
      },
    },
  });

  const { order } = await place(t.asha);
  assert.equal(session.amount_total, order.total * 100);
  const body = JSON.stringify({ id: "evt_1", object: "event", type: "checkout.session.completed", data: { object: { id: "cs_1" } } });
  const send = (signature) =>
    t.request("POST", "/stripe/webhook", { body, headers: { "content-type": "application/json", "stripe-signature": signature } });
  const signed = () => real.webhooks.generateTestHeaderString({ payload: body, secret: process.env.STRIPE_WEBHOOK_SECRET });

  assert.equal((await send("t=1,v1=bad")).status, 400);
  await send(signed());
  assert.equal((await reload(order)).payment, false, "Stripe says it is not paid yet");

  Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: "pi_1" });
  assert.equal((await send(signed())).status, 200);
  await send(signed());
  const saved = await reload(order);
  assert.deepEqual([saved.payment, saved.paymentIntentId], [true, "pi_1"]);
  assert.equal(saved.statusTimeline.filter((s) => s.status === "Paid").length, 1);
});
