import express from "express";
import { addFood, listFood, removeFood } from "../controllers/foodController.js";
import multer from "multer";
import fs from "fs";
import path from "path";
import authMiddleware, { optionalAuth } from "../middleware/auth.js";
import { requireOwnerOrAdmin } from "../middleware/access.js";

const foodRouter = express.Router();

// Create the uploads folder if it is missing
const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Store uploads on disk (moved to Cloudinary if enabled)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}_${file.originalname}`),
});

const upload = multer({ storage });

// POST /api/food/add (file field: image)
foodRouter.post("/add", authMiddleware, requireOwnerOrAdmin, upload.single("image"), addFood);

// GET /api/food/list - optional auth, to filter for owners
foodRouter.get("/list", optionalAuth, listFood);

// POST /api/food/remove - remove a dish
foodRouter.post("/remove", authMiddleware, requireOwnerOrAdmin, removeFood);

export default foodRouter;
