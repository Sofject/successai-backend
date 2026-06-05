import mongoose from 'mongoose';
import blocklistImportType from '../enum/blocklist-import-type.enum.js';
import mongoosePaginate from 'mongoose-paginate';

const warmupBlocklistSchema = new mongoose.Schema(
  {
    email: {
      type: String,
    },
    domain: {
      type: String,
    },
    type: {
      type: String,
      enum: Object.values(blocklistImportType),
      required: true,
    },
    listType: {
      type: String,
    },
    link: {
      type: String,
      required: false,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    workspaceId: {
			type: mongoose.Schema.Types.ObjectId,
			ref: 'WorkSpace',
			required: true,
		}
  },
  {
    timestamps: true,
  }
);

warmupBlocklistSchema.plugin(mongoosePaginate);
warmupBlocklistSchema.index({ createdBy: 1 })
warmupBlocklistSchema.index({ workspaceId: 1 })
warmupBlocklistSchema.index({ email: 1 })
warmupBlocklistSchema.index({ domain: 1 })
warmupBlocklistSchema.index({ email: 1, domain: 1 });
warmupBlocklistSchema.index({ createdBy: 1, type: 1 });
const WarmupBlocklist = mongoose.model(
  'WarmupBlocklist',
  warmupBlocklistSchema,
  'warmup_blocklist'
);

export default WarmupBlocklist;
