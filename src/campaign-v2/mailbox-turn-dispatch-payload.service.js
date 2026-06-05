import { v4 as uuidv4 } from "uuid";
import crypto from "crypto";
import moment from "moment-timezone";
import { JSDOM } from "jsdom";
import Account from "../account/models/account.model.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import CampaignSchedule from "../campaigns/models/campaign-schedule.model.js";
import CampaignSequence from "../campaigns/models/campaign-sequence.model.js";
import QueueCampaign from "../campaigns/models/queue-campagin.model.js";
import SequenceVariant from "../campaigns/models/sequence-variant.model.js";
import LeadsCampaign from "../leads/models/leads-campaign.model.js";
import * as utils from "../common/utils/utils.js";
import { SequencesType } from "../campaigns/enum/campaign-sequences-type.enum.js";
import { buildScheduledSendIntentPayload } from "../workers/pipelineProducer.js";
import { MAILBOX_READINESS_ACCOUNT_PROJECTION } from "../account/mailbox-readiness.service.js";

const EMAIL_SEQUENCE_EXCLUSION_FILTER = {
  $or: [
    {
      sequence_type: {
        $nin: [
          SequencesType.LINKEDIN_CONNECT,
          SequencesType.LINKEDIN_MESSAGE,
          SequencesType.LINKEDIN_INMAIL,
        ],
      },
    },
    {
      subject: {
        $nin: ["LINKEDIN INVITE", "LINKEDIN MESSAGE", "LINKEDIN INMAIL"],
      },
    },
  ],
};

function toIdString(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const objectId = value._id || (typeof value.id === "string" ? value.id : null);
    if (objectId) return String(objectId);
  }
  return value?.toString?.() || null;
}

function getAccountProjection() {
  return MAILBOX_READINESS_ACCOUNT_PROJECTION;
}

function getMissingPayloadFields(payload = {}) {
  const missing = [];
  const checks = [
    ["version", payload.version],
    ["jobType", payload.jobType],
    ["traceId", payload.traceId],
    ["workspaceId", payload.workspaceId],
    ["campaignId", payload.campaignId],
    ["leadId", payload.leadId],
    ["accountId", payload.accountId],
    ["sequenceId", payload.sequenceId],
    ["sequenceStep", payload.sequenceStep],
    ["variantId", payload.variantId],
    ["idempotencyKey", payload.idempotencyKey],
    ["intent.subject", payload.intent?.subject],
    ["intent.bodyHtml", payload.intent?.bodyHtml],
    ["intent.fromHint", payload.intent?.fromHint],
    ["intent.leadSnapshot.email", payload.intent?.leadSnapshot?.email],
  ];

  for (const [field, value] of checks) {
    if (value == null || value === "") missing.push(field);
  }
  return missing;
}

function normalizeEmailBodySpacing(html = "") {
  return (html || "")
    .replace(
      /<(p|div)[^>]*>\s*(<br\s*\/?>|&nbsp;|\u00a0)?\s*<\/(p|div)>/gi,
      "<br>"
    )
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>");
}

function buildSenderName(account = {}) {
  const first = account?.name?.first || "";
  const last = account?.name?.last || "";
  return `${first} ${last}`.trim();
}

function buildShadowClickId(uniqueId, normalizedUrl, index) {
  return crypto
    .createHash("sha1")
    .update(`${uniqueId}:${normalizedUrl}:${index}`)
    .digest("hex")
    .slice(0, 24);
}

