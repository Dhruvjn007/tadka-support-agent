import mongoose from "mongoose";

export const REASONS = ["missing_item", "wrong_item", "bad_quality", "damaged", "not_received"];

// One request covers one restaurant's part of an order, because that restaurant's owner decides it.
//   pending    -> waiting for the owner
//   processing -> approved, money not confirmed as sent yet
//   refunded / rejected -> finished
const refundSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "order", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "user", required: true },
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: "restaurant", required: true },
    items: [
      {
        _id: false,
        foodId: { type: mongoose.Schema.Types.ObjectId, required: true },
        name: { type: String, required: true },
        quantity: { type: Number, required: true },
      },
    ],
    reason: { type: String, enum: REASONS, required: true },
    description: { type: String, required: true },
    photos: { type: [String], default: [] }, // private file names, served only through the API
    requestedAmount: { type: Number, required: true },
    refundedAmount: { type: Number }, // what the owner approved
    method: { type: String, enum: ["card", "store_credit"], required: true },
    status: { type: String, enum: ["pending", "processing", "refunded", "rejected"], default: "pending" },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "user" },
    decidedAt: { type: Date },
    decisionNote: { type: String },
    providerRefundId: { type: String },
    idempotencyKey: { type: String, required: true },
  },
  { timestamps: true }
);

// The same request sent twice is one refund.
refundSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
// One waiting request per restaurant and order, even when two arrive at once.
refundSchema.index(
  { orderId: 1, restaurantId: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } }
);
refundSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

export default mongoose.models.refund || mongoose.model("refund", refundSchema);
