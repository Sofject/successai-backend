import mongoose from "mongoose";
import mongoosePaginate from "mongoose-paginate-v2";

// Custom URL validator
const urlValidator = {
  validator: function(v) {
    if (!v) return true; // Allow empty
    try {
      new URL(v);
      return true;
    } catch (e) {
      return false;
    }
  },
  message: props => `${props.value} is not a valid URL`
};

// Email validator
const emailValidator = {
  validator: function(v) {
    if (!v) return true; // Allow empty
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  },
  message: props => `${props.value} is not a valid email address`
};

const employmentHistorySchema = new mongoose.Schema({
  organizationName: {
    type: String,
    trim: true,
    default: ''
  },
  title: {
    type: String,
    trim: true,
    default: ''
  },
  startDate: {
    type: Date,
    validate: {
      validator: function(v) {
        return !v || v <= new Date();
      },
      message: 'Start date cannot be in the future'
    },
    default: null
  },
  endDate: {
    type: Date,
    validate: {
      validator: function(v) {
        return !v || v <= new Date();
      },
      message: 'End date cannot be in the future'
    },
    default: null
  },
  current: {
    type: Boolean,
    default: false
  }
});

const organizationSchema = new mongoose.Schema({
  id: {
    type: String,
    trim: true,
    default: ''
  },
  name: {
    type: String,
    trim: true,
    default: ''
  },
  industry: {
    type: String,
    trim: true,
    default: ''
  },
  website: {
    type: String,
    validate: urlValidator,
    default: ''
  },
  linkedinUrl: {
    type: String,
    validate: urlValidator,
    default: ''
  },
  employeeCount: {
    type: Number,
    min: [0, 'Employee count cannot be negative'],
    validate: {
      validator: Number.isInteger,
      message: 'Employee count must be a whole number'
    },
    default: 0
  }
});

const leadsListSchema = new mongoose.Schema(
  {
    list: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "List",
      required: [true, 'List ID is required'],
      index: true
    },
    leadId: {
      type: String,
      required: [true, 'Lead ID is required'],
      trim: true,
      index: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, 'Creator ID is required'],
      index: true
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WorkSpace",
      required: [true, 'Workspace ID is required'],
      index: true
    },
    firstName: {
      type: String,
      trim: true,
      default: ''
    },
    lastName: {
      type: String,
      trim: true,
      default: ''
    },
    email: {
      type: String,
      trim: true,
      validate: emailValidator,
      default: ''
    },
    title: {
      type: String,
      trim: true,
      default: ''
    },
    country: {
      type: String,
      trim: true,
      default: ''
    },
    linkedinUrl: {
      type: String,
      validate: urlValidator,
      default: ''
    },
    photoUrl: {
      type: String,
      validate: urlValidator,
      default: ''
    },
    organization: {
      type: organizationSchema,
      default: () => ({})
    },
    employmentHistory: {
      type: [employmentHistorySchema],
      default: []
    }
    ,
    variables: [
      {
        variableTitle: { type: String, trim: true },
        variableValue: { type: String, trim: true }
      }
    ]
  },
  {
    timestamps: true
  }
);

// Compound index for uniqueness
leadsListSchema.index({ list: 1, leadId: 1 }, { unique: true });

// Additional validations
leadsListSchema.pre('save', function(next) {
  // Validate that endDate is after startDate in employment history
  if (this.employmentHistory) {
    for (const employment of this.employmentHistory) {
      if (employment.startDate && employment.endDate && 
          employment.endDate < employment.startDate) {
        next(new Error('Employment end date must be after start date'));
        return;
      }
    }
  }
  next();
});

// Virtual for full name
leadsListSchema.virtual('fullName').get(function() {
  return [this.firstName, this.lastName].filter(Boolean).join(' ');
});

leadsListSchema.plugin(mongoosePaginate);

const LeadsList = mongoose.model("Leads_list", leadsListSchema);

export default LeadsList;