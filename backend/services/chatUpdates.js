import refundModel from "../models/refundModel.js";
import supportTicketModel from "../models/supportTicketModel.js";

const shortRef = (id) => `#${String(id).slice(-6)}`;

const refundText = (refund) => {
  const dishes = refund.items.map((item) => `${item.name} x ${item.quantity}`).join(", ");
  const about = `for ${dishes} (order ${shortRef(refund.orderId)})`;
  const note = refund.decisionNote ? ` The restaurant's note: "${refund.decisionNote}"` : "";
  if (refund.status === "rejected") {
    return `The restaurant did not approve your refund request ${about}.${note} If you disagree, write "talk to a person".`;
  }
  const amount =
    refund.refundedAmount < refund.requestedAmount
      ? `₹${refund.refundedAmount} of the ₹${refund.requestedAmount} requested`
      : `your refund of ₹${refund.refundedAmount}`;
  const where = refund.method === "card" ? "It goes back to your card." : "It was added to your store credit.";
  return `The restaurant approved ${amount} ${about}. ${where}${note}`;
};

// What people decided or wrote since the chat began. Worked out from the records themselves,
// so nothing is lost if the assistant is down when the decision is made.
export const chatUpdates = async (userId, chatId) => {
  const [refunds, tickets] = await Promise.all([
    refundModel.find({ userId, chatId, status: { $ne: "pending" } }).lean(),
    supportTicketModel.find({ userId, chatId }).lean(),
  ]);
  return [
    ...refunds.map((refund) => ({ id: `refund-${refund._id}`, from: "restaurant", at: refund.decidedAt, text: refundText(refund) })),
    ...tickets.flatMap((ticket) =>
      ticket.replies
        .filter((reply) => reply.by === "admin")
        .map((reply) => ({ id: `reply-${reply._id}`, from: "support", at: reply.at, text: reply.message }))
    ),
  ].sort((a, b) => a.at - b.at);
};
