import app from "./app.js";
import { connectDB } from "./config/db.js";
import { checkSoon } from "./services/refundCheck.js";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is empty. Set it in backend/.env");
  process.exit(1);
}

const port = process.env.PORT || 5000;
await connectDB();

const server = app.listen(port, () => console.log(`Server started on http://localhost:${port}`));

// Photo checks that failed or were interrupted.
checkSoon();
setInterval(checkSoon, 60 * 1000);

server.on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is already in use.` : error);
  process.exit(1);
});
