import promotionModel from "../models/promotionModel.js";
import { assertOwnsRestaurant, restaurantScope } from "../middleware/access.js";
import { priceOrder } from "../services/pricing.js";
import { handle, requireId, requireText } from "../utils/http.js";

// Preview for the checkout page. The order is priced again when it is placed.
const applyPromotion = handle(async (req, res) => {
  const { subTotal, deliveryFee, promoCode, promoDiscount, total } = await priceOrder({
    items: req.body.items,
    promoCode: requireText(req.body.code, "Promo code", 50),
  });
  res.json({ success: true, message: "Promotion applied", code: promoCode, discount: promoDiscount, subTotal, deliveryFee, total });
});

const createPromotion = handle(async (req, res) => {
  if (req.user.role !== "admin") assertOwnsRestaurant(req.user, req.body.restaurantId);
  const { code, type, value, maxDiscount, minOrder, restaurantId, cityId, startAt, endAt, active } = req.body;
  const promo = await promotionModel.create({
    code, type, value, maxDiscount, minOrder, restaurantId, cityId, startAt, endAt, active,
  });
  res.status(201).json({ success: true, data: promo });
});

const listPromotions = handle(async (req, res) => {
  const filter = {};
  const scope = restaurantScope(req.user, req.query.restaurantId);
  if (scope) filter.restaurantId = { $in: scope };
  if (req.query.cityId) filter.cityId = requireId(req.query.cityId, "cityId");
  const promos = await promotionModel.find(filter).sort({ createdAt: -1 });
  res.json({ success: true, data: promos });
});

export { applyPromotion, createPromotion, listPromotions };
