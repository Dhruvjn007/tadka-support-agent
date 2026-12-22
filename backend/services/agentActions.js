import agentActionModel from "../models/agentActionModel.js";
import orderModel from "../models/orderModel.js";
import { HttpError, requireId, requireText } from "../utils/http.js";
import { cancelBlocker, cancelOrder } from "./cancelOrder.js";
import { quoteRefund, requestRefund } from "./refunds.js";

const LIFETIME_MS = 15 * 60 * 1000; // long enough to take a photo

const findOrder = async (orderId, userId) => {
  const order = await orderModel.findOne({ _id: requireId(String(orderId), "orderId"), userId });
  if (!order) throw new HttpError(404, "Order not found");
  return order;
};

const shortRef = (order) => `#${String(order._id).slice(-6)}`;

const build = {
  async cancel_order(userId, input) {
    const order = await findOrder(input.orderId, userId);
    const blocker = cancelBlocker(order);
    if (blocker) throw new HttpError(409, blocker);
    return {
      orderId: order._id,
      amount: order.total,
      summary: `Cancel order ${shortRef(order)} (₹${order.total})`,
    };
  },

  async request_refund(userId, input) {
    const { restaurantId, items, reason, description } = input;
    const chatSummary = input.chatSummary ? requireText(input.chatSummary, "Summary", 500) : undefined;
    const quote = await quoteRefund({ userId, ...input });
    const dishes = quote.items.map((item) => `${item.name} x ${item.quantity}`).join(", ");
    return {
      orderId: quote.order._id,
      params: { restaurantId, items: items || [], reason, description, chatSummary },
      amount: quote.amount,
      needsPhoto: quote.needsPhoto,
      summary: `Ask the restaurant to refund ₹${quote.amount} for ${dishes} (order ${shortRef(quote.order)})`,
    };
  },
};

// Called by the assistant. It only writes down what the customer would be agreeing to.
export const proposeAction = async (userId, type, input) => {
  if (!Object.hasOwn(build, type)) throw new HttpError(400, "Unknown action");
  const chatId = input.chatId ? requireText(input.chatId, "chatId", 64) : undefined;
  const details = await build[type](userId, input);
  // A newer proposal for the same order replaces the old one.
  await agentActionModel.updateMany(
    { userId, type, orderId: details.orderId, status: "pending" },
    { status: "dismissed" }
  );
  return agentActionModel.create({ userId, type, chatId, ...details, expiresAt: new Date(Date.now() + LIFETIME_MS) });
};

const run = {
  async cancel_order(action) {
    const order = await findOrder(action.orderId, action.userId);
    if (order.total !== action.amount) throw new HttpError(409, "This order has changed. Please ask again.");
    await cancelOrder(order);
    return "Your order is cancelled.";
  },

  async request_refund(action, photos) {
    await requestRefund({
      userId: action.userId,
      orderId: String(action.orderId),
      ...action.params,
      chatId: action.chatId,
      photos,
      idempotencyKey: `action_${action._id}`,
      expectedAmount: action.amount,
    });
    return "Your refund request was sent to the restaurant. You will see their decision here and in My Orders.";
  },
};

// Called with the customer's own login, never by the assistant. Works once.
export const confirmAction = async (userId, actionId, photos) => {
  const action = await agentActionModel.findOneAndUpdate(
    { _id: requireId(actionId), userId, status: "pending", expiresAt: { $gt: new Date() } },
    { status: "running" },
    { returnDocument: "after" }
  );
  if (!action) throw new HttpError(409, "This was already used, or it has expired. Please ask the assistant again.");
  try {
    const message = await run[action.type](action, photos);
    await agentActionModel.updateOne({ _id: action._id }, { status: "done" });
    return { action, message };
  } catch (error) {
    // Nothing happened, so the customer may fix the problem (a missing photo, say) and press again.
    await agentActionModel.updateOne({ _id: action._id }, { status: "pending" });
    throw error;
  }
};

export const dismissAction = async (userId, actionId) => {
  await agentActionModel.updateOne({ _id: requireId(actionId), userId, status: "pending" }, { status: "dismissed" });
};
