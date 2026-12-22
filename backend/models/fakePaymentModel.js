import mongoose from "mongoose";

// The fake provider's own records. The rest of the app never reads these directly.
const fakePaymentSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    orderId: { type: String, required: true },
    amountPaise: { type: Number, required: true },
    status: { type: String, enum: ["open", "paid", "cancelled"], default: "open" },
    paymentId: { type: String },
    refunds: [{ _id: false, key: String, refundId: String, amountPaise: Number }],
    successUrl: { type: String, required: true },
    cancelUrl: { type: String, required: true },
  },
  { timestamps: true }
);

export default mongoose.models.fakePayment || mongoose.model("fakePayment", fakePaymentSchema);
