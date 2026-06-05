import mongoose from 'mongoose';

const apolloKeysSchema = new mongoose.Schema({
  apolloKeys: [{
    apolloKey: {
      type: String,
      required: true,
      unique: true,
    },
    active: {
      type: Boolean,
      default: true,
    },
    createdAt: {
      type: Date,
      required: true,
    },
    errRespStatus: {
      type: String,
      default: ""
    },
    updatedAt:{
      type: Date,
      required: false,
    }
  }],
  data: {
    type: Array,
    required: true,
  },
  filterData: {
    type: Array,
    required: true,
  },
});

const ApolloKeys = mongoose.model("ApolloKeys", apolloKeysSchema);

export default ApolloKeys;