import MonthlyCreditRenewalLogs from "./model.js";
import rollbar from "../../common/utils/rollbar.js";

export async function logMonthlyCreditRenewal({
    cronRunId,
    partnerEmail = null,
    partnerId = null,
    logType = "info",
    level = "global",
    userEmail = null,
    userId = null,
    message = null,
    creditsAssigned = {},
    partnerCreditsDeducted = {},
    partnerCreditsBefore = {},
    partnerCreditsAfter = {},
    meta = {}
}) {
    try {
        await MonthlyCreditRenewalLogs.create({
            cronRunId,
            partnerEmail,
            partnerId,
            logType,
            level,
            userEmail,
            userId,
            message,
            creditsAssigned,
            partnerCreditsDeducted,
            partnerCreditsBefore,
            partnerCreditsAfter,
            meta
        });
    } catch (err) {
        rollbar.error("Failed to write log to MonthlyCreditRenewalLog:", err);
    }
};
