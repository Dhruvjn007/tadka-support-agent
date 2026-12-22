import express from "express"
import { loginUser,registerUser, listUsers, updateUser, removeUser, adminCreateUser } from "../controllers/userController.js"
import authMiddleware from "../middleware/auth.js"
import { requireAdmin } from "../middleware/access.js"

const userRouter = express.Router()

userRouter.post("/register",registerUser)
userRouter.post("/login",loginUser)

// Admin-only endpoints
userRouter.get("/list", authMiddleware, requireAdmin, listUsers)
userRouter.post("/update", authMiddleware, requireAdmin, updateUser)
userRouter.post("/remove", authMiddleware, requireAdmin, removeUser)
userRouter.post("/admin-create", authMiddleware, requireAdmin, adminCreateUser)

export default userRouter;
