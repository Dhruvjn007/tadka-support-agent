import express from "express";
import authMiddleware, { optionalAuth } from "../middleware/auth.js";
import { requireAdmin } from "../middleware/access.js";
import {
  addReview,
  listReviews,
  approveReview,
} from "../controllers/reviewController.js";

const reviewRouter = express.Router();

reviewRouter.post("/add", authMiddleware, addReview);
reviewRouter.get("/list", optionalAuth, listReviews);
reviewRouter.post("/approve", authMiddleware, requireAdmin, approveReview);

export default reviewRouter;
