import express from "express";
import multer from "multer";
import authMiddleware from "../middleware/auth.js";
import { requireOwnerOrAdmin } from "../middleware/access.js";
import { MAX_PHOTO_BYTES, MAX_PHOTOS } from "../services/refundPhotos.js";
import {
  createRefund,
  decideRefund,
  listRefunds,
  myRefunds,
  pendingCount,
  refundPhoto,
  retryRefund,
} from "../controllers/refundController.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS, fields: 10, fieldSize: 20 * 1024 },
});

export const uploadPhotos = upload.array("photos", MAX_PHOTOS);

const refundRouter = express.Router();
refundRouter.use(authMiddleware);

refundRouter.post("/request", uploadPhotos, createRefund);
refundRouter.get("/mine", myRefunds);
refundRouter.get("/list", requireOwnerOrAdmin, listRefunds);
refundRouter.get("/pending-count", requireOwnerOrAdmin, pendingCount);
refundRouter.post("/:id/decide", requireOwnerOrAdmin, decideRefund);
refundRouter.post("/:id/retry", requireOwnerOrAdmin, retryRefund);
refundRouter.get("/:id/photos/:index", refundPhoto);

export default refundRouter;
