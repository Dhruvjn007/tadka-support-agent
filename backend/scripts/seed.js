// Fills the database with demo data. Safe to run again: records are matched and updated.
import mongoose from "mongoose";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import cityModel from "../models/cityModel.js";
import restaurantModel from "../models/restaurantModel.js";
import foodModel from "../models/foodModel.js";
import promotionModel from "../models/promotionModel.js";
import userModel from "../models/userModel.js";
import { connectDB } from "../config/db.js";

dotenv.config();

const cities = [
  { code: "JAI", name: "Jaipur" },
  { code: "BLR", name: "Bengaluru" },
];

const img = {
  1: "1727126978673food_1.png", 2: "1727127509822food_2.png", 4: "1727127590415food_4.png",
  5: "1727127618294food_5.png", 6: "1727127642374food_6.png", 7: "1727127661470food_7.png",
  8: "1727127695985food_8.png", 9: "1727127730519food_9.png", 11: "1727127773554food_11.png",
  12: "1727127794307food_12.png", 13: "1727127837323food_13.png", 14: "1727127988392food_14.png",
  15: "1727128017975food_15.png", 17: "1727128078923food_17.png", 18: "1727128102874food_18.png",
  19: "1727128122765food_19.png", 20: "1727128219303food_20.png", 21: "1727128312994food_21.png",
  22: "1727128347200food_22.png", 23: "1727128392133food_23.png", 24: "1727128445234food_24.png",
  26: "1727128540374food_26.png",
};

// Dishes: [name, description, price in rupees, category, image]
const restaurants = [
  {
    slug: "pink-city-rolls", name: "Pink City Rolls", city: "JAI", address: "12 MI Road, Jaipur",
    coords: { lat: 26.9157, lng: 75.8103 }, minOrder: 99,
    owner: { name: "Pink City Owner", email: "owner.pinkcity@example.com", password: "PinkCity@123" },
    dishes: [
      ["Paneer Tikka Kathi Roll", "Smoky paneer tikka, onions and mint chutney in a soft paratha", 149, "Rolls", 6],
      ["Chicken Seekh Roll", "Chicken seekh kebab wrapped in roomali roti", 179, "Rolls", 7],
      ["Baked Achari Roll", "Pickle-spiced filling in a sesame-topped baked roll", 139, "Rolls", 8],
      ["Tandoori Paneer Salad", "Char-grilled paneer with tomato, basil and chaat masala", 189, "Salad", 4],
      ["Malai Kulfi Sundae", "Creamy kulfi scoops rolled in colourful sprinkles", 99, "Desserts", 12],
      ["Strawberry Shrikhand Cup", "Sweet hung curd layered with fresh strawberries", 119, "Desserts", 11],
    ],
  },
  {
    slug: "hawa-mahal-cafe", name: "Hawa Mahal Cafe", city: "JAI", address: "4 Badi Choupad, Jaipur",
    coords: { lat: 26.9239, lng: 75.8267 }, minOrder: 149,
    owner: { name: "Hawa Mahal Owner", email: "owner.hawamahal@example.com", password: "HawaMahal@123" },
    dishes: [
      ["Bombay Masala Sandwich", "Grilled sandwich with spiced potato, served with fries", 129, "Sandwich", 13],
      ["Tandoori Veg Club", "Triple-layer club with tandoori mayo and fresh tomato", 159, "Sandwich", 14],
      ["Green Chutney Sandwich", "Cucumber, sprouts and coriander chutney on multigrain", 119, "Sandwich", 15],
      ["Masala Tomato Fusilli", "Fusilli in a spicy desi tomato masala", 199, "Pasta", 26],
      ["Baked Paneer Lasagna", "Layered pasta with paneer, spinach and makhani sauce", 249, "Pasta", 5],
      ["Rose Gulkand Cupcake", "Vanilla cupcake with gulkand cream and a cherry", 89, "Cake", 17],
    ],
  },
  {
    slug: "namma-green-bowl", name: "Namma Green Bowl", city: "BLR", address: "80 Feet Road, Indiranagar, Bengaluru",
    coords: { lat: 12.9784, lng: 77.6408 }, minOrder: 149,
    owner: { name: "Green Bowl Owner", email: "owner.greenbowl@example.com", password: "GreenBowl@123" },
    dishes: [
      ["Kabuli Chana Salad", "Chickpeas, pomegranate and greens with lemon dressing", 169, "Pure Veg", 22],
      ["Baingan Bharta Toast", "Smoked aubergine, tomato and coriander on flatbread", 159, "Pure Veg", 21],
      ["Hara Bhara Pea Salad", "Green peas and asparagus with a soft egg", 179, "Salad", 1],
      ["Crispy Sev Salad", "Crunchy greens topped with sev and roasted peanuts", 149, "Salad", 2],
      ["Chicken Tikka Caesar", "Chicken tikka, lettuce, tomato and parmesan", 219, "Salad", 23],
      ["Egg and Palak Bowl", "Boiled eggs, spinach and seasoned vegetables", 189, "Salad", 24],
    ],
  },
  {
    slug: "mysuru-sweet-house", name: "Mysuru Sweet House", city: "BLR", address: "22 Church Street, Bengaluru",
    coords: { lat: 12.9752, lng: 77.605 }, minOrder: 99,
    owner: { name: "Sweet House Owner", email: "owner.sweethouse@example.com", password: "SweetHouse@123" },
    dishes: [
      ["Alphonso Mango Cheesecake", "Chilled cheesecake with an Alphonso mango glaze", 229, "Cake", 20],
      ["Strawberry Rabri Cheesecake", "Rabri cheesecake topped with fresh strawberries", 219, "Cake", 18],
      ["Elaichi Cream Cake", "Cardamom sponge with whipped cream and berries", 499, "Cake", 19],
      ["Rose Ice Cream Tub", "Hand-churned rose and raspberry ice cream", 149, "Desserts", 9],
    ],
  },
];

