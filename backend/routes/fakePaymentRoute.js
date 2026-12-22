import express from "express";
import fakePaymentModel from "../models/fakePaymentModel.js";
import { fakeProvider } from "../payments/fakeProvider.js";
import { handle, HttpError } from "../utils/http.js";

// Backs the demo payment page. As with a real provider, the unguessable session ID is the key.
const fakePaymentRouter = express.Router();

const findSession = async (sessionId) => {
  const session = await fakePaymentModel.findOne({ sessionId: String(sessionId) });
  if (!session) throw new HttpError(404, "Payment not found");
  return session;
};

fakePaymentRouter.get("/:sessionId", handle(async (req, res) => {
  const { amountPaise, status } = await findSession(req.params.sessionId);
  res.json({ success: true, data: { amount: amountPaise / 100, status } });
}));

fakePaymentRouter.post("/:sessionId", handle(async (req, res) => {
  const { sessionId } = await findSession(req.params.sessionId);
  if (req.body.action === "pay") await fakeProvider.pay(sessionId);
  else if (req.body.action === "cancel") await fakeProvider.cancelCheckout(sessionId);
  else throw new HttpError(400, "Invalid action");

  const session = await findSession(sessionId);
  res.json({ success: true, redirectUrl: session.status === "paid" ? session.successUrl : session.cancelUrl });
}));

export default fakePaymentRouter;
