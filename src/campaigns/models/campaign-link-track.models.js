import mongoose from "mongoose";

const linkTrackSchema = new mongoose.Schema({

    redirectLink : {
        type: String,
        required: true
    },

    isRedirect : {
        type : Boolean,
        default : false
    },

}, {
    timestamps: true
});

linkTrackSchema.index({ redirectLink: 1 });
linkTrackSchema.index({ isRedirect: 1 });
linkTrackSchema.index({ isRedirect: 1, createdAt: -1 });

const LinkTrack = mongoose.model(
    'LinkTrack',
    linkTrackSchema,
    'link_track'
  );
  
  export default LinkTrack;