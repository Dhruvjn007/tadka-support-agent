import { fakeProvider } from "./fakeProvider.js";
import { stripeProvider } from "./stripeProvider.js";

// Every provider implements:
//   createCheckout({ order, successUrl, cancelUrl }) -> { url, sessionId }
//   getPayment(sessionId) -> { status: "paid" | "open" | "cancelled", paymentId, orderId, amountPaise, currency }
//   refund({ paymentId, amountPaise, idempotencyKey }) -> { refundId }; the same key never pays twice
//   cancelCheckout(sessionId): closes an unpaid checkout; does nothing if it is already paid
const providers = { fake: fakeProvider, stripe: stripeProvider };

export const getPaymentProvider = (name = process.env.PAYMENT_PROVIDER || "fake") => {
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown PAYMENT_PROVIDER "${name}". Use one of: ${Object.keys(providers).join(", ")}`);
  }
  return provider;
};
