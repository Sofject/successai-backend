import mongoose from 'mongoose';

const PersonSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true, 
    index: true, 
  },
  _id: {
    type: String,
    required: true,
    unique: true, 
    index: true, 
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true, 
  },
}, { strict: false });

PersonSchema.index({ email: 1 });
PersonSchema.index({ _id: 1 });
PersonSchema.index({ createdAt: 1 });

const Person = mongoose.model('Person', PersonSchema);

export default Person;
