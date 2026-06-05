import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";

const listSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WorkSpace',
      required: true,
    },
    masterLists:{
      type: Boolean,
      default: false
    },
    isCompanyList: {
      type: Boolean,
      default: false
    },
    leadCount: {
      type: Number,
      default: 0,
      validate: {
        validator: function(v) {
          return v >= 0;
        },
        message: 'Lead count must be a non-negative number'
      }
    },
    companyCount: {
      type: Number,
      default: 0,
      validate: {
        validator: function(v) {
          return v >= 0;
        },
        message: 'Company count must be a non-negative number'
      }
    }
  },
  {
    timestamps: true, 
    versionKey: '__v'
  }
);

// pagination plugin
listSchema.plugin(mongoosePaginate);

listSchema.index({ createdBy: 1 });
listSchema.index({ workspaceId: 1 });
listSchema.index({ createdAt: -1 });
listSchema.index({ createdAt: 1 });
listSchema.index(
  { name: 1, workspaceId: 1, createdBy: 1 },
  { collation: { locale: 'en', strength: 2 } }
);

const List = mongoose.model("List", listSchema);

export default List;