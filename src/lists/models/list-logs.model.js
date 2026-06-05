import { Schema, model } from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";

const logSchema = new Schema({
  listId: {
    type: Schema.Types.ObjectId,
    required: true
  },
  workspaceId: {
    type: Schema.Types.ObjectId,
    required: true
  },
  listName:{
    type: String,
  },
  leadsLength:{
    type: Number,
    default: 0,
  },
  logMessage: {
    type: String,
    required: true
  },
  useBounce: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true
});


logSchema.index({ listId: 1 });
logSchema.index({ workspaceId: 1 });
logSchema.index({ logMessage: 1 });
logSchema.index({ useBounce: 1 });

logSchema.plugin(mongoosePaginate);

const ListLog = model('ListLog', logSchema, 'list_logs');
export default ListLog;