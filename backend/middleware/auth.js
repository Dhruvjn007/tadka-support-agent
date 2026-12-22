import jwt from "jsonwebtoken";
import userModel from "../models/userModel.js";

const getToken = (req) => {
  const bearer = req.headers.authorization;
  if (typeof bearer === "string" && bearer.toLowerCase().startsWith("bearer ")) {
    return bearer.slice(7).trim();
  }
  return req.headers.token;
};

// The token only says who the caller is. Role, restaurants and active state come
// from the database, so a change there applies to tokens already issued.
const loadUser = async (token) => {
  const { id } = jwt.verify(token, process.env.JWT_SECRET);
  const user = await userModel.findById(id);
  if (!user || user.active === false) return null;
  return {
    id: user._id.toString(),
    role: user.role,
    restaurantIds: (user.restaurantIds || []).map(String),
  };
};

const isTokenError = (error) => error instanceof jwt.JsonWebTokenError;

const authMiddleware = async (req, res, next) => {
  const token = getToken(req);
  if (!token) {
    return res.status(401).json({ success: false, message: "Please log in" });
  }
  try {
    req.user = await loadUser(token);
  } catch (error) {
    if (isTokenError(error)) {
      return res.status(401).json({ success: false, message: "Please log in again" });
    }
    console.error(error);
    return res.status(500).json({ success: false, message: "Error" });
  }
  if (!req.user) {
    return res.status(403).json({ success: false, message: "Account is inactive" });
  }
  next();
};

// Attaches req.user when there is a valid token, otherwise continues as a visitor.
export const optionalAuth = async (req, _res, next) => {
  const token = getToken(req);
  if (token) {
    try {
      req.user = (await loadUser(token)) || undefined;
    } catch (error) {
      if (!isTokenError(error)) console.error(error);
    }
  }
  next();
};

export default authMiddleware;
