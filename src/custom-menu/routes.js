import express from "express";
import auth from "../common/middleware/auth.middleware.js";
import {
  createMenu,
  updateMenu,
  deleteMenu,
  getAllMenus,
  getMenuById,
  resetPartnerMenus
} from "./controller.js";
import { validateMenu } from "./validator.js";

const router = express.Router();

router.delete("/reset-all-menus", auth, resetPartnerMenus);
router.get("/", auth, getAllMenus);
router.post("/",auth, validateMenu, createMenu);
router.get("/:id",auth, getMenuById);
router.put("/:id",auth, validateMenu, updateMenu);
router.delete("/:id",auth, deleteMenu);

export default router;
