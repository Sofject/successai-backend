import mongoose from "mongoose";
import { Operations } from "../enum/acl-common.enum.js";

const aclPermissionSchema = new mongoose.Schema({
  collection: { type: String, required: true },
  operations: [
    { type: String, enum: [Operations.FETCH, Operations.AGGREGATE, Operations.INSERT, Operations.UPDATE, Operations.DELETE], required: true, default: [] }
  ],
  description: { type: String, default: "" },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "AclUsers", 
    required: false
  },
  createdAt: { type: Date, default: Date.now }
});

const AclPermissions = mongoose.model("AclPermissions", aclPermissionSchema, 'acl_permissions')

export default AclPermissions;