import foodModel from "../models/foodModel.js";
import userModel from "../models/userModel.js";
import { MAX_QUANTITY } from "../services/pricing.js";
import { handle, HttpError, requireId } from "../utils/http.js";

// Each change is one atomic update, so quick clicks cannot overwrite each other.
const addToCart = handle(async (req, res) => {
  const id = requireId(req.body.itemId, "itemId");
  if (!(await foodModel.exists({ _id: id, active: true }))) throw new HttpError(404, "Dish not found");

  const field = `cartData.${id}`;
  const result = await userModel.updateOne(
    { _id: req.user.id, $or: [{ [field]: { $exists: false } }, { [field]: { $lt: MAX_QUANTITY } }] },
    { $inc: { [field]: 1 } }
  );
  if (!result.matchedCount) throw new HttpError(400, `At most ${MAX_QUANTITY} of one dish per order`);
  res.json({ success: true, message: "Added to cart" });
});

const removeFromCart = handle(async (req, res) => {
  const field = `cartData.${requireId(req.body.itemId, "itemId")}`;
  await userModel.updateOne({ _id: req.user.id, [field]: { $gt: 0 } }, { $inc: { [field]: -1 } });
  res.json({ success: true, message: "Removed from cart" });
});

const getCart = handle(async (req, res) => {
  const user = await userModel.findById(req.user.id);
  res.json({ success: true, cartData: user.cartData || {} });
});

export { addToCart, removeFromCart, getCart };
