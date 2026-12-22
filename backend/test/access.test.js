import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";

let t;
before(async () => { t = await setup(); });
after(() => t?.teardown());

test("a userId in the body does not change who the caller is", async () => {
  await t.order(t.ravi, [[t.roll, 1]]);
  const orders = await t.request("POST", "/order/userorders", { as: t.asha, body: { userId: t.ravi._id } });
  assert.equal(orders.status, 200);
  assert.equal(orders.body.data.length, 0);

  await t.request("POST", "/cart/add", { as: t.asha, body: { userId: t.ravi._id, itemId: t.roll._id } });
  assert.deepEqual((await t.User.findById(t.ravi._id)).cartData, {});
  assert.equal((await t.User.findById(t.asha._id)).cartData[t.roll._id], 1);

  const placed = await t.order(t.asha, [[t.roll, 1]], { userId: t.ravi._id });
  assert.equal(String(placed.order.userId), String(t.asha._id));
});

test("role comes from the database, not from the token", async () => {
  const token = t.tokenFor(t.asha, { role: "admin" });
  assert.equal((await t.request("GET", "/user/list", { token })).status, 403);
  assert.equal((await t.request("GET", "/order/list", { token })).status, 403);
});

test("bad, missing and blocked logins are refused", async () => {
  assert.equal((await t.request("POST", "/order/userorders", { body: {} })).status, 401);
  assert.equal((await t.request("POST", "/order/userorders", { token: "junk", body: {} })).status, 401);
  const blocked = await t.makeUser({ active: false });
  assert.equal((await t.request("POST", "/order/userorders", { as: blocked, body: {} })).status, 403);
});

test("database operators in a login are rejected", async () => {
  const res = await t.request("POST", "/user/login", { body: { email: { $gt: "" }, password: "x" } });
  assert.equal(res.status, 400);
});

test("register, then log in with the new account", async () => {
  const body = { name: "New", email: "new@example.test", password: "long-enough-1", role: "admin" };
  const registered = await t.request("POST", "/user/register", { body });
  assert.equal(registered.body.success, true);
  assert.equal(registered.body.role, "user");
  const login = await t.request("POST", "/user/login", { body });
  assert.equal((await t.request("POST", "/order/userorders", { token: login.body.token, body: {} })).status, 200);
});

test("support tickets need a login and stay private", async () => {
  const body = { subject: "Late", message: "Where is it?", userId: t.asha._id };
  assert.equal((await t.request("GET", "/support/list")).status, 401);
  assert.equal((await t.request("POST", "/support/create", { body })).status, 401);

  const created = await t.request("POST", "/support/create", { as: t.ravi, body });
  assert.equal(created.body.data.userId, String(t.ravi._id));
  const id = created.body.data._id;

  const seenBy = async (as) => (await t.request("GET", `/support/list?userId=${t.ravi._id}`, { as })).body.data.length;
  assert.equal(await seenBy(t.asha), 0);
  assert.equal(await seenBy(t.rollsOwner), 0);
  assert.equal(await seenBy(t.ravi), 1);
  assert.equal(await seenBy(t.admin), 1);

  assert.equal((await t.request("POST", "/support/reply", { as: t.asha, body: { id, message: "hi" } })).status, 404);
  assert.equal((await t.request("POST", "/support/status", { as: t.ravi, body: { id, status: "closed" } })).status, 403);

  await t.request("POST", "/support/reply", { as: t.ravi, body: { id, by: "admin", message: "Refund approved" } });
  assert.equal((await t.Ticket.findById(id)).replies[0].by, "user");
});

test("a ticket cannot be linked to someone else's order", async () => {
  const { order } = await t.order(t.ravi, [[t.roll, 1]]);
  const body = { orderId: order._id, subject: "s", message: "m" };
  assert.equal((await t.request("POST", "/support/create", { as: t.asha, body })).status, 404);
});

test("only admins add cities and restaurants or approve reviews", async () => {
  for (const [path, body] of [
    ["/city/add", { name: "X", code: "X" }],
    ["/restaurant/add", { name: "X", slug: "x", cityId: t.city._id }],
    ["/review/approve", { id: t.roll._id }],
  ]) {
    assert.equal((await t.request("POST", path, { body })).status, 401, path);
    assert.equal((await t.request("POST", path, { as: t.rollsOwner, body })).status, 403, path);
  }
  assert.equal((await t.request("POST", "/city/add", { as: t.admin, body: { name: "Pune", code: "PNQ" } })).status, 201);
});

test("reviews are only for the customer's own delivered order", async () => {
  const { order } = await t.order(t.asha, [[t.roll, 1]]);
  const body = { orderId: order._id, restaurantId: t.rolls._id, userId: t.asha._id, rating: 5, ratingDriver: 4 };
  const add = (as) => t.request("POST", "/review/add", { as, body });
  assert.equal((await add(undefined)).status, 401);
  assert.equal((await add(t.asha)).status, 403, "not delivered yet");

  await t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status: "Delivered" } });
  assert.equal((await add(t.ravi)).status, 403);
  const review = await add(t.asha);
  assert.equal(review.status, 201);
  await add(t.asha);
  assert.equal(await t.Review.countDocuments({ orderId: order._id }), 1);

  const count = async (as) => (await t.request("GET", "/review/list", { as })).body.data;
  assert.equal((await count()).length, 0, "pending reviews are hidden");
  assert.equal((await count(t.asha)).length, 1);
  await t.request("POST", "/review/approve", { as: t.admin, body: { id: review.body.data._id } });
  const [visible] = await count();
  assert.equal(visible.ratingAvg, 4.5);
  assert.equal(visible.userId, undefined);
});

test("owners can only touch their own dishes", async () => {
  const body = { id: t.cake._id, restaurantId: t.rolls._id };
  assert.equal((await t.request("POST", "/food/remove", { as: t.rollsOwner, body })).status, 403);
  assert.ok(await t.Food.findById(t.cake._id));

  const form = new FormData();
  Object.entries({ name: "X", description: "X", price: "10", category: "Rolls", restaurantId: String(t.sweets._id) })
    .forEach(([k, v]) => form.set(k, v));
  const encoded = new Response(form);
  const res = await t.request("POST", "/food/add", {
    as: t.rollsOwner, body: await encoded.text(), headers: { "content-type": encoded.headers.get("content-type") },
  });
  assert.equal(res.status, 403);
});