async function replaceLinksShadow({
  id,
  inputString,
  trackClick,
  trackingLink,
  unsubLink = "",
}) {
  const dom = new JSDOM(inputString);
  const doc = dom.window.document;
  const textNodes = [];
  const walker = doc.createTreeWalker(
    doc.body || doc,
    dom.window.NodeFilter.SHOW_TEXT
  );

  while (walker.nextNode()) {
    const currentNode = walker.currentNode;
    const parentTag = currentNode?.parentElement?.tagName;
    if (!currentNode?.nodeValue?.trim()) continue;
    if (["A", "SCRIPT", "STYLE"].includes(parentTag)) continue;
    textNodes.push(currentNode);
  }

  const plainUrlRegex = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
  for (const textNode of textNodes) {
    const originalText = textNode.nodeValue;
    if (!plainUrlRegex.test(originalText)) continue;
    plainUrlRegex.lastIndex = 0;

    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;

    for (const match of originalText.matchAll(plainUrlRegex)) {
      const [rawUrl] = match;
      const matchIndex = match.index ?? 0;
      if (matchIndex > lastIndex) {
        fragment.appendChild(doc.createTextNode(originalText.slice(lastIndex, matchIndex)));
      }

      const normalizedUrl = utils.normalizeUrl(rawUrl);
      if (normalizedUrl) {
        const anchor = doc.createElement("a");
        anchor.setAttribute("href", normalizedUrl);
        anchor.textContent = rawUrl;
        fragment.appendChild(anchor);
      } else {
        fragment.appendChild(doc.createTextNode(rawUrl));
      }

      lastIndex = matchIndex + rawUrl.length;
    }

    if (lastIndex < originalText.length) {
      fragment.appendChild(doc.createTextNode(originalText.slice(lastIndex)));
    }
    textNode.parentNode?.replaceChild(fragment, textNode);
  }

  const anchorTags = doc.querySelectorAll("a");
  let linkIndex = 0;
  for (const anchor of anchorTags) {
    if (anchor.getAttribute("href") === "UNSUBSCRIBE") {
      anchor.setAttribute("href", unsubLink);
      continue;
    }

    const originalHref = anchor.getAttribute("href");
    if (!originalHref) continue;

    const normalizedUrl = utils.normalizeUrl(originalHref);
    if (trackClick && normalizedUrl) {
      const shadowClickId = buildShadowClickId(id, normalizedUrl, linkIndex);
      linkIndex += 1;
      anchor.setAttribute(
        "href",
        `${trackingLink}/api/campaigns/track/clicked/${id}/${shadowClickId}`
      );
    } else if (normalizedUrl && normalizedUrl !== originalHref) {
      anchor.setAttribute("href", normalizedUrl);
    }
  }

  return doc.body ? doc.body.innerHTML : inputString;
}

async function buildDynamicSequenceShadow({
  id,
  campaignId,
  lead,
  step,
  variant,
  customDomainLink = null,
  account,
  options,
}) {
  const subject = variant?.subject || "";
  const body = variant?.body || "";
  let dynamicSubject = subject;

  if (subject === "" && step > 1) {
    const campaignEmailSent = await CampaignEmail.findOne({
      campaign_id: campaignId,
      lead_id: lead?._id,
    })
      .sort({ createdAt: -1 })
      .limit(1)
      .lean();
    dynamicSubject = campaignEmailSent?.subject || "";
  }

  const senderData = {
    senderName: buildSenderName(account),
    signature: account?.signature,
  };
  let subjectConverted = await utils.replaceVariables(dynamicSubject, lead, senderData);
  subjectConverted = utils.stripHtmlTags(subjectConverted);
  let bodyConverted = await utils.replaceVariables(body, lead, senderData);
  bodyConverted = normalizeEmailBodySpacing(bodyConverted);

  let trackingLink = process.env.TRACKING_LINK;
  if (customDomainLink) {
    trackingLink = await utils.ensureHttpsUrl(customDomainLink);
  }

  const unsubLink = `${trackingLink}/api/campaigns/track/unsubscribe/${id}`;
  bodyConverted = await replaceLinksShadow({
    id,
    inputString: bodyConverted,
    trackClick: options?.trackClickedLink,
    trackingLink,
    unsubLink,
  });

  if (options?.trackOpen && !options?.textOnly) {
    bodyConverted += `<img src="${trackingLink}/api/campaigns/track/${id}" width="1" height="1" border="0" alt="" />`;
  }

  return {
    subject: subjectConverted,
    body: bodyConverted,
    type: options?.textOnly ? "text" : "html",
  };
}

