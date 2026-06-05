import mongoose from 'mongoose';

const tagSchema = new mongoose.Schema({
 tags: {
        label: {
        type: String,
        default: null,
        },
        description: {
        type: String,
        default: null,
        },
    },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  workspaceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WorkSpace',
    required: true
  },
}, 
{ timestamps: true }
);

tagSchema.index({createdBy: 1});
tagSchema.index({workspaceId: 1});


const Tag = mongoose.model('Tag', tagSchema);

export default Tag;
