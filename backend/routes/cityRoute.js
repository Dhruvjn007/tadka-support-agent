import express from "express";
import authMiddleware from "../middleware/auth.js";
import { requireAdmin } from "../middleware/access.js";
import { addCity, listCities } from "../controllers/cityController.js";

const cityRouter = express.Router();

cityRouter.post("/add", authMiddleware, requireAdmin, addCity);
cityRouter.get("/list", listCities);

export default cityRouter;
