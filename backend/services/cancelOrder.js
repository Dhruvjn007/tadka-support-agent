import orderModel from "../models/orderModel.js";
import { HttpError } from "../utils/http.js";
import { STATUS } from "./orderStatus.js";
import { syncPayment } from "./payments.js";

// Why an order cannot be cancelled by the customer, or null when it can.
export const cancelBlocker = (order) => {
  if (order.status === STATUS.CANCELLED) return "This order is already cancelled";
  if (order.status === STATUS.AWAITING_PAYMENT) return null;
  if (order.subOrders.some((sub) => sub.status !== STATUS.PROCESSING)) {
    return "This order has already left the restaurant";
  }
  // Giving money back is always a person's decision.
  if (order.payment) return "This order is already paid, so a person has to cancel it";
  return null;
};

export const cancelOrder = async (order) => {
  const blocker = cancelBlocker(order);
  if (blocker) throw new HttpError(409, blocker);

  if (order.status === STATUS.AWAITING_PAYMENT) {
    const result = await syncPayment(order, { cancel: true });
    if (result !== "cancelled") throw new HttpError(409, "This order was just paid, so a person has to cancel it");
    return;
  }
  // Checked again inside the update, in case the restaurant sent it out a moment ago.
  const updated = await orderModel.findOneAndUpdate(
    {
      _id: order._id,
      payment: false,
      status: STATUS.PROCESSING,
      subOrders: { $not: { $elemMatch: { status: { $ne: STATUS.PROCESSING } } } },
    },
    {
      $set: { status: STATUS.CANCELLED, "subOrders.$[].status": STATUS.CANCELLED },
      $push: { statusTimeline: { status: STATUS.CANCELLED, at: new Date() } },
      $inc: { __v: 1 },
    }
  );
  if (!updated) throw new HttpError(409, "This order has just changed and can no longer be cancelled");
};
