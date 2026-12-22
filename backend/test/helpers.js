import "dotenv/config";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import sharp from "sharp";

process.env.JWT_SECRET ||= "test-secret";
process.env.AGENT_JWT_SECRET = "agent-test-secret";
process.env.PAYMENT_PROVIDER = "fake";
process.env.PHOTO_CHECK_SECRET = ""; // no photo reader, unless a test starts its own
process.env.FRONTEND_URL = "http://localhost:5173";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.REFUND_PHOTO_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "tadka-test-"));

// Each test file gets its own temporary database, dropped at the end.
// Set MONGO_TEST_URI to use a different server from MONGO_URI.
const PREFIX = "tadka_test_";
const uri = new URL(process.env.MONGO_TEST_URI || process.env.MONGO_URI);
uri.pathname = `/${PREFIX}${crypto.randomBytes(5).toString("hex")}`;

const { default: app } = await import("../app.js");
const models = {
  City: (await import("../models/cityModel.js")).default,
  Food: (await import("../models/foodModel.js")).default,
  Order: (await import("../models/orderModel.js")).default,
  Promo: (await import("../models/promotionModel.js")).default,
  Refund: (await import("../models/refundModel.js")).default,
  FakePayment: (await import("../models/fakePaymentModel.js")).default,
  Restaurant: (await import("../models/restaurantModel.js")).default,
  Review: (await import("../models/reviewModel.js")).default,
  Ticket: (await import("../models/supportTicketModel.js")).default,
  User: (await import("../models/userModel.js")).default,
};

// A real picture of coloured patches. Each seed gives a different one.
export const picture = async (seed) => {
  const size = 12;
  const noise = crypto.createHash("shake256", { outputLength: size * size * 3 }).update(String(seed)).digest();
  const image = sharp(noise, { raw: { width: size, height: size, channels: 3 } });
  return sharp(await image.resize(480, 360, { fit: "fill", kernel: "cubic" }).png().toBuffer());
};

export const setup = async () => {
  await mongoose.connect(uri.href, { serverSelectionTimeoutMS: 20000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const tokenFor = (user, claims = {}) => jwt.sign({ id: user._id, ...claims }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const request = async (method, path, { as, token, body, headers = {} } = {}) => {
    const auth = token || (as && tokenFor(as));
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(typeof body === "string" || body instanceof FormData ? {} : { "content-type": "application/json" }),
        ...(auth && { token: auth, authorization: `Bearer ${auth}` }),
        ...headers,
      },
      body: body === undefined || typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body),
    });
    const isJson = res.headers.get("content-type")?.includes("json");
    return { status: res.status, headers: res.headers, body: isJson ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };

  let count = 0;
  const makeUser = (fields = {}) =>
    models.User.create({ name: "Test", email: `user${++count}@example.test`, password: "not-a-hash", ...fields });

  const city = await models.City.create({ name: "Jaipur", code: "JAI" });
  const [rolls, sweets] = await models.Restaurant.create([
    { name: "Rolls", slug: "rolls", cityId: city._id },
    { name: "Sweets", slug: "sweets", cityId: city._id },
  ]);
  const dish = (name, price, restaurant) => ({
    name, price, restaurantId: restaurant._id, cityId: city._id, description: name, image: "x.png", category: "Rolls",
  });
  const [roll, cake] = await models.Food.create([dish("Roll", 149, rolls), dish("Cake", 229, sweets)]);
  const [asha, ravi, admin, rollsOwner, sweetsOwner] = await Promise.all([
    makeUser(),
    makeUser(),
    makeUser({ role: "admin" }),
    makeUser({ role: "restaurantOwner", restaurantIds: [rolls._id] }),
    makeUser({ role: "restaurantOwner", restaurantIds: [sweets._id] }),
  ]);

  const address = {
    firstName: "Asha", lastName: "Verma", email: "asha@example.test", street: "1 Test Road",
    city: "Jaipur", state: "Rajasthan", zipcode: "302001", country: "India", phone: "9000000000",
  };
  const items = (...lines) => lines.map(([food, quantity]) => ({ foodId: String(food._id), quantity }));
  const order = async (as, lines, extra = {}, path = "/order/place-cod") => {
    const res = await request("POST", path, { as, body: { address, items: items(...lines), ...extra } });
    return { ...res, order: res.body.orderId && (await models.Order.findById(res.body.orderId)) };
  };

  const teardown = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.name.startsWith(PREFIX)) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await fs.rm(process.env.REFUND_PHOTO_DIR, { recursive: true, force: true });
  };

  return {
    ...models, request, tokenFor, makeUser, order, items, address, teardown,
    city, rolls, sweets, roll, cake, asha, ravi, admin, rollsOwner, sweetsOwner,
  };
};
