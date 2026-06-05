import mongoose from "mongoose";

const submenuSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    path: { type: String, required: true },
    icon: { type: String, default: null },
    order: { type: Number, default: 0 },
    openIn: {
      type: String,
      enum: ["_self", "_blank"],
      default: null
    },
    isActive: { type: Boolean, default: true },
    isDefaultMenu: { type: Boolean, default: false }
  },
  { _id: true }  // Explicit _id for submenus
);

const menuSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["section", "menu", "sub-menu"],
      required: true
    },
    label: { type: String, required: true, trim: true },
    icon: { type: String, default: null },
    order: { type: Number, default: 0 },
    path: { type: String, default: null },
    openIn: {
      type: String,
      enum: ["_self", "_blank", null],
      default: null
    },
    
    // ✅ FIXED: Changed from String to ObjectId for proper indexing
    parentSection: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CustomMenu",
      default: null
    },
    
    // ✅ FIXED: Changed from String to ObjectId
    defaultParentSectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CustomMenu",
      default: null
    },
    
    subMenus: {
      type: [submenuSchema],
      default: []
    },
    isActive: { type: Boolean, default: true },
    isDefaultSection: { type: Boolean, default: false },
    isDefaultMenu: { type: Boolean, default: false },
    partnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true  // ✅ Simple index for existence checks
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    }
  },
  { timestamps: true }
);

// 1. PRIMARY COMPOUND - Covers getAllMenus, order operations, section queries
//    Supports: { partnerId }, { partnerId, parentSection }, { partnerId, parentSection, order }
menuSchema.index({ partnerId: 1, parentSection: 1, order: 1 });

// 2. TYPE + ORDER - For $facet operations separating sections/menus
//    Supports queries filtering by type within a partner
menuSchema.index({ partnerId: 1, type: 1, order: 1 });

// 3. LABEL UNIQUENESS - For duplicate validation
//    Partial index only for non-null labels (saves space)
menuSchema.index(
  { partnerId: 1, parentSection: 1, label: 1 },
  { 
    unique: true,
    partialFilterExpression: { label: { $exists: true } }
  }
);

// 4. DEFAULT MENU LOOKUP - For section deletion cascade
menuSchema.index(
  { partnerId: 1, parentSection: 1, isDefaultMenu: 1 },
  { 
    partialFilterExpression: { isDefaultMenu: true }  // Only index default menus
  }
);

const CustomMenu = mongoose.model("CustomMenu", menuSchema, "custom_menu");

export default CustomMenu;
