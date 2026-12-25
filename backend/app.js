import dotenv from 'dotenv';
dotenv.config();
// import cloudinary config (optional) so credential check happens early
import "./config/cloudinary.js";

import express from "express"
import mongoose from "mongoose"
import cors from "cors"
import foodRouter from "./routes/foodRoute.js"
import userRouter from "./routes/userRoute.js"
import cartRouter from "./routes/cartRoute.js"
import orderRouter from "./routes/orderRoute.js"
import cityRouter from "./routes/cityRoute.js"
import restaurantRouter from "./routes/restaurantRoute.js"
import promotionRouter from "./routes/promotionRoute.js"
import reviewRouter from "./routes/reviewRoute.js"
import supportRouter from "./routes/supportRoute.js"
import agentRouter from "./routes/agentRoute.js"
import refundRouter from "./routes/refundRoute.js"
import fakePaymentRouter from "./routes/fakePaymentRoute.js"
import { rejectOperators } from "./utils/http.js"
import stripeWebhookRouter from "./routes/stripeRoute.js"


// app config
const app = express()

// Stripe webhook: must be raw before json parser
app.use("/api/stripe", express.raw({ type: "application/json" }), stripeWebhookRouter)

// CORS: use CLIENT_URL env (comma-separated) or fallback to common dev origins
const rawOrigins = process.env.CLIENT_URL || "http://localhost:5173,http://localhost:5174";
const allowedOrigins = rawOrigins.split(",").map(s => s.trim());

app.use(express.json({ limit: "100kb" }))
app.use(cors({
  origin: (origin, callback) => {
    // allow requests with no origin (mobile apps, curl, Postman)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true
}));
app.use(rejectOperators);

// api endpoints
app.use("/api/food", foodRouter)
app.use("/images", express.static("uploads", {
  setHeaders: (res, path, stat) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
  },
}));

app.use("/api/user", userRouter)
app.use("/api/cart", cartRouter)
app.use("/api/order", orderRouter)
app.use("/api/city", cityRouter)
app.use("/api/restaurant", restaurantRouter)
app.use("/api/promo", promotionRouter)
app.use("/api/review", reviewRouter)
app.use("/api/support", supportRouter)
app.use("/api/refund", refundRouter)
app.use("/api/agent", agentRouter)
if ((process.env.PAYMENT_PROVIDER || "fake") === "fake") app.use("/api/fake-payment", fakePaymentRouter)

// For Azure: up only when the database is connected.
app.get("/health", (req, res) => {
  const up = mongoose.connection.readyState === 1;
  res.status(up ? 200 : 503).json({ ok: up });
});

app.get("/", (req, res) => {
  res.send("API Working")
})

// Errors from middleware: bad JSON, an oversized upload, a blocked origin.
app.use((error, req, res, _next) => {
  // Read the rest of a refused upload. Otherwise the browser reports a lost connection instead of our message.
  req.unpipe();
  req.resume();
  const status = error.message === "Not allowed by CORS" ? 403 : error.name === "MulterError" ? 400 : error.status || 500;
  if (status >= 500) console.error(error);
  const message =
    status >= 500 ? "Error"
    : error.code === "LIMIT_FILE_SIZE" ? "Each photo must be 5 MB or smaller"
    : ["LIMIT_FILE_COUNT", "LIMIT_UNEXPECTED_FILE"].includes(error.code) ? "Too many photos"
    : "Invalid request";
  res.status(status).json({ success: false, message });
});

export default app
