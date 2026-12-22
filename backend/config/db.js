import mongoose from 'mongoose';

export const connectDB = async () => {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is empty. Paste your MongoDB connection string into backend/.env");
    process.exit(1);
  }
  try {
    await mongoose.connect(process.env.MONGO_URI);
    // The unique indexes stop duplicate refunds, so they must exist before the first request.
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    console.log(`Database Connected`);
  } catch (error) {
    console.error(`Database Connection Failed: ${error.message}`);
    process.exit(1);
  }
};
