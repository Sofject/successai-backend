import mongoose from "mongoose";

const monthlyCreditRenewalLogSchema = new mongoose.Schema({
    timestamp: { 
        type: Date, 
        default: Date.now 
    },
    cronRunId: {
        type: String,
        required: true,
    },
    partnerEmail: {
        type: String,
    },
    partnerId: mongoose.Types.ObjectId,
    logType: { type: String, enum: ["info", "error", "warning"], default: "info" },
    level: { type: String, enum: ["global", "partner", "sub-user", "team-member"], default: "global" },
    userEmail: {
        type: String,
    },
    userId: mongoose.Types.ObjectId,
    message: {
        type: String,
        required: true,
    },
    creditsAssigned: mongoose.Schema.Types.Mixed,
    partnerCreditsDeducted: mongoose.Schema.Types.Mixed,
    partnerCreditsBefore: mongoose.Schema.Types.Mixed,
    partnerCreditsAfter: mongoose.Schema.Types.Mixed,
    meta: mongoose.Schema.Types.Mixed
});

const MonthlyCreditRenewalLogs = mongoose.model('MonthlyCreditRenewalLogs', monthlyCreditRenewalLogSchema, 'monthly_credit_renewal_logs');

export default MonthlyCreditRenewalLogs;
