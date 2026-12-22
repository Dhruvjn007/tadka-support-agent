import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";
import { splitPaise } from "../services/pricing.js";

let t;
before(async () => {
  t = await setup();
  await t.Promo.create([
    { code: "TEN", type: "percent", value: 10, maxDiscount: 75, minOrder: 199 },
    { code: "ROLLS50", type: "amount", value: 50, restaurantId: t.rolls._id },
    { code: "OLD", type: "amount", value: 50, endAt: new Date("2020-01-01") },
  ]);
});
after(() => t?.teardown());

const setStatus = (as, order, status, extra = {}) =>
  t.request("POST", "/order/status", { as, body: { orderId: order._id, status, ...extra } });

test("prices, fees and discounts sent by the browser are ignored", async () => {
  const items = [{ foodId: String(t.roll._id), quantity: 2, price: 1, name: "Free roll", restaurantId: t.sweets._id }];
  const body = { address: t.address, items, amount: 1, total: 1, subTotal: 1, deliveryFee: 0, promoDiscount: 500, payment: true };
  const res = await t.request("POST", "/order/place-cod", { as: t.asha, body });
  const order = await t.Order.findById(res.body.orderId);
  assert.equal(order.total, 149 * 2 + 40);
  assert.equal(order.items[0].price, 149);
  assert.equal(order.items[0].name, "Roll");
  assert.equal(String(order.items[0].restaurantId), String(t.rolls._id));
  assert.equal(order.promoDiscount, 0);
  assert.equal(order.payment, false);
});

test("promo codes are applied by the server", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 2], [t.cake, 1]], { promoCode: "ten" });
  assert.equal(order.promoDiscount, 52.7);
  assert.equal(order.total, 514.3);

  const oneRestaurant = await t.order(t.asha, [[t.roll, 1], [t.cake, 1]], { promoCode: "ROLLS50" });
  const part = (id) => oneRestaurant.order.subOrders.find((s) => String(s.restaurantId) === String(id));
  assert.equal(part(t.rolls._id).promoDiscount, 50);
  assert.equal(part(t.sweets._id).promoDiscount, 0);

  assert.equal((await t.order(t.asha, [[t.cake, 5]], { promoCode: "TEN" })).order.promoDiscount, 75, "capped");
  for (const promoCode of ["NOPE", "OLD"]) {
    assert.equal((await t.order(t.asha, [[t.roll, 2]], { promoCode })).status, 400, promoCode);
  }
  assert.equal((await t.order(t.asha, [[t.roll, 1]], { promoCode: "TEN" })).status, 400, "below the minimum");
  assert.equal((await t.order(t.asha, [[t.cake, 1]], { promoCode: "ROLLS50" })).status, 400, "other restaurant");
});

test("the checkout preview matches the order", async () => {
  const lines = [[t.roll, 3], [t.cake, 1]];
  const preview = await t.request("POST", "/promo/apply", { body: { code: "TEN", items: t.items(...lines) } });
  const { order } = await t.order(t.asha, lines, { promoCode: "TEN", expectedTotal: preview.body.total });
  assert.equal(order.total, preview.body.total);
});

test("an order is refused when the price changed after the customer saw it", async () => {
  const res = await t.order(t.asha, [[t.roll, 1]], { expectedTotal: 100 });
  assert.equal(res.status, 409);
});

test("invalid carts are refused", async () => {
  const send = async (items) => (await t.request("POST", "/order/place-cod", { as: t.asha, body: { address: t.address, items } })).status;
  const foodId = String(t.roll._id);
  for (const items of [undefined, [], [{ foodId, quantity: 0 }], [{ foodId, quantity: -1 }], [{ foodId, quantity: 1.5 }],
    [{ foodId, quantity: "2" }], [{ foodId, quantity: 21 }], [{ foodId, quantity: 11 }, { foodId, quantity: 10 }],
    [{ foodId: "junk", quantity: 1 }], [{ foodId: String(t.city._id), quantity: 1 }]]) {
    assert.equal(await send(items), 400, JSON.stringify(items));
  }
  assert.equal((await t.order(t.asha, [[t.roll, 1]], { address: {} })).status, 400);

  const hidden = await t.Food.create({ ...t.roll.toObject(), _id: undefined, name: "Hidden", active: false });
  assert.equal((await t.order(t.asha, [[hidden, 1]])).status, 400);
  const closed = await t.Restaurant.create({ name: "Closed", slug: "closed", cityId: t.city._id, active: false });
  const dish = await t.Food.create({ ...t.roll.toObject(), _id: undefined, name: "Closed dish", restaurantId: closed._id });
  assert.equal((await t.order(t.asha, [[dish, 1]])).status, 400);
});

