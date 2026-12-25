import orderModel from "../models/orderModel.js";
import userModel from "../models/userModel.js";
import { restaurantScope } from "../middleware/access.js";
import { priceOrder } from "../services/pricing.js";
import { startCheckout, syncPayment } from "../services/payments.js";
import { phaseOf, setDeliveryStatus, STATUS, statusOfPhase, typicalTime } from "../services/orderStatus.js";
import { handle, HttpError, requireId, requireText } from "../utils/http.js";

const ADDRESS_FIELDS = ["firstName", "lastName", "email", "street", "city", "state", "zipcode", "country", "phone"];

const readAddress = (address) =>
  Object.fromEntries(ADDRESS_FIELDS.map((field) => [field, requireText(address?.[field], field, 200)]));

const createOrder = async (req, fields) => {
  const address = readAddress(req.body.address);
  const pricing = await priceOrder(req.body);

  // The site sends the total it showed. If prices changed since, ask again instead of charging more.
  const { expectedTotal } = req.body;
  if (expectedTotal !== undefined && Math.round(expectedTotal * 100) !== Math.round(pricing.total * 100)) {
    throw new HttpError(409, `Prices have changed. The new total is ₹${pricing.total}. Please review your order.`);
  }

  return orderModel.create({
    ...pricing,
    ...fields,
    subOrders: pricing.subOrders.map((sub) => ({ ...sub, status: fields.status })),
    userId: req.user.id,
    address,
    payment: false,
    statusTimeline: [{ status: fields.status, at: new Date() }],
  });
};

// Card order: nothing is cooked, and the cart is kept, until the provider confirms payment.
const placeOrder = handle(async (req, res) => {
  const order = await createOrder(req, { paymentMethod: "card", status: STATUS.AWAITING_PAYMENT });
  const url = await startCheckout(order, process.env.FRONTEND_URL || "http://localhost:5173");
  res.json({ success: true, session_url: url, orderId: order._id });
});

const placeOrderCOD = handle(async (req, res) => {
  const order = await createOrder(req, { paymentMethod: "cod", status: STATUS.PROCESSING });
  await userModel.updateOne({ _id: req.user.id }, { cartData: {} });
  res.json({ success: true, orderId: order._id });
});

// Called when the customer returns from the payment page. The answer comes from the provider.
const verifyOrder = handle(async (req, res) => {
  const order = await orderModel.findOne({ _id: requireId(req.body.orderId, "orderId"), userId: req.user.id });
  if (!order) throw new HttpError(404, "Order not found");
  const status = await syncPayment(order, { cancel: req.body.cancelled === true });
  res.json({ success: status === "paid", status });
});

const userOrders = handle(async (req, res) => {
  const orders = await orderModel.find({ userId: req.user.id }).select("-paymentSessionId").sort({ date: -1 });
  res.json({ success: true, data: orders.map((order) => ({ ...order.toJSON(), typicalTime: typicalTime(order.status) })) });
});

// What a restaurant sees: its own part of the order, with its own totals.
const partialOrder = (order, scope) => {
  const parts = order.subOrders.filter((sub) => scope.includes(String(sub.restaurantId)));
  const sum = (field) => Math.round(parts.reduce((total, sub) => total + (sub[field] || 0), 0) * 100) / 100;
  const status = parts.length === 1 ? parts[0].status : order.status;
  return {
    ...order,
    items: parts.flatMap((sub) => sub.items),
    subOrders: parts,
    statusTimeline: order.statusTimeline.filter((t) => !t.restaurantId || scope.includes(String(t.restaurantId))),
    status,
    deliveryPhase: phaseOf(status),
    subTotal: sum("subTotal"),
    deliveryFee: sum("deliveryFee"),
    promoDiscount: sum("promoDiscount"),
    total: sum("total"),
    amount: sum("total"),
  };
};