async function hydrateMailboxTurnEntities({
  mailboxId,
  campaignId,
  leadId,
  sequenceId,
  variantId,
  account,
  campaign,
}) {
  const [resolvedAccount, resolvedCampaign, lead, sequence, variant, schedule] = await Promise.all([
    account
      ? Promise.resolve(account)
      : Account.findById(mailboxId, getAccountProjection()).lean(),
    campaign
      ? Promise.resolve(campaign)
      : Campaign.findById(campaignId, {
          _id: 1,
          name: 1,
          workspaceId: 1,
          options: 1,
        }).lean(),
    LeadsCampaign.findById(leadId, {
      _id: 1,
      email: 1,
      firstName: 1,
      lastName: 1,
      companyName: 1,
      title: 1,
      linkedInUrl: 1,
      variables: 1,
    }).lean(),
    CampaignSequence.findById(sequenceId).lean(),
    SequenceVariant.findById(variantId).lean(),
    CampaignSchedule.findOne(
      {
        campaign: campaignId,
        isDefault: true,
      },
      {
        timezone: 1,
      }
    ).lean(),
  ]);

  return {
    account: resolvedAccount,
    campaign: resolvedCampaign,
    lead,
    sequence,
    variant,
    schedule,
  };
}

function buildDailyCap({
  account,
  campaign,
  windowKey,
  accountBaselineCount = 0,
  campaignBaselineCount = 0,
}) {
  return {
    accountId: account?._id ? String(account._id) : null,
    accountWindowKey: windowKey,
    accountDailyLimit: Number(account?.campaign?.dailyLimit || 0),
    accountBaselineCount: Number(accountBaselineCount || 0),
    campaignId: campaign?._id ? String(campaign._id) : null,
    campaignWindowKey: windowKey,
    campaignDailyLimit: Number(campaign?.options?.dailyMaxLimit || 0),
    campaignBaselineCount: Number(campaignBaselineCount || 0),
  };
}

async function getSentAndQueuedBaseline({ campaignId, accountId, windowStart }) {
  const emailFilter = {
    createdAt: { $gte: windowStart },
    ...EMAIL_SEQUENCE_EXCLUSION_FILTER,
  };
  const queueFilter = {
    createdAt: { $gte: windowStart },
    ...EMAIL_SEQUENCE_EXCLUSION_FILTER,
  };

  const [campaignSent, campaignQueued, accountSent, accountQueued] = await Promise.all([
    CampaignEmail.countDocuments({
      ...emailFilter,
      campaign_id: campaignId,
    }),
    QueueCampaign.countDocuments({
      ...queueFilter,
      campaign_id: campaignId,
    }),
    CampaignEmail.countDocuments({
      ...emailFilter,
      from: accountId,
    }),
    QueueCampaign.countDocuments({
      ...queueFilter,
      from: accountId,
    }),
  ]);

  return {
    campaignBaselineCount: Number(campaignSent || 0) + Number(campaignQueued || 0),
    accountBaselineCount: Number(accountSent || 0) + Number(accountQueued || 0),
  };
}

