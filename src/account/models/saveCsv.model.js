import mongoose from 'mongoose';

const saveCsv = new mongoose.Schema(
  {
    name : {
      type : String,
      required: true,
    },
    data: {
      type: Array,
      required: true,
    },
    createdBY: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

saveCsv.index({user: 1})
saveCsv.index({createdBY: 1})

const SaveCsv = mongoose.model(
  'SaveCsv',
  saveCsv,
  'savecsv'
);

export default SaveCsv;
