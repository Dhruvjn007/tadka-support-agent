import express from "express";
import {
  addRestaurant,
  listRestaurants,
  deleteRestaurant,
  toggleRestaurant,
} from "../controllers/restaurantController.js";
import authMiddleware, { optionalAuth } from "../middleware/auth.js";
import { requireAdmin, requireOwnerOrAdmin } from "../middleware/access.js";

const restaurantRouter = express.Router();

restaurantRouter.post("/add", authMiddleware, requireAdmin, addRestaurant);
restaurantRouter.get("/list", optionalAuth, listRestaurants);
restaurantRouter.post("/toggle", authMiddleware, requireOwnerOrAdmin, toggleRestaurant);
restaurantRouter.delete("/:id", authMiddleware, requireAdmin, deleteRestaurant);

export default restaurantRouter;
