import mongoose from "mongoose";

const aclUserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  apiKey: { type: String, required: true, unique: true },
  permissions: [
    { type: mongoose.Schema.Types.ObjectId, ref: "AclPermissions" }
  ],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "AclUsers",
    required: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "AclUsers",
    default: null,
    required: false
  },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: null }
});

const AclUsers = mongoose.model("AclUsers", aclUserSchema, 'acl_users')

export default AclUsers;