import mongoose from 'mongoose';
import SearchType from '../enum/search-type.enum.js';
import CategoryType from '../enum/category-type.enum.js';

const leadsSearchSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    query: {
      type: Object,
      required: true,
    },
    type: {
      type: String,
      enum: Object.values(SearchType),
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    category: { 
      type: String, 
      enum: Object.values(CategoryType), 
    }
  },
  {
    timestamps: true,
  }
);

leadsSearchSchema.index({workspaceId: 1, user: 1, type: 1, createdAt: -1, name: 1})

const LeadsSearch = mongoose.model(
  'LeadsSearch',
  leadsSearchSchema,
  'leads_searches'
);

export default LeadsSearch;
