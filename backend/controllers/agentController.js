import cityModel from "../models/cityModel.js";
import foodModel from "../models/foodModel.js";
import orderModel from "../models/orderModel.js";
import promotionModel from "../models/promotionModel.js";
import refundModel from "../models/refundModel.js";
import restaurantModel from "../models/restaurantModel.js";
import reviewModel from "../models/reviewModel.js";
import userModel from "../models/userModel.js";
import { agentEnabled, issueAgentToken, writeAudit } from "../middleware/agentAuth.js";
import { confirmAction, dismissAction, proposeAction } from "../services/agentActions.js";
import { chatUpdates } from "../services/chatUpdates.js";
import { handOver } from "../services/handOver.js";
import { cancelBlocker } from "../services/cancelOrder.js";
import { DELIVERY_FEE, priceOrder } from "../services/pricing.js";
import { refundBlocker } from "../services/refunds.js";
import { typicalTime } from "../services/orderStatus.js";
import { handle, HttpError, requireId, requireText } from "../utils/http.js";

const MAX_RESULTS = 8;
const names = (docs) => new Map(docs.map((doc) => [String(doc._id), doc.name]));
const money = (value) => Math.round(value * 100) / 100;

// The browser swaps the customer's login for a short, limited token to give to the assistant.
const createSession = handle(async (req, res) => {
  if (!agentEnabled()) throw new HttpError(503, "The assistant is switched off");
  res.json({ success: true, ...issueAgentToken(req.user.id) });
});

const me = (req, res) => res.json({ success: true, data: { id: req.user.id, scopes: req.agent.scopes } });

const searchMenu = handle(async (req, res) => {
  const query = String(req.query.q || "").toLowerCase().slice(0, 100);
  const maxPrice = Number(req.query.maxPrice) || Infinity;
  // "price" is lowest first, "price_desc" highest first
  const direction = { price: 1, price_desc: -1 }[req.query.sort] || 0;
  const [foods, restaurants, cities] = await Promise.all([
    foodModel.find({ active: true }).sort({ name: 1, _id: 1 }).lean(), // the same order every time
    restaurantModel.find({ active: true }).lean(),
    cityModel.find().lean(),
  ]);
  const restaurantNames = names(restaurants);
  const cityNames = names(cities);
  const words = query.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1).map((word) => word.replace(/s$/, ""));

  const data = foods
    .filter((food) => restaurantNames.has(String(food.restaurantId)) && food.price <= maxPrice)
    .map((food) => {
      const restaurant = restaurantNames.get(String(food.restaurantId));
      const city = cityNames.get(String(food.cityId));
      const title = food.name.toLowerCase();
      const rest = [food.description, food.category, restaurant, city, ...(food.tags || [])].join(" ").toLowerCase();
      const score = words.reduce((sum, word) => sum + (title.includes(word) ? 3 : rest.includes(word) ? 1 : 0), 0);
      return {
        score,
        dish: {
          foodId: food._id, name: food.name, description: food.description, category: food.category,
          price: food.price, restaurant, city,
        },
      };
    })
    .filter(({ score }) => !words.length || score > 0)
    .sort((a, b) => b.score - a.score || direction * (a.dish.price - b.dish.price))
    .slice(0, MAX_RESULTS)
    .map(({ dish }) => dish);
  res.json({ success: true, data });
});

// Every city and restaurant on Tadka, with the price range and the rating from approved reviews.
const listRestaurants = handle(async (req, res) => {
  const [restaurants, cities, foods, ratings] = await Promise.all([
    restaurantModel.find({ active: true }).sort({ name: 1 }).lean(),
    cityModel.find({ active: true }).sort({ name: 1 }).lean(),
    foodModel.find({ active: true }, { restaurantId: 1, price: 1 }).lean(),
    reviewModel.aggregate([
      { $match: { status: "approved" } },
      { $group: { _id: "$restaurantId", rating: { $avg: { $ifNull: ["$ratingAvg", "$rating"] } }, reviews: { $sum: 1 } } },
    ]),
  ]);
  const cityNames = names(cities);
  const ratingOf = new Map(ratings.map((r) => [String(r._id), r]));
  const data = restaurants
    .filter((restaurant) => cityNames.has(String(restaurant.cityId)))
    .map((restaurant) => {
      const prices = foods.filter((food) => String(food.restaurantId) === String(restaurant._id)).map((food) => food.price);
      const rated = ratingOf.get(String(restaurant._id));
      return {
        name: restaurant.name,
        city: cityNames.get(String(restaurant.cityId)),
        dishes: prices.length,
        cheapestDish: prices.length ? Math.min(...prices) : null,
        priciestDish: prices.length ? Math.max(...prices) : null,
        minOrder: restaurant.minOrder || 0,
        rating: rated?.rating ? Math.round(rated.rating * 10) / 10 : null,
        reviews: rated?.reviews || 0,
      };
    });
  res.json({ success: true, data: { cities: [...cityNames.values()], restaurants: data } });
});

const cart = handle(async (req, res) => {
  const { cartData = {} } = await userModel.findById(req.user.id);
  const wanted = Object.entries(cartData).filter(([, quantity]) => quantity > 0);
  const foods = await foodModel.find({ _id: { $in: wanted.map(([id]) => id) }, active: true }).lean();
  const items = foods.map((food) => ({
    foodId: food._id, name: food.name, price: food.price, quantity: cartData[food._id],
    lineTotal: money(food.price * cartData[food._id]),
  }));
  const subTotal = money(items.reduce((sum, item) => sum + item.lineTotal, 0));
  res.json({
    success: true,
    data: { items, subTotal, deliveryFee: items.length ? DELIVERY_FEE : 0, total: items.length ? subTotal + DELIVERY_FEE : 0 },
  });
});

