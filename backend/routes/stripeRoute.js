import express from "express";
import orderModel from "../models/orderModel.js";
import { getStripe } from "../payments/stripeProvider.js";
import { syncPayment } from "../services/payments.js";

const webhookRouter = express.Router();

// server-level express.raw() keeps req.body as the raw bytes Stripe signed.
webhookRouter.post("/webhook", async (req, res) => {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    return res.status(500).json({ success: false, message: "Missing STRIPE_WEBHOOK_SECRET" });
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error("Stripe webhook signature check failed:", error.message);
    return res.status(400).json({ success: false, message: "Invalid signature" });
  }

  try {
    if (event.type.startsWith("checkout.session.")) {
      const order = await orderModel.findOne({ paymentProvider: "stripe", paymentSessionId: event.data.object.id });
      if (order) await syncPayment(order);
    }
    return res.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook failed:", error);
    return res.status(500).json({ success: false, message: "Webhook processing error" });
  }
});

export default webhookRouter;
