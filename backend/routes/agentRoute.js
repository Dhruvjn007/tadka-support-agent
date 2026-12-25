import express from "express";
import authMiddleware from "../middleware/auth.js";
import { agentAction, agentAuth } from "../middleware/agentAuth.js";
import { addToCart, removeFromCart } from "../controllers/cartController.js";
import {
  cart, confirm, createSession, dismiss, escalate, listRestaurants, me, orderById, orders, promotions, propose, searchMenu,
  updates,
} from "../controllers/agentController.js";
import { uploadPhotos } from "./refundRoute.js";

const agentRouter = express.Router();

// Customer's own login
agentRouter.post("/session", authMiddleware, createSession);
agentRouter.post("/actions/:id/confirm", authMiddleware, uploadPhotos, confirm);
agentRouter.post("/actions/:id/dismiss", authMiddleware, dismiss);

// Agent token. These are the only routes it opens.
agentRouter.use(agentAuth);
agentRouter.get("/me", me);
agentRouter.get("/menu", agentAction("search_menu", "menu:read"), searchMenu);
agentRouter.get("/restaurants", agentAction("list_restaurants", "menu:read"), listRestaurants);
agentRouter.get("/cart", agentAction("get_cart", "cart:read"), cart);
agentRouter.get("/promotions", agentAction("list_promotions", "cart:read"), promotions);
agentRouter.post("/cart/add", agentAction("add_to_cart", "cart:write"), addToCart);
agentRouter.post("/cart/remove", agentAction("remove_from_cart", "cart:write"), removeFromCart);
agentRouter.get("/orders", agentAction("list_orders", "orders:read"), orders);
agentRouter.get("/orders/:orderId", agentAction("track_order", "orders:read"), orderById);
agentRouter.get("/updates", agentAction("chat_updates", "orders:read", { quiet: true }), updates);
agentRouter.post("/propose/cancel", agentAction("propose_cancel", "order:cancel"), propose("cancel_order"));
agentRouter.post("/propose/refund", agentAction("propose_refund", "refund:request"), propose("request_refund"));
agentRouter.post("/escalate", agentAction("escalate", "support:create"), escalate);

export default agentRouter;
