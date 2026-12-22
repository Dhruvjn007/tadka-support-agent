import supportTicketModel from "../models/supportTicketModel.js";
import { HttpError, requireText } from "../utils/http.js";

const MAX_LINES = 12;

const readTranscript = (lines) => {
  if (lines === undefined) return [];
  if (!Array.isArray(lines) || lines.length > MAX_LINES) throw new HttpError(400, "Invalid transcript");
  return lines.map((line) => {
    if (!["customer", "assistant", "support", "restaurant"].includes(line?.from)) throw new HttpError(400, "Invalid transcript");
    return { from: line.from, text: requireText(line.text, "Transcript", 600) };
  });
};

// Adds a customer's message. A ticket that was finished is opened again, so that somebody sees it.
export const addCustomerMessage = async (filter, message) => {
  const reply = { by: "user", message, at: new Date() };
  await supportTicketModel.updateOne({ ...filter, status: { $in: ["resolved", "closed"] } }, { status: "open" });
  return supportTicketModel.findOneAndUpdate(filter, { $push: { replies: reply } }, { returnDocument: "after" });
};

// One ticket per chat. Later messages from the same chat are added to it.
export const handOver = async ({ userId, chatId, orderId, summary, message: said, transcript }) => {
  const opening = requireText(summary, "Summary", 1000); // may be written by the assistant
  const message = said === undefined ? opening : requireText(said, "Message", 1000); // the customer's own words
  const lines = readTranscript(transcript);
  const mine = { userId, chatId };
  if (!(await supportTicketModel.exists(mine))) {
    try {
      return await supportTicketModel.create({
        ...mine, orderId: orderId || undefined, subject: "Chat handed over by the assistant", message: opening, transcript: lines,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (!(await supportTicketModel.exists(mine))) throw new HttpError(404, "Chat not found"); // someone else's chat
    }
  }
  const ticket = await supportTicketModel.findOne(mine);
  const last = ticket.replies.at(-1)?.message ?? ticket.message;
  if (last === message && ["open", "in_progress"].includes(ticket.status)) return ticket;
  return addCustomerMessage(mine, message);
};
