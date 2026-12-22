import orderModel from "../models/orderModel.js";
import refundModel from "../models/refundModel.js";
import userModel from "../models/userModel.js";
import { assertOwnsRestaurant, restaurantScope } from "../middleware/access.js";
import { photoDir } from "../services/refundPhotos.js";
import { approveRefund, recentRefundCounts, rejectRefund, requestRefund, sendCardRefund } from "../services/refunds.js";
import { suggest } from "../services/refundSignals.js";
import { handle, HttpError, requireId } from "../utils/http.js";

const forCustomer = (refund) => {
  const { _id, orderId, restaurantId, items, reason, description, requestedAmount, refundedAmount, method, status, decisionNote, createdAt, decidedAt } = refund;
  return {
    _id, orderId, restaurantId, items, reason, description, requestedAmount, refundedAmount, method, status, decisionNote, createdAt, decidedAt,
    photoCount: refund.photos.length,
  };
};

const hintsForOwner = ({ status, reason, check }) => {
  if (!check?.state) return null;
  // Once it is decided, nobody is waiting for the check any more.
  const state = check.state === "waiting" && status !== "pending" ? "unavailable" : check.state;
  return { state, level: check.level, reasons: check.reasons || [], description: check.report?.description, suggestion: status === "pending" ? suggest({ reason, ...check }) : undefined };
};

// This restaurant's part of the order, and when things happened.
const orderForOwner = (order, refund) => {
  const part = order?.subOrders.find((sub) => String(sub.restaurantId) === String(refund.restaurantId?._id));
  if (!part) return null;
  return {
    items: part.items.map(({ name, quantity, price }) => ({ name, quantity, price })),
    total: part.total,
    refundedAmount: part.refundedAmount || 0,
    paymentMethod: order.paymentMethod === "card" ? "card" : "cash",
    placedAt: order._id.getTimestamp(),
    deliveredAt: part.deliveredAt,
  };
};

const parseItems = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(400, "Invalid dishes");
  }
};

// Multipart form, because it carries photos.
const createRefund = handle(async (req, res) => {
  const { orderId, restaurantId, reason, description, idempotencyKey } = req.body;
  const refund = await requestRefund({
    userId: req.user.id,
    orderId,
    restaurantId,
    items: parseItems(req.body.items),
    reason,
    description,
    photos: (req.files || []).map((file) => file.buffer),
    idempotencyKey,
  });
  res.status(201).json({ success: true, data: forCustomer(refund) });
});

const myRefunds = handle(async (req, res) => {
  const [refunds, user] = await Promise.all([
    refundModel.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean(),
    userModel.findById(req.user.id),
  ]);
  res.json({ success: true, data: refunds.map(forCustomer), storeCredit: (user.storeCreditPaise || 0) / 100 });
});

// For owners (their restaurants) and admins (all).
const listRefunds = handle(async (req, res) => {
  const scope = restaurantScope(req.user, req.query.restaurantId);
  const filter = scope ? { restaurantId: { $in: scope } } : {};
  if (req.query.status) filter.status = String(req.query.status);

  const refunds = await refundModel
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .populate("userId", "name")
    .populate("restaurantId", "name")
    .lean();
  const [counts, orders] = await Promise.all([
    recentRefundCounts(refunds.map((refund) => refund.userId?._id).filter(Boolean)),
    orderModel.find({ _id: { $in: refunds.map((refund) => refund.orderId) } }).lean(),
  ]);
  const orderById = new Map(orders.map((order) => [String(order._id), order]));
  const data = refunds.map((refund) => ({
    ...forCustomer(refund),
    check: hintsForOwner(refund),
    order: orderForOwner(orderById.get(String(refund.orderId)), refund),
    chatSummary: refund.chatSummary,
    restaurantId: refund.restaurantId?._id,
    restaurantName: refund.restaurantId?.name,
    customerName: refund.userId?.name,
    requestsLast30Days: counts.get(String(refund.userId?._id)) || 0,
  }));
  res.json({ success: true, data });
});

const pendingCount = handle(async (req, res) => {
  const scope = restaurantScope(req.user);
  const count = await refundModel.countDocuments({ status: "pending", ...(scope && { restaurantId: { $in: scope } }) });
  res.json({ success: true, count });
});

const findRefund = async (id) => {
  const refund = await refundModel.findById(requireId(id));
  if (!refund) throw new HttpError(404, "Refund not found");
  return refund;
};

// Only the owner of that restaurant decides. Admins can look, but not approve.
const decideRefund = handle(async (req, res) => {
  const refund = await findRefund(req.params.id);
  if (req.user.role !== "restaurantOwner") throw new HttpError(403, "Only the restaurant's owner can decide this");
  assertOwnsRestaurant(req.user, refund.restaurantId);

  const { decision, amount, note } = req.body;
  const input = { refund, userId: req.user.id, amount, note };
  if (decision !== "approve" && decision !== "reject") throw new HttpError(400, "Invalid decision");
  const updated = decision === "approve" ? await approveRefund(input) : await rejectRefund(input);
  res.json({ success: true, data: forCustomer(updated) });
});

// Sends an already approved card refund again after the payment provider failed.
const retryRefund = handle(async (req, res) => {
  const refund = await findRefund(req.params.id);
  assertOwnsRestaurant(req.user, refund.restaurantId);
  if (refund.status !== "processing") throw new HttpError(409, "There is nothing to send again");
  try {
    res.json({ success: true, data: forCustomer(await sendCardRefund(refund)) });
  } catch (error) {
    console.error(`Card refund ${refund._id} was not sent:`, error.message);
    throw new HttpError(502, "The payment provider did not accept the refund. Please try again later.");
  }
});

const refundPhoto = handle(async (req, res) => {
  const refund = await findRefund(req.params.id);
  const allowed =
    req.user.role === "admin" ||
    String(refund.userId) === req.user.id ||
    (req.user.role === "restaurantOwner" && req.user.restaurantIds.includes(String(refund.restaurantId)));
  const name = allowed && refund.photos[Number(req.params.index)];
  if (!name) throw new HttpError(404, "Photo not found");

  res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  res.sendFile(name, { root: photoDir(), cacheControl: false }, (error) => {
    if (error && !res.headersSent) res.status(404).json({ success: false, message: "Photo not found" });
  });
});

export { createRefund, myRefunds, listRefunds, pendingCount, decideRefund, retryRefund, refundPhoto };
