import orderModel from "../models/orderModel.js";
import supportTicketModel from "../models/supportTicketModel.js";
import { handle, HttpError, requireId, requireText } from "../utils/http.js";

// Admins see every ticket, everyone else only their own.
const visibleTo = (user) => (user.role === "admin" ? {} : { userId: user.id });

const createTicket = handle(async (req, res) => {
  const { orderId } = req.body;
  if (orderId && !(await orderModel.exists({ _id: requireId(orderId, "orderId"), userId: req.user.id }))) {
    throw new HttpError(404, "Order not found");
  }
  const ticket = await supportTicketModel.create({
    userId: req.user.id,
    orderId: orderId || undefined,
    subject: requireText(req.body.subject, "Subject", 200),
    message: requireText(req.body.message, "Message", 1000),
  });
  res.status(201).json({ success: true, data: ticket });
});

const listTickets = handle(async (req, res) => {
  const filter = visibleTo(req.user);
  if (req.query.status) filter.status = String(req.query.status);
  if (req.user.role === "admin" && req.query.userId) filter.userId = requireId(req.query.userId, "userId");
  const tickets = await supportTicketModel.find(filter).sort({ createdAt: -1 });
  res.json({ success: true, data: tickets });
});

const replyTicket = handle(async (req, res) => {
  const reply = {
    by: req.user.role === "admin" ? "admin" : "user",
    message: requireText(req.body.message, "Message", 1000),
    at: new Date(),
  };
  const ticket = await supportTicketModel.findOneAndUpdate(
    { _id: requireId(req.body.id), ...visibleTo(req.user) },
    { $push: { replies: reply } }
  );
  if (!ticket) throw new HttpError(404, "Ticket not found");
  res.json({ success: true });
});

const updateTicketStatus = handle(async (req, res) => {
  const ticket = await supportTicketModel.findByIdAndUpdate(
    requireId(req.body.id),
    { status: requireText(req.body.status, "Status", 20) },
    { runValidators: true }
  );
  if (!ticket) throw new HttpError(404, "Ticket not found");
  res.json({ success: true });
});

export { createTicket, listTickets, replyTicket, updateTicketStatus };
