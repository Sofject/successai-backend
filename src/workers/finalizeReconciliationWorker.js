import logger from "../common/utils/logger.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignActivity from "../campaigns/models/campaign-activity.model.js";
import CampaignActivityType from "../campaigns/enum/campaign-activity-type.enum.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import LeadStatus from "../leads/enum/lead-status.enum.js";
import { applyFinalizePersistence } from "./pipeline/pipelineCampaignAdapter.js";

function asBool(value, fallback = false) {
  if (value == null) return fallback;
  return String(value).toLowerCase() === "true";
}

function asInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const FINALIZE_RECON_ENABLED = asBool(
  process.env.PIPELINE_V2_FINALIZE_RECON_ENABLED,
  true
);
const FINALIZE_RECON_INTERVAL_MS = asInt(
  process.env.PIPELINE_V2_FINALIZE_RECON_INTERVAL_MS,
  120000,
  10000,
  3600000
);
const FINALIZE_RECON_INITIAL_DELAY_MS = asInt(
  process.env.PIPELINE_V2_FINALIZE_RECON_INITIAL_DELAY_MS,
  30000,
  0,
  3600000
);
const FINALIZE_RECON_LOOKBACK_HOURS = asInt(
  process.env.PIPELINE_V2_FINALIZE_RECON_LOOKBACK_HOURS,
  48,
  1,
  336
);
const FINALIZE_RECON_BATCH_SIZE = asInt(
  process.env.PIPELINE_V2_FINALIZE_RECON_BATCH_SIZE,
  200,
  1,
  2000
);

let isRunning = false;

function toKey(value) {
  if (!value) return null;
  try {
    return String(value);
  } catch (error) {
    return null;
  }
}

function leadNeedsRepair(lead) {
  if (!lead) return true;
  return (
    lead.status !== LeadStatus.Contacted ||
    lead.isRead !== false ||
    lead.errorMessage !== null
  );
}

function campaignNeedsRepair(campaign, sentAt) {
  if (!campaign || !sentAt) return true;
  if (!campaign.lastEmailSent) return true;
  return new Date(campaign.lastEmailSent).getTime() < new Date(sentAt).getTime();
}

