import mongoose from "mongoose";

// An error whose message is safe to show to the caller.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Wraps a controller: known errors keep their status, anything else is logged as a 500.
export const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error.name === "ValidationError" || error.name === "CastError") {
      return res.status(400).json({ success: false, message: "Invalid data" });
    }
    if (error.name === "VersionError") {
      return res.status(409).json({ success: false, message: "This was just changed by someone else. Please try again." });
    }
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Already exists" });
    }
    console.error(error);
    return res.status(500).json({ success: false, message: "Error" });
  }
};

export const requireId = (value, name = "id") => {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) {
    throw new HttpError(400, `Invalid ${name}`);
  }
  return new mongoose.Types.ObjectId(value);
};

export const requireText = (value, name, max) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new HttpError(400, `${name} is required`);
  if (text.length > max) throw new HttpError(400, `${name} must be at most ${max} characters`);
  return text;
};

const hasOperator = (value) =>
  value !== null &&
  typeof value === "object" &&
  Object.entries(value).some(([key, inner]) => key.startsWith("$") || hasOperator(inner));

// Blocks MongoDB operators such as {"$gt": ""} in place of a normal value.
export const rejectOperators = (req, res, next) => {
  if (hasOperator(req.body) || hasOperator(req.query)) {
    return res.status(400).json({ success: false, message: "Invalid data" });
  }
  next();
};
