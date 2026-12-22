import { fakeProvider } from "./fakeProvider.js";
import { stripeProvider } from "./stripeProvider.js";

// Every provider implements:
//   createCheckout({ order, successUrl, cancelUrl }) -> { url }
// where url is the page the customer is sent to in order to pay.
const providers = { fake: fakeProvider, stripe: stripeProvider };

export const getPaymentProvider = (name = process.env.PAYMENT_PROVIDER || "fake") => {
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown PAYMENT_PROVIDER "${name}". Use one of: ${Object.keys(providers).join(", ")}`);
  }
  return provider;
};
