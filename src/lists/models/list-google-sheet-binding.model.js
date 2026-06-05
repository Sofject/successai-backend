import mongoose from "mongoose";

const googleSheetBindingSchema = new mongoose.Schema(
  {
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "List",
      required: true
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WorkSpace",
      required: true
    },
    spreadsheetId: {
      type: String,
      required: true
    },
    sheetName: {
      type: String
    },
    range: {
      type: String
    },
    isCompanyList: {
      type: Boolean,
      default: false
    },
    autoSyncEnabled: {
      type: Boolean,
      default:false
    },
    driveChannelId: {
      type: String
    },
    driveResourceId: {
      type: String
    },
    driveExpiration: {
      type: Date
    },
    lastSyncedAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    versionKey: "__v"
  }
);

googleSheetBindingSchema.index({ list: 1 });
googleSheetBindingSchema.index({ workspaceId: 1 });
googleSheetBindingSchema.index({ spreadsheetId: 1 });

typeof mongoose.models.GoogleSheetBinding === "function" && delete mongoose.models.GoogleSheetBinding;

const GoogleSheetBinding = mongoose.model("GoogleSheetBinding", googleSheetBindingSchema);

export default GoogleSheetBinding;
