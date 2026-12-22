import express from "express";
import { addFood, listFood, removeFood } from "../controllers/foodController.js";
import multer from "multer";
import authMiddleware, { optionalAuth } from "../middleware/auth.js";
import { requireOwnerOrAdmin } from "../middleware/access.js";

const foodRouter = express.Router();

// Checked and saved by addFood
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

// POST /api/food/add (file field: image)
foodRouter.post("/add", authMiddleware, requireOwnerOrAdmin, upload.single("image"), addFood);

// GET /api/food/list - optional auth, to filter for owners
foodRouter.get("/list", optionalAuth, listFood);

// POST /api/food/remove - remove a dish
foodRouter.post("/remove", authMiddleware, requireOwnerOrAdmin, removeFood);

export default foodRouter;
