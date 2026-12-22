import reviewModel from "../models/reviewModel.js";
import orderModel from "../models/orderModel.js";
import { STATUS } from "../services/orderStatus.js";
import { handle, HttpError, requireId } from "../utils/http.js";

const readRating = (value) => {
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > 5) throw new HttpError(400, "Ratings must be from 1 to 5");
  return value;
};

const addReview = handle(async (req, res) => {
  const restaurantId = requireId(req.body.restaurantId, "restaurantId");
  const order = await orderModel.findOne({
    _id: requireId(req.body.orderId, "orderId"),
    userId: req.user.id,
    subOrders: { $elemMatch: { restaurantId, status: STATUS.DELIVERED } },
  });
  if (!order) throw new HttpError(403, "You can review only your own delivered orders");

  const ratingFood = readRating(req.body.ratingFood ?? req.body.rating);
  const ratingDriver = readRating(req.body.ratingDriver);
  const given = [ratingFood, ratingDriver].filter(Boolean);
  if (!given.length) throw new HttpError(400, "A rating is required");
  const ratingAvg = Math.round((given.reduce((a, b) => a + b, 0) / given.length) * 10) / 10;

  // Reviewing again replaces the earlier review and sends it back for approval.
  const review = await reviewModel.findOneAndUpdate(
    { orderId: order._id, restaurantId },
    {
      userId: req.user.id,
      rating: ratingAvg,
      ratingFood,
      ratingDriver,
      ratingAvg,
      comment: String(req.body.comment || "").trim().slice(0, 1000),
      status: "pending",
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  res.status(201).json({ success: true, data: review });
});

// Visitors see approved reviews without user or order IDs. Customers also see their own.
const listReviews = handle(async (req, res) => {
  const isAdmin = req.user?.role === "admin";
  const filter = {};
  if (req.query.restaurantId) filter.restaurantId = requireId(req.query.restaurantId, "restaurantId");
  if (req.query.orderId) filter.orderId = requireId(req.query.orderId, "orderId");
  if (req.query.status) filter.status = String(req.query.status);
  if (!isAdmin) filter.$or = [{ status: "approved" }, ...(req.user ? [{ userId: req.user.id }] : [])];

  const reviews = await reviewModel.find(filter).sort({ createdAt: -1 }).lean();
  const data = reviews.map((review) => {
    if (isAdmin || String(review.userId) === req.user?.id) return review;
    const { userId: _userId, orderId: _orderId, ...visible } = review;
    return visible;
  });
  res.json({ success: true, data });
});

const approveReview = handle(async (req, res) => {
  const review = await reviewModel.findByIdAndUpdate(
    requireId(req.body.id),
    { status: req.body.status || "approved" },
    { runValidators: true }
  );
  if (!review) throw new HttpError(404, "Review not found");
  res.json({ success: true });
});

export { addReview, listReviews, approveReview };
