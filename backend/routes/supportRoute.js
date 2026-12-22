import express from "express";
import authMiddleware from "../middleware/auth.js";
import { requireAdmin } from "../middleware/access.js";
import {
  createTicket,
  listTickets,
  openCount,
  replyTicket,
  updateTicketStatus,
} from "../controllers/supportController.js";

const supportRouter = express.Router();

supportRouter.use(authMiddleware);

supportRouter.post("/create", createTicket);
supportRouter.get("/list", listTickets);
supportRouter.get("/open-count", requireAdmin, openCount);
supportRouter.post("/reply", replyTicket);
supportRouter.post("/status", requireAdmin, updateTicketStatus);

export default supportRouter;
