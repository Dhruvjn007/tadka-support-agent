import crypto from "crypto";
import fakePaymentModel from "../models/fakePaymentModel.js";

const newId = (prefix) => `${prefix}_${crypto.randomBytes(24).toString("hex")}`;

// Demo provider. It works like a real one: the customer pays on a separate page
// (/pay on the customer site) and the API asks here whether that happened.
export const fakeProvider = {
  name: "fake",

  async createCheckout({ order, successUrl, cancelUrl }) {
    const sessionId = newId("fake_cs");
    await fakePaymentModel.create({
      sessionId,
      orderId: order._id.toString(),
      amountPaise: Math.round(order.total * 100),
      successUrl,
      cancelUrl,
    });
    return { url: `${new URL(successUrl).origin}/pay?session=${sessionId}`, sessionId };
  },

  async getPayment(sessionId) {
    const session = await fakePaymentModel.findOne({ sessionId });
    if (!session) return { status: "cancelled" };
    const { status, paymentId, orderId, amountPaise } = session;
    return { status, paymentId, orderId, amountPaise, currency: "inr" };
  },

  async cancelCheckout(sessionId) {
    await fakePaymentModel.updateOne({ sessionId, status: "open" }, { status: "cancelled" });
  },

  async refund({ paymentId, amountPaise, idempotencyKey }) {
    // One atomic update: skipped if the key was used or the total would pass what was paid.
    await fakePaymentModel.updateOne(
      {
        paymentId,
        status: "paid",
        "refunds.key": { $ne: idempotencyKey },
        $expr: { $lte: [{ $add: [{ $sum: "$refunds.amountPaise" }, amountPaise] }, "$amountPaise"] },
      },
      { $push: { refunds: { key: idempotencyKey, refundId: newId("fake_re"), amountPaise } } }
    );
    const payment = await fakePaymentModel.findOne({ paymentId, "refunds.key": idempotencyKey });
    if (!payment) throw new Error("The fake provider refused the refund");
    return { refundId: payment.refunds.find((refund) => refund.key === idempotencyKey).refundId };
  },

  // Used only by the demo payment page.
  async pay(sessionId) {
    await fakePaymentModel.updateOne({ sessionId, status: "open" }, { status: "paid", paymentId: newId("fake_pi") });
  },
};
