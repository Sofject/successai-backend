import mongoose from 'mongoose';
import mongoosePaginate from "mongoose-paginate-v2";

const { Schema, model } = mongoose;

const activityLogSchema = new Schema({
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  timestamp: {
    type: Date,
    default: Date.now,
    required: true
  },
  logMessage: {
    type: String,
    required: true
  },
  accountId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
});
activityLogSchema.index({ createdBy: 1 });
activityLogSchema.index({ timestamp: -1 });
activityLogSchema.index({ accountId: 1 });
activityLogSchema.index({ createdBy: 1, timestamp: -1 });
activityLogSchema.index({ accountId: 1, timestamp: -1 });

activityLogSchema.plugin(mongoosePaginate);

const ActivityLog = model('ActivityLog', activityLogSchema);

export default ActivityLog;
