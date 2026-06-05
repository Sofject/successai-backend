import mongoose from 'mongoose';

const template = new mongoose.Schema({
  _id: false,

  id: {
    type : Number,
  },

  title: {
    type : String,
  },

  category: {
    type : Array , "default" : []
  }
},
{
  timestamps: true,
})
template.index({ title: 1 });
template.index({ category: 1 });

const Template = mongoose.model('Templates', template);

export default Template;