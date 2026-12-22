import mongoose from "mongoose";

// Something the assistant proposed. It happens only if the customer confirms it, once, before it expires.
const agentActionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "user", required: true },
    type: { type: String, enum: ["cancel_order", "request_refund"], required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "order", required: true },
    chatId: { type: String }, // the chat it was proposed in
    params: { type: Object, default: {} },
    amount: { type: Number, required: true },
    summary: { type: String, required: true },
    needsPhoto: { type: Boolean, default: false },
    status: { type: String, enum: ["pending", "running", "done", "dismissed"], default: "pending" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

export default mongoose.models.agentAction || mongoose.model("agentAction", agentActionSchema);
