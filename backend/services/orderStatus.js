import { HttpError } from "../utils/http.js";

export const STATUS = {
  AWAITING_PAYMENT: "Awaiting Payment",
  PROCESSING: "Food Processing",
  OUT: "Out For Delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

// In delivery order. Phase names are what the sites use.
const STEPS = [
  { status: STATUS.PROCESSING, phase: "at_restaurant" },
  { status: STATUS.OUT, phase: "delivering" },
  { status: STATUS.DELIVERED, phase: "delivered" },
];
// A rough, fixed guide to the time left at each stage, the same for every order. Nothing is measured or tracked.
// The site and the assistant both show this one, so they never disagree.
const TYPICAL_TIME = { [STATUS.PROCESSING]: "12-18 min", [STATUS.OUT]: "8-12 min" };
export const typicalTime = (status) => TYPICAL_TIME[status] || null;

const stepOf = (status) => STEPS.findIndex((step) => step.status === status);

export const phaseOf = (status) => STEPS[stepOf(status)]?.phase || "at_restaurant";
export const statusOfPhase = (phase) => STEPS.find((step) => step.phase === phase)?.status;

// Moves the given restaurants' parts of an order (all parts when null).
// The order itself is only as far along as its slowest part.
export const setDeliveryStatus = (order, status, restaurantIds = null) => {
  if (stepOf(status) < 0) throw new HttpError(400, "Invalid status");
  if (stepOf(order.status) < 0) throw new HttpError(409, `This order is ${order.status.toLowerCase()}`);

  const parts = order.subOrders.filter((sub) => !restaurantIds || restaurantIds.includes(String(sub.restaurantId)));
  if (!parts.length) throw new HttpError(404, "Order not found");
  if (parts.some((sub) => sub.status === STATUS.DELIVERED && status !== STATUS.DELIVERED)) {
    throw new HttpError(409, "A delivered order cannot be changed");
  }

  const at = new Date();
  for (const sub of parts) {
    if (sub.status === status) continue;
    sub.status = status;
    if (status === STATUS.DELIVERED) sub.deliveredAt = at;
    order.statusTimeline.push({ status, at, restaurantId: sub.restaurantId });
  }

  const slowest = Math.min(...order.subOrders.map((sub) => stepOf(sub.status)));
  order.status = STEPS[slowest].status;
  order.deliveryPhase = STEPS[slowest].phase;
  if (order.status === STATUS.DELIVERED && order.paymentMethod === "cod") order.payment = true;
};