const upsert = (model, match, data) =>
  model.findOneAndUpdate(match, data, { upsert: true, new: true, setDefaultsOnInsert: true });

// The online demo sets its own passwords, so the ones written here only work on a computer of your own.
const demoPassword = (role, fallback) => process.env[`SEED_${role}_PASSWORD`] || fallback;

const upsertUser = async ({ password, ...user }) =>
  upsert(userModel, { email: user.email }, { ...user, password: await bcrypt.hash(password, 10), active: true });

const run = async () => {
  await connectDB();

  const cityIds = {};
  for (const city of cities) {
    cityIds[city.code] = (await upsert(cityModel, { code: city.code }, { ...city, active: true }))._id;
  }

  for (const { city, owner, dishes, ...rest } of restaurants) {
    const cityId = cityIds[city];
    const restaurant = await upsert(restaurantModel, { slug: rest.slug }, { ...rest, cityId, active: true });
    await Promise.all(
      dishes.map(([name, description, price, category, image]) =>
        upsert(
          foodModel,
          { name, restaurantId: restaurant._id },
          { name, description, price, category, image: img[image], restaurantId: restaurant._id, cityId, active: true }
        )
      )
    );
    await upsertUser({ ...owner, password: demoPassword("OWNER", owner.password), role: "restaurantOwner", restaurantIds: [restaurant._id] });
  }

  await upsertUser({ name: "Tadka Admin", email: "admin@example.com", password: demoPassword("ADMIN", "Admin@123"), role: "admin" });
  await upsertUser({ name: "Asha Verma", email: "customer@example.com", password: demoPassword("CUSTOMER", "Customer@123"), role: "user" });

  await upsert(
    promotionModel,
    { code: "WELCOME10" },
    { code: "WELCOME10", type: "percent", value: 10, maxDiscount: 75, minOrder: 199, active: true }
  );

  const count = restaurants.reduce((n, r) => n + r.dishes.length, 0);
  console.log(`Seeded ${cities.length} cities, ${restaurants.length} restaurants, ${count} dishes.`);
  console.log("Demo logins are listed in scripts/seed.js");
};

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
