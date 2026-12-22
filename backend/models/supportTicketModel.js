import mongoose from "mongoose";

const supportTicketSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "user", required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "order" },
    chatId: { type: String }, // set when the assistant handed a chat over
    subject: { type: String, required: true },
    message: { type: String, required: true },
    // The last messages before the hand-over, so staff know what it is about.
    transcript: [{ _id: false, from: { type: String, required: true }, text: { type: String, required: true } }],
    status: {
      type: String,
      enum: ["open", "in_progress", "resolved", "closed"],
      default: "open",
    },
    replies: [
      {
        by: { type: String, enum: ["user", "admin"], required: true },
        message: { type: String, required: true },
        at: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

supportTicketSchema.index({ status: 1, updatedAt: -1 });
supportTicketSchema.index({ chatId: 1 }, { unique: true, partialFilterExpression: { chatId: { $exists: true } } });

const supportTicketModel =
  mongoose.models.supportTicket ||
  mongoose.model("supportTicket", supportTicketSchema);
export default supportTicketModel;
