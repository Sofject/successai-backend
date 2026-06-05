
const mongoose = require('mongoose');
const EmailStatusEvaluator = require('../utils/EmailStatusEvaluator');
const Campaign_Model = require('../models/campaign');
const blacklistModel = require('../models/blacklist');

const leadResponsesSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    index: true
  },
  senderEmail: {
    type: String,
    required: true,
    index: true
  },
  messageId: {
    type: String,
    index: true
  },
  campaignId: {
    type: String
  },
  leadId: {
    type: String
  },
  subject: {
    type: String
  },
  body: {
    type: String
  },
  conversations:{
    type: Array
  },
  cc:{
    type: Array
  },
  bcc:{
    type: Array
  },
  messageDate: {
    type: String
  },
  replied:{
    type: Boolean,
    default: false
  },
  isDeleted: {
    type: Boolean,
    default: false
  },
  createdAt: {
    type: String,
    required: true
  },
  status: {
    type: String,
    // enum: EmailStatusEvaluator.getAllStatuses(),
  },
  previousStatus:{
    type: String,
    // enum: EmailStatusEvaluator.getAllStatuses(),
  },
  dealConfig: {
    columnId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'kanbancolumnboards',
      require: false
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    notes:{
      type: String
    }
  },
  isSeen:{
    type: Boolean,
    default: false
  }
});

leadResponsesSchema.post('save', async (doc) => {
  try {
    await doc.constructor.updateOne({ _id: doc._id }, { $set: {isSeen:false } });

         if(!!doc.status) {
          return;
        }

    const status = await EmailStatusEvaluator.evaluateEmailReply(doc.body ?? '');
    doc.status = status;

    await doc.constructor.updateOne({ _id: doc._id }, { $set: { status} });

      if(status==="Unsubscribed"){
        const campaign= await Campaign_Model.findById(doc.campaignId).select("clientEmail")
        if(!campaign){
        return;
        }
        const existingEntry = await blacklistModel.findOne({ email:doc.email });
        if (!existingEntry) {
          const newBlacklistEntry = new blacklistModel({ email:doc.email, admin: campaign?.clientEmail });     
          await newBlacklistEntry.save();
          console.log(`${doc.email} Lead added to blacklist`); 
        }
      }
  } catch(error) {
    console.log('Error in mongoose post-save trigger', error)
  }
})

leadResponsesSchema.pre('findOneAndUpdate', async function(next) {
  try {
    const update = this.getUpdate();
    const hasBodyChanged = update && update.$set && update.$set.body;
    // Ensure isSeen is set to false if body field is being updated
    if (hasBodyChanged) {
      this.setUpdate({ ...this.getUpdate(), isSeen: false });
    }

    // Check if the status is being updated to "Unsubscribed"
    if(update && update.status === "Unsubscribed"){
      // Retrieve the document being updated
      const doc = await this.model.findOne(this.getQuery());
      if(!doc) {
        // If document not found, proceed to the next middleware
        return next();
      }
      // Find the campaign by ID to get client email
      const campaign = await Campaign_Model.findById(doc.campaignId).select("clientEmail");
      if(!campaign){
        // If campaign not found, proceed to the next middleware
        return next();
      }
      // Check if the lead is already in the blacklist
      const existingEntry = await blacklistModel.findOne({ email: doc.email });
      if (!existingEntry) {
        // If lead not in blacklist, add it
        const newBlacklistEntry = new blacklistModel({ email: doc.email, admin: campaign.clientEmail });
        await newBlacklistEntry.save();
        console.log(`${doc.email} Lead added to blacklist`); 
      }
    }
    // Proceed to the next middleware
    next();
  } catch(error) {
    console.log('Error in mongoose pre-update trigger', error);
    // Pass the error to the next middleware
    next(error);
  }
});

leadResponsesSchema.pre('findByIdAndUpdate', async function(next) {
  try {
    const update = this.getUpdate();
    const hasBodyChanged = update && update.$set && update.$set.body;
    // Ensure isSeen is set to false if body field is being updated
    if (hasBodyChanged) {
      this.setUpdate({ ...this.getUpdate(), isSeen: false });
    }
    next();
  } catch(error) {
    console.log('Error in mongoose pre-update trigger', error);
    // Pass the error to the next middleware
    next(error);
  }
});


// const leadResponsesModel = mongoose.model('lead_responses', leadResponsesSchema);
// leadResponsesModel.schema.index({ senderEmail: 1, email: 1, messageId: 1 }, { unique: true });

// module.exports = leadResponsesModel;

const leadResponsesModel = mongoose.model('lead_responses', leadResponsesSchema);
export default leadResponsesModel;