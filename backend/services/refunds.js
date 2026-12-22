import mongoose from "mongoose";
import orderModel from "../models/orderModel.js";
import refundModel, { REASONS } from "../models/refundModel.js";
import userModel from "../models/userModel.js";
import { getPaymentProvider } from "../payments/index.js";
import { HttpError, requireId, requireText } from "../utils/http.js";
import { STATUS } from "./orderStatus.js";
import { checkSoon } from "./refundCheck.js";
import { deletePhotos, savePhotos } from "./refundPhotos.js";

export const REFUND_WINDOW_HOURS = 24;

const toPaise = (rupees) => Math.round((rupees || 0) * 100);
const partOf = (order, restaurantId) =>
  order.subOrders.find((sub) => String(sub.restaurantId) === String(restaurantId));

// Why no refund can be requested for this restaurant's part, or null when it can.
export const refundBlocker = (order, part) => {
  if (part.status !== STATUS.DELIVERED || !part.deliveredAt) return "Refunds can be requested only after delivery";
  if (!order.payment) return "This order has not been paid";
  if (Date.now() - part.deliveredAt.getTime() > REFUND_WINDOW_HOURS * 60 * 60 * 1000) {
    return `Refunds must be requested within ${REFUND_WINDOW_HOURS} hours of delivery`;
  }
  return null;
};

// Each dish can be claimed once, whatever was decided about it.
const readItems = (rawItems, part, earlier) => {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new HttpError(400, "Choose at least one dish");
  const wanted = new Map();
  for (const raw of rawItems) {
    const id = requireId(raw?.foodId, "dish").toString();
    if (!Number.isInteger(raw.quantity) || raw.quantity < 1) throw new HttpError(400, "Invalid quantity");
    wanted.set(id, (wanted.get(id) || 0) + raw.quantity);
  }
  return [...wanted].map(([id, quantity]) => {
    const line = part.items.find((item) => String(item.foodId) === id);
    if (!line) throw new HttpError(400, "That dish is not in this order");
    const claimed = earlier
      .flatMap((refund) => refund.items)
      .filter((item) => String(item.foodId) === id)
      .reduce((sum, item) => sum + item.quantity, 0);
    if (claimed + quantity > line.quantity) {
      throw new HttpError(409, `A refund was already requested for ${line.name}`);
    }
    return { foodId: line.foodId, name: line.name, quantity, price: line.price };
  });
};

// The customer's share of what they paid for these dishes, after any discount.
// The delivery fee is included only when nothing arrived.
const refundAmount = (items, part, reason) => {
  const remaining = toPaise(part.total) - toPaise(part.refundedAmount);
  const dishes = items.reduce((sum, item) => sum + toPaise(item.price) * item.quantity, 0);
  const subTotal = toPaise(part.subTotal);
  const afterDiscount = Math.round((dishes * (subTotal - toPaise(part.promoDiscount))) / subTotal);
  const amount = Math.min(reason === "not_received" ? toPaise(part.total) : afterDiscount, remaining);
  if (amount <= 0) throw new HttpError(400, "There is nothing left to refund on this order");
  return amount / 100;
};

const everything = (part) => part.items.map((item) => ({ foodId: String(item.foodId), quantity: item.quantity }));

// Checks every rule and works out the amount, without creating anything.
export const quoteRefund = async ({ userId, orderId, restaurantId, items, reason, description }) => {
  if (!REASONS.includes(reason)) throw new HttpError(400, "Choose a reason");
  const text = requireText(description, "Description", 1000);
  const order = await orderModel.findOne({ _id: requireId(orderId, "orderId"), userId });
  const part = order && partOf(order, requireId(restaurantId, "restaurantId"));
  if (!part) throw new HttpError(404, "Order not found");
  const blocker = refundBlocker(order, part);
  if (blocker) throw new HttpError(400, blocker);

  const earlier = await refundModel.find({ orderId: order._id, restaurantId: part.restaurantId });
  if (earlier.some((refund) => refund.status === "pending")) {
    throw new HttpError(409, "A refund request for this order is already waiting for the restaurant");
  }
  const claimed = readItems(reason === "not_received" ? everything(part) : items, part, earlier);
  return {
    order,
    part,
    items: claimed,
    description: text,
    amount: refundAmount(claimed, part, reason),
    // Food that never came cannot be photographed. Everything else needs a photo.
    needsPhoto: reason !== "not_received",
  };
};

