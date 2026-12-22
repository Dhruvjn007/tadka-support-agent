import Stripe from "stripe";

let client;

// Created on first use so the app runs without a Stripe key.
export const getStripe = () => {
  if (!client) {
    if (!process.env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is not set");
    client = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return client;
};

export const setStripeForTests = (stub) => {
  client = stub;
};

export const stripeProvider = {
  name: "stripe",

  async createCheckout({ order, successUrl, cancelUrl }) {
    const orderId = order._id.toString();
    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      // One line for the order total, so delivery and discounts are always included.
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "inr",
            product_data: { name: `Tadka order #${orderId.slice(-6)}` },
            unit_amount: Math.round(order.total * 100),
          },
        },
      ],
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: orderId,
      metadata: { orderId },
    });
    return { url: session.url, sessionId: session.id };
  },

  async getPayment(sessionId) {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    const status =
      session.payment_status === "paid" ? "paid" : session.status === "expired" ? "cancelled" : "open";
    return {
      status,
      paymentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
      orderId: session.client_reference_id,
      amountPaise: session.amount_total,
      currency: session.currency,
    };
  },

  async refund({ paymentId, amountPaise, idempotencyKey }) {
    const failed = (refund) => ["failed", "canceled"].includes(refund.status);
    // Stripe forgets idempotency keys after a while, so a late retry first looks for the earlier refund.
    const { data } = await getStripe().refunds.list({ payment_intent: paymentId, limit: 100 });
    const existing = data.find((refund) => refund.metadata?.key === idempotencyKey && !failed(refund));
    if (existing) return { refundId: existing.id };

    const refund = await getStripe().refunds.create(
      { payment_intent: paymentId, amount: amountPaise, metadata: { key: idempotencyKey } },
      { idempotencyKey: `${idempotencyKey}_${data.filter((r) => r.metadata?.key === idempotencyKey).length}` }
    );
    if (failed(refund)) throw new Error(`Stripe refund ${refund.id} ${refund.status}`);
    return { refundId: refund.id };
  },

  async cancelCheckout(sessionId) {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.status === "open") await getStripe().checkout.sessions.expire(sessionId);
  },
};
