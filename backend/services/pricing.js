import foodModel from "../models/foodModel.js";
import promotionModel from "../models/promotionModel.js";
import restaurantModel from "../models/restaurantModel.js";
import { HttpError, requireId } from "../utils/http.js";

export const DELIVERY_FEE = 40; // rupees, once per order
export const MAX_QUANTITY = 20;
const MAX_LINES = 50;

const toPaise = (rupees) => Math.round(rupees * 100);
const toRupees = (paise) => paise / 100;

// Splits an amount by weight. The parts always add up to exactly the total.
export const splitPaise = (total, weights) => {
  const sum = weights.reduce((a, b) => a + b, 0);
  let seen = 0;
  let given = 0;
  return weights.map((weight) => {
    seen += weight;
    const upTo = sum ? Math.round((total * seen) / sum) : 0;
    const part = upTo - given;
    given = upTo;
    return part;
  });
};

const loadItems = async (rawItems) => {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new HttpError(400, "Your cart is empty");
  if (rawItems.length > MAX_LINES) throw new HttpError(400, "Too many different dishes in one order");

  const quantities = new Map();
  for (const raw of rawItems) {
    const id = requireId(raw?.foodId, "dish").toString();
    if (!Number.isInteger(raw.quantity) || raw.quantity < 1) throw new HttpError(400, "Invalid quantity");
    quantities.set(id, (quantities.get(id) || 0) + raw.quantity);
  }
  if ([...quantities.values()].some((q) => q > MAX_QUANTITY)) {
    throw new HttpError(400, `At most ${MAX_QUANTITY} of one dish per order`);
  }

  const foods = await foodModel.find({ _id: { $in: [...quantities.keys()] }, active: true });
  if (foods.length !== quantities.size) throw new HttpError(400, "A dish in your cart is no longer available");

  const restaurantIds = [...new Set(foods.map((f) => String(f.restaurantId)))];
  const open = await restaurantModel.countDocuments({ _id: { $in: restaurantIds }, active: true });
  if (open !== restaurantIds.length) throw new HttpError(400, "A restaurant in your cart is not taking orders");

  return foods.map((food) => ({
    foodId: food._id,
    name: food.name,
    price: food.price,
    quantity: quantities.get(String(food._id)),
    restaurantId: food.restaurantId,
    cityId: food.cityId,
  }));
};

const linePaise = (item) => toPaise(item.price) * item.quantity;
const sumPaise = (items) => items.reduce((sum, item) => sum + linePaise(item), 0);

const loadPromo = async (rawCode, items) => {
  const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
  if (!code) return null;

  const promo = await promotionModel.findOne({ code, active: true });
  const now = new Date();
  if (!promo) throw new HttpError(400, "Invalid promo code");
  if ((promo.startAt && now < promo.startAt) || (promo.endAt && now > promo.endAt)) {
    throw new HttpError(400, "This promo code has expired or has not started");
  }

  // A code for one restaurant or city discounts only the dishes from there.
  const eligible = items.filter(
    (item) =>
      (!promo.restaurantId || String(promo.restaurantId) === String(item.restaurantId)) &&
      (!promo.cityId || String(promo.cityId) === String(item.cityId))
  );
  if (!eligible.length) throw new HttpError(400, "This promo code is not valid for these dishes");

  const base = sumPaise(eligible);
  if (base < toPaise(promo.minOrder || 0)) throw new HttpError(400, `Minimum order is ₹${promo.minOrder}`);

  let discount = promo.type === "percent" ? Math.round((base * promo.value) / 100) : toPaise(promo.value);
  if (promo.maxDiscount) discount = Math.min(discount, toPaise(promo.maxDiscount));
  return { code, eligible, discount: Math.max(0, Math.min(discount, base)) };
};

// The only place an order is priced. It uses dish IDs and quantities from the
// caller; every price, fee and discount comes from the database or this file.
export const priceOrder = async ({ items: rawItems, promoCode }) => {
  const items = await loadItems(rawItems);
  const promo = await loadPromo(promoCode, items);

  const restaurantIds = [...new Set(items.map((item) => String(item.restaurantId)))];
  const forRestaurant = (list, id) => list.filter((item) => String(item.restaurantId) === id);

  const subTotal = sumPaise(items);
  const deliveryFee = toPaise(DELIVERY_FEE);
  const discount = promo?.discount || 0;
  const fees = splitPaise(deliveryFee, restaurantIds.map(() => 1));
  const discounts = splitPaise(discount, restaurantIds.map((id) => sumPaise(forRestaurant(promo?.eligible || [], id))));

  const toOrderItem = ({ cityId: _cityId, ...item }) => item;
  const subOrders = restaurantIds.map((restaurantId, i) => {
    const own = forRestaurant(items, restaurantId);
    const ownSubTotal = sumPaise(own);
    return {
      restaurantId,
      items: own.map(toOrderItem),
      subTotal: toRupees(ownSubTotal),
      deliveryFee: toRupees(fees[i]),
      promoDiscount: toRupees(discounts[i]),
      total: toRupees(ownSubTotal + fees[i] - discounts[i]),
    };
  });

  const total = toRupees(subTotal + deliveryFee - discount);
  return {
    items: items.map(toOrderItem),
    subOrders,
    subTotal: toRupees(subTotal),
    deliveryFee: toRupees(deliveryFee),
    promoCode: promo?.code,
    promoDiscount: toRupees(discount),
    total,
    amount: total,
  };
};