// Orders to work on. Unpaid and cancelled ones never reach the restaurant.
const listOrders = handle(async (req, res) => {
  const scope = restaurantScope(req.user, req.query.restaurantId);
  const filter = { status: { $nin: [STATUS.AWAITING_PAYMENT, STATUS.CANCELLED] } };
  if (scope) filter["subOrders.restaurantId"] = { $in: scope };

  const orders = await orderModel.find(filter).select("-paymentSessionId -paymentIntentId").sort({ date: -1 }).lean();
  res.json({ success: true, data: scope ? orders.map((order) => partialOrder(order, scope)) : orders });
});

const changeStatus = async (req, orderId, status) => {
  const order = await orderModel.findById(requireId(orderId, "orderId"));
  if (!order) throw new HttpError(404, "Order not found");

  const scope = restaurantScope(req.user, req.body.restaurantId);
  if (scope && !order.subOrders.some((sub) => scope.includes(String(sub.restaurantId)))) {
    throw new HttpError(404, "Order not found");
  }
  if (req.body.driverId !== undefined) order.driverId = requireText(req.body.driverId, "driverId", 50);
  if (status) setDeliveryStatus(order, status, scope);
  return order.save();
};

const updateStatus = handle(async (req, res) => {
  if (!req.body.status) throw new HttpError(400, "status is required");
  await changeStatus(req, req.body.orderId, req.body.status);
  res.json({ success: true, message: "Status Updated" });
});

const updateDeliveryPhase = handle(async (req, res) => {
  const { phase } = req.body;
  const status = phase && statusOfPhase(phase);
  if (phase && !status) throw new HttpError(400, "Invalid phase");
  await changeStatus(req, req.params.orderId, status);
  res.json({ success: true, message: "Delivery updated" });
});

const readDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, "Invalid date");
  return date;
};

// Revenue is what customers paid on delivered orders (dishes + delivery - discount), less refunds.
const revenueMetrics = handle(async (req, res) => {
  const { restaurantId, from, to } = req.query;
  const scope = restaurantScope(req.user, restaurantId)?.map((id) => requireId(id));
  if (scope && !scope.length) throw new HttpError(403, "No restaurants assigned to this owner");

  const match = {};
  if (from || to) match.date = { ...(from && { $gte: readDate(from) }), ...(to && { $lte: readDate(to) }) };

  const revenue = {
    $sum: { $subtract: [{ $ifNull: ["$subOrders.total", 0] }, { $ifNull: ["$subOrders.refundedAmount", 0] }] },
  };
  const orders = { $addToSet: "$_id" };
  const [result] = await orderModel.aggregate([
    { $match: match },
    { $unwind: "$subOrders" },
    {
      $match: {
        "subOrders.status": STATUS.DELIVERED,
        ...(scope && { "subOrders.restaurantId": { $in: scope } }),
      },
    },
    {
      $facet: {
        restaurants: [
          { $group: { _id: "$subOrders.restaurantId", revenue, orders } },
          { $project: { _id: 0, restaurantId: "$_id", revenue: { $round: ["$revenue", 2] }, orders: { $size: "$orders" } } },
          { $sort: { revenue: -1 } },
        ],
        timeseries: [
          {
            $group: {
              _id: { $dateToString: { format: "%Y-%m-%d", date: "$date", timezone: "Asia/Kolkata" } },
              revenue,
              orders,
            },
          },
          { $project: { _id: 0, day: "$_id", revenue: { $round: ["$revenue", 2] }, orders: { $size: "$orders" } } },
          { $sort: { day: 1 } },
        ],
        summary: [
          { $group: { _id: null, revenue, orders } },
          { $project: { _id: 0, totalRevenue: { $round: ["$revenue", 2] }, totalOrders: { $size: "$orders" } } },
        ],
      },
    },
  ]);

  const { totalRevenue = 0, totalOrders = 0 } = result.summary[0] || {};
  const avgOrderValue = totalOrders ? Math.round((totalRevenue / totalOrders) * 100) / 100 : 0;
  res.json({
    success: true,
    data: {
      summary: { totalRevenue, totalOrders, avgOrderValue },
      restaurants: result.restaurants,
      timeseries: result.timeseries,
    },
  });
});

export {
  placeOrder,
  placeOrderCOD,
  verifyOrder,
  userOrders,
  listOrders,
  updateStatus,
  updateDeliveryPhase,
  revenueMetrics,
};