test("parallel cart clicks are all counted", async () => {
  const user = await t.makeUser();
  const click = (path) => t.request("POST", path, { as: user, body: { itemId: t.roll._id } });
  await Promise.all(Array.from({ length: 8 }, () => click("/cart/add")));
  assert.equal((await t.User.findById(user._id)).cartData[t.roll._id], 8);
  await Promise.all(Array.from({ length: 12 }, () => click("/cart/remove")));
  assert.equal((await t.User.findById(user._id)).cartData[t.roll._id], 0);
});

test("split amounts always add up", () => {
  for (const [total, weights] of [[4000, [1, 1, 1]], [5270, [29800, 22900]], [1, [1, 1]], [0, [1, 2]], [100, [0, 5]]]) {
    assert.equal(splitPaise(total, weights).reduce((a, b) => a + b, 0), total);
  }
});

test("a shared order is delivered only when every restaurant has delivered", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1], [t.cake, 1]]);
  assert.equal((await setStatus(t.rollsOwner, order, "Delivered")).status, 200);
  let saved = await t.Order.findById(order._id);
  assert.equal(saved.status, "Food Processing");
  assert.equal(saved.payment, false);

  assert.equal((await setStatus(t.rollsOwner, order, "Delivered", { restaurantId: t.sweets._id })).status, 403);
  await setStatus(t.sweetsOwner, order, "Delivered");
  saved = await t.Order.findById(order._id);
  assert.equal(saved.status, "Delivered");
  assert.equal(saved.payment, true, "cash is collected on delivery");
  assert.equal((await setStatus(t.admin, order, "Food Processing")).status, 409);
});

test("restaurants see only their own part of an order", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1], [t.cake, 1]]);
  const list = (as, id = "") => t.request("GET", `/order/list${id && `?restaurantId=${id}`}`, { as });
  const mine = (await list(t.rollsOwner)).body.data.find((o) => o._id === String(order._id));
  assert.deepEqual(mine.items.map((i) => i.name), ["Roll"]);
  assert.equal(mine.total, 149 + 20);
  assert.equal((await list(t.rollsOwner, t.sweets._id)).status, 403);

  const { order: other } = await t.order(t.asha, [[t.cake, 1]]);
  assert.equal((await setStatus(t.rollsOwner, other, "Delivered")).status, 404);
  assert.equal((await setStatus(t.asha, other, "Delivered")).status, 403);
  assert.equal((await setStatus(t.admin, other, "Refunded")).status, 400);
});

test("revenue equals what customers paid", async () => {
  await t.Order.deleteMany({});
  const first = await t.order(t.asha, [[t.roll, 2], [t.cake, 1]], { promoCode: "TEN" });
  const second = await t.order(t.asha, [[t.roll, 1]]);
  await t.order(t.asha, [[t.cake, 1]]); // not delivered, so not counted
  for (const { order } of [first, second]) await setStatus(t.admin, order, "Delivered");

  const { body } = await t.request("GET", "/order/metrics/revenue", { as: t.admin });
  const paid = Math.round((first.order.total + second.order.total) * 100) / 100;
  assert.equal(body.data.summary.totalRevenue, paid);
  assert.equal(body.data.summary.totalOrders, 2);
  assert.equal(body.data.restaurants.length, 2);
  assert.equal(body.data.timeseries.reduce((sum, d) => sum + d.revenue, 0).toFixed(2), paid.toFixed(2));

  const own = await t.request("GET", "/order/metrics/revenue", { as: t.sweetsOwner });
  assert.equal(own.body.data.restaurants.length, 1);
  assert.equal((await t.request("GET", `/order/metrics/revenue?restaurantId=${t.rolls._id}`, { as: t.sweetsOwner })).status, 403);
});
