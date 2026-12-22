import orderModel from "../models/orderModel.js";
import userModel from "../models/userModel.js";
import { getPaymentProvider } from "../payments/index.js";
import { HttpError } from "../utils/http.js";
import { STATUS } from "./orderStatus.js";

const unpaid = (order) => ({ _id: order._id, payment: false, status: STATUS.AWAITING_PAYMENT });

const cancelUnpaid = (order) =>
  orderModel.findOneAndUpdate(
    unpaid(order),
    {
      $set: { status: STATUS.CANCELLED, "subOrders.$[].status": STATUS.CANCELLED },
      $push: { statusTimeline: { status: STATUS.CANCELLED, at: new Date() } },
      $inc: { __v: 1 },
    },
    { returnDocument: "after" }
  );

export const startCheckout = async (order, siteUrl) => {
  const provider = getPaymentProvider();
  try {
    const { url, sessionId } = await provider.createCheckout({
      order,
      successUrl: `${siteUrl}/verify?orderId=${order._id}`,
      cancelUrl: `${siteUrl}/verify?orderId=${order._id}&cancelled=true`,
    });
    await orderModel.updateOne({ _id: order._id }, { paymentProvider: provider.name, paymentSessionId: sessionId });
    return url;
  } catch (error) {
    await cancelUnpaid(order);
    throw error;
  }
};

// Asks the provider what happened and records it. Safe to call many times: the
// browser return and the webhook both use it, and only one of them can win.
// Returns "paid", "pending" or "cancelled".
export const syncPayment = async (order, { cancel = false } = {}) => {
  if (order.paymentMethod !== "card") throw new HttpError(400, "This order is not paid online");
  if (order.payment) return "paid";
  if (order.status === STATUS.CANCELLED) return "cancelled";
  if (!order.paymentSessionId) return "pending";

  const provider = getPaymentProvider(order.paymentProvider);
  if (cancel) await provider.cancelCheckout(order.paymentSessionId);
  const payment = await provider.getPayment(order.paymentSessionId);

  if (payment.status === "cancelled") {
    await cancelUnpaid(order);
    return "cancelled";
  }
  if (payment.status !== "paid") return "pending";

  const expected = Math.round(order.total * 100);
  if (payment.orderId !== String(order._id) || payment.amountPaise !== expected || payment.currency !== "inr") {
    console.error(`Payment for order ${order._id} does not match the order`);
    throw new HttpError(409, "The payment does not match this order");
  }

  const updated = await orderModel.findOneAndUpdate(unpaid(order), {
    $set: {
      payment: true,
      paymentIntentId: payment.paymentId,
      status: STATUS.PROCESSING,
      "subOrders.$[].status": STATUS.PROCESSING,
    },
    $push: {
      statusTimeline: { $each: [{ status: "Paid", at: new Date() }, { status: STATUS.PROCESSING, at: new Date() }] },
    },
    $inc: { __v: 1 },
  });
  if (updated) await userModel.updateOne({ _id: order.userId }, { cartData: {} });
  return "paid";
};
