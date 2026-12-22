import { HttpError, requireId } from "../utils/http.js";

const requireRole = (...roles) => (req, res, next) => {
  if (roles.includes(req.user?.role)) return next();
  return res.status(403).json({ success: false, message: "Not allowed" });
};

export const requireAdmin = requireRole("admin");

// Checks the role only. Controllers check which restaurant is being touched.
export const requireOwnerOrAdmin = requireRole("admin", "restaurantOwner");

export const assertOwnsRestaurant = (user, restaurantId) => {
  if (user.role === "admin") return;
  if (user.role === "restaurantOwner" && restaurantId && user.restaurantIds.includes(String(restaurantId))) return;
  throw new HttpError(403, "Not allowed for this restaurant");
};

// Restaurants a request may see: null means all of them.
export const restaurantScope = (user, requestedId) => {
  if (requestedId) requireId(requestedId, "restaurantId");
  if (user?.role !== "restaurantOwner") return requestedId ? [requestedId] : null;
  if (!requestedId) return user.restaurantIds;
  assertOwnsRestaurant(user, requestedId);
  return [requestedId];
};
