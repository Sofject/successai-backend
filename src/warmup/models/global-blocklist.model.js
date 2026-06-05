import mongoose from 'mongoose';
import blocklistImportType from '../enum/blocklist-import-type.enum.js';
import mongoosePaginate from 'mongoose-paginate';

const globalBlocklistSchema = new mongoose.Schema(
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
		}
	},
	{
		timestamps: true,
	}
);

globalBlocklistSchema.plugin(mongoosePaginate);
globalBlocklistSchema.index({type: 1})
globalBlocklistSchema.index({ email: 1 });
globalBlocklistSchema.index({ domain: 1 });
globalBlocklistSchema.index({ listType: 1, email: 1 });
globalBlocklistSchema.index({ listType: 1, domain: 1 });
globalBlocklistSchema.index({ listType: 1, createdAt: -1 });
globalBlocklistSchema.index({ listType: 1, updatedAt: -1 });
globalBlocklistSchema.index({ type: 1, email: 1 });
const GlobalBlocklist = mongoose.model(
    'globalBlocklist',
    globalBlocklistSchema,
    'global_blocklist'
);

export default GlobalBlocklist;