// Creates a request for the restaurant owner. Nothing is ever refunded here.
export const requestRefund = async ({ photos, idempotencyKey, expectedAmount, chatId, chatSummary, ...input }) => {
  const { userId, reason } = input;
  const key = requireText(idempotencyKey, "Idempotency key", 100);
  const sameRequest = () => refundModel.findOne({ userId, idempotencyKey: key });
  const repeated = await sameRequest();
  if (repeated) return repeated;

  let quote;
  try {
    quote = await quoteRefund(input);
  } catch (error) {
    // A parallel copy of this same request may have been saved a moment ago.
    const winner = await sameRequest();
    if (winner) return winner;
    throw error;
  }
  const { order, part, amount } = quote;
  if (expectedAmount !== undefined && expectedAmount !== amount) {
    throw new HttpError(409, "The refund amount has changed. Please ask again.");
  }
  if (quote.needsPhoto && !photos.length) throw new HttpError(400, "Please add a photo of the food");

  const saved = await savePhotos(photos);
  try {
    const refund = await refundModel.create({
      orderId: order._id,
      userId,
      restaurantId: part.restaurantId,
      items: quote.items,
      reason,
      description: quote.description,
      chatId,
      chatSummary,
      photos: saved.map((photo) => photo.name),
      photoFacts: saved,
      requestedAmount: amount,
      method: order.paymentMethod === "card" ? "card" : "store_credit",
      idempotencyKey: key,
    });
    checkSoon();
    return refund;
  } catch (error) {
    await deletePhotos(saved.map((photo) => photo.name));
    if (error.code !== 11000) throw error;
    const winner = await sameRequest();
    if (winner) return winner;
    throw new HttpError(409, "A refund request for this order is already waiting for the restaurant");
  }
};

// Sends an approved card refund. Safe to repeat: the provider sees the same key each time.
export const sendCardRefund = async (refund) => {
  const order = await orderModel.findById(refund.orderId);
  const { refundId } = await getPaymentProvider(order.paymentProvider).refund({
    paymentId: order.paymentIntentId,
    amountPaise: toPaise(refund.refundedAmount),
    idempotencyKey: `refund_${refund._id}`,
  });
  return refundModel.findOneAndUpdate(
    { _id: refund._id, status: "processing" },
    { status: "refunded", providerRefundId: refundId },
    { returnDocument: "after" }
  ).then((updated) => updated || refundModel.findById(refund._id));
};

export const rejectRefund = async ({ refund, userId, note }) => {
  const decisionNote = requireText(note, "A reason for the customer", 500);
  const updated = await refundModel.findOneAndUpdate(
    { _id: refund._id, status: "pending" },
    { status: "rejected", decidedBy: userId, decidedAt: new Date(), decisionNote },
    { returnDocument: "after" }
  );
  if (!updated) throw new HttpError(409, "This request was already decided");
  return updated;
};

export const approveRefund = async ({ refund, userId, amount = refund.requestedAmount, note }) => {
  const paise = typeof amount === "number" ? toPaise(amount) : NaN;
  if (!(paise > 0) || paise > toPaise(refund.requestedAmount)) {
    throw new HttpError(400, `The amount must be more than ₹0 and at most ₹${refund.requestedAmount}`);
  }
  const decisionNote = note ? requireText(note, "Note", 500) : undefined;
  if (paise < toPaise(refund.requestedAmount) && !decisionNote) {
    throw new HttpError(400, "Tell the customer why the amount is lower");
  }

  // The decision, the order's refunded total and any store credit change together or not at all.
  const approved = await mongoose.connection.transaction(async (session) => {
    const claimed = await refundModel.findOneAndUpdate(
      { _id: refund._id, status: "pending" },
      {
        status: refund.method === "store_credit" ? "refunded" : "processing",
        refundedAmount: paise / 100,
        decidedBy: userId,
        decidedAt: new Date(),
        decisionNote,
      },
      { returnDocument: "after", session }
    );
    if (!claimed) throw new HttpError(409, "This request was already decided");

    const order = await orderModel.findById(refund.orderId).session(session);
    const part = partOf(order, refund.restaurantId);
    const refunded = toPaise(part.refundedAmount) + paise;
    if (!order.payment || refunded > toPaise(part.total)) {
      throw new HttpError(409, "This is more than the customer paid");
    }
    part.refundedAmount = refunded / 100;
    await order.save({ session });

    if (refund.method === "store_credit") {
      await userModel.updateOne({ _id: refund.userId }, { $inc: { storeCreditPaise: paise } }, { session });
    }
    return claimed;
  });

  if (approved.method === "store_credit") return approved;
  try {
    return await sendCardRefund(approved);
  } catch (error) {
    // Still approved, and the money is reserved. It stays "processing" until someone retries.
    console.error(`Card refund ${refund._id} was not sent:`, error.message);
    return approved;
  }
};

// Shown to the owner as context. It never decides anything.
export const recentRefundCounts = async (userIds) => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const rows = await refundModel.aggregate([
    { $match: { userId: { $in: userIds }, createdAt: { $gte: since } } },
    { $group: { _id: "$userId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
};