export async function runFinalizeReconciliationPass() {
  if (!FINALIZE_RECON_ENABLED) return;
  if (isRunning) {
    logger.info("[Pipeline][finalize-reconcile] Previous pass still running; skipping");
    return;
  }

  isRunning = true;
  const startedAt = Date.now();
  const summary = {
    scanned: 0,
    needsRepair: 0,
    reconciled: 0,
    skipped: 0,
    errors: 0,
  };

  try {
    const since = new Date(
      Date.now() - FINALIZE_RECON_LOOKBACK_HOURS * 60 * 60 * 1000
    );
    const emails = await CampaignEmail.find(
      {
        sent_on: { $ne: null },
        createdAt: { $gte: since },
        unique_id: { $exists: true, $ne: null },
      },
      {
        _id: 1,
        unique_id: 1,
        message_id: 1,
        from: 1,
        campaign_id: 1,
        lead_id: 1,
        sequence_id: 1,
        variant_id: 1,
        sequence_step: 1,
        sent_on: 1,
        subject: 1,
        body: 1,
      }
    )
      .sort({ sent_on: -1, _id: -1 })
      .limit(FINALIZE_RECON_BATCH_SIZE)
      .lean();

    summary.scanned = emails.length;
    if (emails.length === 0) {
      logger.info("[Pipeline][finalize-reconcile] No candidate records found", {
        lookbackHours: FINALIZE_RECON_LOOKBACK_HOURS,
      });
      return;
    }

    const emailIds = emails.map((email) => email._id);
    const leadIds = [...new Set(emails.map((email) => toKey(email.lead_id)).filter(Boolean))];
    const campaignIds = [
      ...new Set(emails.map((email) => toKey(email.campaign_id)).filter(Boolean)),
    ];

    const [activities, leads, campaigns] = await Promise.all([
      CampaignActivity.find(
        {
          campaign_email_id: { $in: emailIds },
          type: CampaignActivityType.Sent,
        },
        { campaign_email_id: 1 }
      ).lean(),
      LeadsCampaign.find(
        { _id: { $in: leadIds } },
        { _id: 1, status: 1, isRead: 1, errorMessage: 1 }
      ).lean(),
      Campaign.find(
        { _id: { $in: campaignIds } },
        { _id: 1, lastEmailSent: 1 }
      ).lean(),
    ]);

    const sentActivityEmailIds = new Set(
      activities.map((row) => toKey(row.campaign_email_id)).filter(Boolean)
    );
    const leadMap = new Map(leads.map((row) => [toKey(row._id), row]));
    const campaignMap = new Map(campaigns.map((row) => [toKey(row._id), row]));

    for (const email of emails) {
      const emailIdKey = toKey(email._id);
      const leadIdKey = toKey(email.lead_id);
      const campaignIdKey = toKey(email.campaign_id);
      const hasSentActivity = sentActivityEmailIds.has(emailIdKey);
      const lead = leadMap.get(leadIdKey) || null;
      const campaign = campaignMap.get(campaignIdKey) || null;
      const needsRepair =
        !hasSentActivity ||
        leadNeedsRepair(lead) ||
        campaignNeedsRepair(campaign, email.sent_on);

      if (!needsRepair) continue;
      summary.needsRepair += 1;

      if (!email.unique_id) {
        summary.skipped += 1;
        continue;
      }

      try {
        const result = await applyFinalizePersistence({
          traceId: email.unique_id,
          campaignId: email.campaign_id,
          leadId: email.lead_id,
          sequenceId: email.sequence_id,
          variantId: email.variant_id,
          accountId: email.from,
          sequenceStep: email.sequence_step || 1,
          prepared: {
            subject: email.subject || "",
            bodyHtml: email.body || "",
          },
          sendResult: {
            status: "sent",
            messageId: email.message_id || null,
          },
          pipelineShadow: false,
        });

        if (result?.status === "applied") {
          summary.reconciled += 1;
        } else {
          summary.skipped += 1;
        }
      } catch (error) {
        summary.errors += 1;
        logger.error("[Pipeline][finalize-reconcile] Failed to reconcile record", {
          traceId: email.unique_id,
          campaignId: email.campaign_id,
          leadId: email.lead_id,
          error: error?.message || String(error),
        });
      }
    }

    logger.info("[Pipeline][finalize-reconcile] Pass completed", {
      ...summary,
      lookbackHours: FINALIZE_RECON_LOOKBACK_HOURS,
      batchSize: FINALIZE_RECON_BATCH_SIZE,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    logger.error("[Pipeline][finalize-reconcile] Pass failed", {
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });
  } finally {
    isRunning = false;
  }
}

function startFinalizeReconciliationWorker() {
  if (!FINALIZE_RECON_ENABLED) {
    logger.info("[Pipeline][finalize-reconcile] Worker disabled by flag");
    return;
  }

  logger.info("[Pipeline][finalize-reconcile] Worker started", {
    intervalMs: FINALIZE_RECON_INTERVAL_MS,
    initialDelayMs: FINALIZE_RECON_INITIAL_DELAY_MS,
    lookbackHours: FINALIZE_RECON_LOOKBACK_HOURS,
    batchSize: FINALIZE_RECON_BATCH_SIZE,
  });

  const initialTimer = setTimeout(() => {
    runFinalizeReconciliationPass().catch((error) => {
      logger.error("[Pipeline][finalize-reconcile] Initial pass failed", {
        error: error?.message || String(error),
      });
    });
  }, FINALIZE_RECON_INITIAL_DELAY_MS);
  if (typeof initialTimer.unref === "function") initialTimer.unref();

  const intervalTimer = setInterval(() => {
    runFinalizeReconciliationPass().catch((error) => {
      logger.error("[Pipeline][finalize-reconcile] Interval pass failed", {
        error: error?.message || String(error),
      });
    });
  }, FINALIZE_RECON_INTERVAL_MS);
  if (typeof intervalTimer.unref === "function") intervalTimer.unref();
}

startFinalizeReconciliationWorker();