export async function buildMailboxTurnDispatchPayload({
  candidate,
  account = null,
  campaign = null,
  shardIndex = 0,
} = {}) {
  const startedAt = Date.now();
  if (!candidate?.selected) {
    return {
      ready: false,
      reason: "candidate_not_selected",
      durationMs: Date.now() - startedAt,
    };
  }

  const entities = await hydrateMailboxTurnEntities({
    mailboxId: candidate.mailboxId,
    campaignId: candidate.campaignId,
    leadId: candidate.leadId,
    sequenceId: candidate.sequenceId,
    variantId: candidate.variantId,
    account,
    campaign,
  });

  const missingEntities = Object.entries(entities)
    .filter(([key]) => key !== "schedule")
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missingEntities.length) {
    return {
      ready: false,
      reason: "missing_dispatch_entities",
      missingEntities,
      durationMs: Date.now() - startedAt,
    };
  }

  const uniqueId = uuidv4();
  const emailSchedules = await buildDynamicSequenceShadow({
    id: uniqueId,
    campaignId: entities.campaign._id,
    lead: entities.lead,
    step: candidate.sequenceStep,
    variant: entities.variant,
    customDomainLink: entities.account?.customDomain?.name,
    account: entities.account,
    options: entities.campaign?.options,
  });

  const campaignTimezone = String(entities.schedule?.timezone || "UTC").split(" ")[0] || "UTC";
  const campaignWindowKey = moment.tz(campaignTimezone).format("YYYY-MM-DD");
  const windowStart = moment.tz(campaignTimezone).startOf("day").utc().toDate();
  const baseline = await getSentAndQueuedBaseline({
    campaignId: entities.campaign._id,
    accountId: entities.account._id,
    windowStart,
  });
  const scheduledEmail = {
    to: entities.lead?.email,
    fromEmail: entities.account?.email,
    type: emailSchedules?.type,
    name: entities.account?.name,
    unique_id: uniqueId,
    sequence_type: entities.variant?.type,
    subject: emailSchedules?.subject,
    body: emailSchedules?.body,
    from: entities.account?._id,
    campaign_id: entities.campaign?._id,
    lead_id: entities.lead?._id,
    sequence_id: entities.sequence?._id,
    sequence_step: candidate.sequenceStep,
    variant_id: entities.variant?._id,
    preparedVariantVersion: Number(entities.variant?.contentVersion || 1),
    preparedAt: new Date(),
    linkedInUrl: entities.lead?.linkedInUrl || null,
    replyTo: entities.account?.replyTo || null,
    workspaceId: entities.campaign?.workspaceId,
    campaignName: entities.campaign?.name || "",
    leadSnapshot: {
      firstName: entities.lead?.firstName || "",
      lastName: entities.lead?.lastName || "",
      email: entities.lead?.email || "",
      companyName: entities.lead?.companyName || "",
      title: entities.lead?.title || "",
    },
    dailyCap: buildDailyCap({
      account: entities.account,
      campaign: entities.campaign,
      windowKey: campaignWindowKey,
      ...baseline,
    }),
  };

  const payload = buildScheduledSendIntentPayload({
    campaign: entities.campaign,
    lead: {
      ...entities.lead,
      accountToUse: entities.account,
    },
    scheduledEmail,
    shardIndex,
    pipelineShadow: true,
    fairness: null,
  });
  const missingPayloadFields = getMissingPayloadFields(payload);
  if (missingPayloadFields.length) {
    return {
      ready: false,
      reason: "dispatch_payload_missing_fields",
      missingPayloadFields,
      scheduledEmailSummary: {
        campaignId: toIdString(scheduledEmail.campaign_id),
        leadId: toIdString(scheduledEmail.lead_id),
        accountId: toIdString(scheduledEmail.from),
        sequenceId: toIdString(scheduledEmail.sequence_id),
        sequenceStep: scheduledEmail.sequence_step,
      },
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    ready: true,
    reason: "dispatch_payload_ready",
    traceId: payload.traceId,
    idempotencyKey: payload.idempotencyKey,
    scheduledEmailSummary: {
      campaignId: payload.campaignId,
      leadId: payload.leadId,
      accountId: payload.accountId,
      sequenceId: payload.sequenceId,
      sequenceStep: payload.sequenceStep,
      variantId: payload.variantId,
      subjectLength: String(payload.intent?.subject || "").length,
      bodyLength: String(payload.intent?.bodyHtml || "").length,
      quotaBaselineMode: "db_sent_plus_queued",
      campaignBaselineCount: baseline.campaignBaselineCount,
      accountBaselineCount: baseline.accountBaselineCount,
      dailyCap: scheduledEmail.dailyCap,
    },
    payloadSummary: {
      jobType: payload.jobType,
      pipelineShadow: Boolean(payload.pipelineShadow),
      workspaceId: payload.workspaceId,
      campaignId: payload.campaignId,
      leadId: payload.leadId,
      accountId: payload.accountId,
      sequenceStep: payload.sequenceStep,
    },
    pipelinePayload: payload,
    durationMs: Date.now() - startedAt,
  };
}
