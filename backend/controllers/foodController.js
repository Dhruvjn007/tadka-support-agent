import foodModel from "../models/foodModel.js";
import restaurantModel from "../models/restaurantModel.js";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { setupCloudinary } from "../config/cloudinary.js";
import { assertOwnsRestaurant, restaurantScope } from "../middleware/access.js";
import { cleanPhoto } from "../services/images.js";
import { handle, HttpError, requireId } from "../utils/http.js";

const { cloudinary, enabled: cloudEnabled } = setupCloudinary();

// Helper: get the public_id from a Cloudinary URL
function getCloudinaryPublicIdFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const parts = u.pathname.split("/").filter(Boolean); // ["<cloud_name>","image","upload","v123","folder","name.ext"]
    const uploadIdx = parts.findIndex((p) => p === "upload");
    if (uploadIdx === -1) return null;
    // Skip 'image', 'upload' and an optional 'v123'
    let afterUpload = parts.slice(uploadIdx + 1);
    if (afterUpload[0] && /^v\d+$/i.test(afterUpload[0])) {
      afterUpload = afterUpload.slice(1);
    }
    const publicIdWithExt = afterUpload.join("/");
    // Drop the extension (.jpg/.png/...)
    return publicIdWithExt.replace(/\.[^.]+$/, "");
  } catch {
    return null;
  }
}

const parseTags = (tags) => {
  if (Array.isArray(tags)) return tags;
  if (typeof tags === "string" && tags.length) {
    return tags.split(",").map((t) => t.trim()).filter(Boolean);
  }
  return [];
};

// add food item
const addFood = handle(async (req, res) => {
  let savedPath;
  try {
    requireId(req.body.restaurantId, "restaurantId");
    assertOwnsRestaurant(req.user, req.body.restaurantId);
    if (!req.file) throw new HttpError(400, "A JPG, PNG or WebP image is required");
    const {
      name,
      description,
      category,
      restaurantId,
      tags,
    } = req.body;
    const price = Number(req.body.price);

    const trimmedName = name?.trim();
    const trimmedDesc = description?.trim();

    if (
      !trimmedName ||
      !trimmedDesc ||
      !category ||
      !(price > 0)
    ) {
      throw new HttpError(400, "Missing required fields");
    }

    // The restaurant must be active
    const restaurant = await restaurantModel.findById(restaurantId);
    if (!restaurant?.active) throw new HttpError(400, "Restaurant inactive or not found");

    let imageField = null;
    const image = await cleanPhoto(req.file.buffer, "webp"); // WebP keeps see-through backgrounds
    const filename = `${crypto.randomUUID()}.webp`;
    savedPath = path.join(process.cwd(), "uploads", filename);
    await fs.promises.mkdir(path.dirname(savedPath), { recursive: true });
    await fs.promises.writeFile(savedPath, image);

    if (cloudEnabled && cloudinary) {
      try {
        const uploaded = await cloudinary.uploader.upload(savedPath, {
          folder: "tadka/foods",
          resource_type: "image",
          overwrite: true,
        });
        imageField = uploaded.secure_url;
      } finally {
        try {
          fs.unlinkSync(savedPath);
        } catch {}
      }
    }

    if (!imageField) {
      imageField = filename;
    }

    const food = new foodModel({
      name: trimmedName,
      description: trimmedDesc,
      price,
      category,
      image: imageField,
      restaurantId,
      cityId: restaurant.cityId,
      tags: parseTags(tags),
    });

    await food.save();
    return res.status(201).json({ success: true, message: "Food Added", data: food });
  } catch (error) {
    // A rejected dish must not leave its photo behind.
    if (savedPath) fs.unlink(savedPath, () => {});
    throw error;
  }
});

// all food list (optional filter by city/restaurant/category)
const listFood = handle(async (req, res) => {
  const filter = {};
  if (req.query.cityId) filter.cityId = requireId(req.query.cityId, "cityId");
  if (req.query.category) filter.category = String(req.query.category);

  const scope = restaurantScope(req.user, req.query.restaurantId);
  if (scope) filter.restaurantId = { $in: scope };
  if (req.user?.role !== "admin") {
    const active = await restaurantModel.find({ active: true, ...(scope && { _id: { $in: scope } }) }, { _id: 1 });
    filter.restaurantId = { $in: active.map((r) => r._id) };
  }
  res.json({ success: true, data: await foodModel.find(filter) });
});

// remove food item
const removeFood = handle(async (req, res) => {
    const food = await foodModel.findById(requireId(req.body.id));
    if (!food) throw new HttpError(404, "Dish not found");
    assertOwnsRestaurant(req.user, food.restaurantId);

    const isUrl = typeof food.image === "string" && /^https?:\/\//i.test(food.image);

    if (isUrl) {
      // Hosted on Cloudinary: delete it there
      if (cloudEnabled && cloudinary) {
        const publicId = getCloudinaryPublicIdFromUrl(food.image);
        if (publicId) {
          try {
            await cloudinary.uploader.destroy(publicId);
          } catch {}
        }
      }
    } else if (food.image) {
      // Stored locally: delete the file
      const localPath = path.join(process.cwd(), "uploads", path.basename(food.image));
      fs.unlink(localPath, () => {});
    }

    await foodModel.findByIdAndDelete(req.body.id);
    return res.json({ success: true, message: "Food Removed" });
});

export { addFood, listFood, removeFood };