// The codes that work now, and what each would do for this customer's cart. The checkout prices the order again.
const promotions = handle(async (req, res) => {
  const now = new Date();
  const [promos, restaurants, cities, { cartData = {} }] = await Promise.all([
    promotionModel.find({ active: true }).sort({ createdAt: -1 }).limit(20).lean(),
    restaurantModel.find({}, { name: 1 }).lean(),
    cityModel.find({}, { name: 1 }).lean(),
    userModel.findById(req.user.id),
  ]);
  const items = Object.entries(cartData).filter(([, quantity]) => quantity > 0).map(([foodId, quantity]) => ({ foodId, quantity }));
  const forCart = async (promoCode) => {
    if (!items.length) return "the cart is empty";
    try {
      return { discount: (await priceOrder({ items, promoCode })).promoDiscount };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return error.message;
    }
  };
  const open = promos.filter(({ startAt, endAt }) => !(startAt > now) && !(endAt && endAt < now));
  const data = await Promise.all(open.map(async ({ code, type, value, maxDiscount, minOrder, restaurantId, cityId, endAt }) => ({
    code,
    discount: type === "percent" ? `${value}%` : `₹${value}`,
    maxDiscount, minOrder, endAt,
    onlyRestaurant: names(restaurants).get(String(restaurantId)),
    onlyCity: names(cities).get(String(cityId)),
    forThisCart: await forCart(code),
  })));
  res.json({ success: true, data });
});

// No address, phone, email or payment IDs: the assistant does not need them.
const describeOrder = (order, refunds, restaurantNames) => {
  return {
    orderId: order._id,
    reference: `#${String(order._id).slice(-6)}`,
    placedAt: order.date,
    status: order.status,
    typicalTime: typicalTime(order.status),
    paid: order.payment,
    paymentMethod: order.paymentMethod === "card" ? "card" : "cash on delivery",
    subTotal: order.subTotal,
    deliveryFee: order.deliveryFee,
    discount: order.promoDiscount,
    total: order.total,
    canCancel: cancelBlocker(order) || "yes",
    parts: order.subOrders.map((sub) => ({
      restaurantId: sub.restaurantId,
      restaurant: restaurantNames.get(String(sub.restaurantId)),
      status: sub.status,
      deliveredAt: sub.deliveredAt,
      canAskForRefund: refundBlocker(order, sub) || "yes",
      items: sub.items.map(({ foodId, name, price, quantity }) => ({ foodId, name, price, quantity })),
    })),
    refunds: refunds
      .filter((refund) => String(refund.orderId) === String(order._id))
      .map(({ items, status, requestedAmount, refundedAmount, method, decisionNote }) => ({
        items: items.map(({ name, quantity }) => ({ name, quantity })),
        status: status === "pending" ? "waiting for the restaurant's decision" : status,
        requestedAmount, refundedAmount, decisionNote,
        method: method === "card" ? "card" : "store credit",
      })),
  };
};

const describeAll = async (orders, userId) => {
  const [refunds, restaurants] = await Promise.all([
    refundModel.find({ userId, orderId: { $in: orders.map((order) => order._id) } }).lean(),
    restaurantModel.find({}, { name: 1 }).lean(),
  ]);
  return orders.map((order) => describeOrder(order, refunds, names(restaurants)));
};

const orders = handle(async (req, res) => {
  const found = await orderModel.find({ userId: req.user.id }).sort({ date: -1 }).limit(5);
  res.json({ success: true, data: await describeAll(found, req.user.id) });
});

const orderById = handle(async (req, res) => {
  const order = await orderModel.findOne({ _id: requireId(req.params.orderId, "orderId"), userId: req.user.id });
  if (!order) throw new HttpError(404, "Order not found");
  res.json({ success: true, data: (await describeAll([order], req.user.id))[0] });
});

const describeAction = ({ _id, type, summary, amount, needsPhoto, expiresAt }) => ({
  actionId: _id, type, summary, amount, needsPhoto, expiresAt,
});

const propose = (type) =>
  handle(async (req, res) => {
    const action = await proposeAction(req.user.id, type, req.body);
    res.status(201).json({ success: true, data: describeAction(action) });
  });

const escalate = handle(async (req, res) => {
  const chatId = requireText(req.body.chatId, "chatId", 64);
  const { orderId } = req.body;
  if (orderId && !(await orderModel.exists({ _id: requireId(orderId, "orderId"), userId: req.user.id }))) {
    throw new HttpError(404, "Order not found");
  }
  const { summary, message, transcript } = req.body;
  const ticket = await handOver({ userId: req.user.id, chatId, orderId, summary, message, transcript });
  res.status(201).json({ success: true, data: { ticket: `#${String(ticket._id).slice(-6)}`, status: ticket.status } });
});

// Decisions and staff replies that belong in this chat.
const updates = handle(async (req, res) => {
  res.json({ success: true, data: await chatUpdates(req.user.id, requireText(req.query.chatId, "chatId", 64)) });
});

// The next two use the customer's own login. An agent token is refused there.
const confirm = handle(async (req, res) => {
  const { action, message } = await confirmAction(
    req.user.id, req.params.id, (req.files || []).map((file) => file.buffer)
  );
  await writeAudit({
    userId: req.user.id, by: "customer", action: `confirm:${action.type}`,
    details: { actionId: String(action._id), orderId: String(action.orderId), amount: action.amount }, status: 200,
  });
  res.json({ success: true, message });
});

const dismiss = handle(async (req, res) => {
  await dismissAction(req.user.id, req.params.id);
  res.json({ success: true });
});

export { createSession, me, searchMenu, listRestaurants, cart, promotions, orders, orderById, propose, escalate, updates, confirm, dismiss };
