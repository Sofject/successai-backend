function normalizeEmail(email) {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(trimmed) ? trimmed : null;
}

function getCampaignMailboxEmails(campaign) {
  const accounts = campaign?.options?.emailAccounts;
  if (!Array.isArray(accounts) || accounts.length === 0) return [];

  const seen = new Set();
  const result = [];
  for (const account of accounts) {
    const normalized = normalizeEmail(account);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

export function buildMailboxSchedulerStats(campaigns = []) {
  const mailboxToCampaigns = new Map();
  for (const campaign of campaigns) {
    const campaignId = String(campaign?._id || "");
    if (!campaignId) continue;
    const mailboxes = getCampaignMailboxEmails(campaign);
    for (const mailbox of mailboxes) {
      if (!mailboxToCampaigns.has(mailbox)) {
        mailboxToCampaigns.set(mailbox, new Set());
      }
      mailboxToCampaigns.get(mailbox).add(campaignId);
    }
  }

  let sharedMailboxCount = 0;
  let maxCampaignsPerMailbox = 0;
  for (const campaignsForMailbox of mailboxToCampaigns.values()) {
    const size = campaignsForMailbox.size;
    if (size > 1) sharedMailboxCount += 1;
    if (size > maxCampaignsPerMailbox) maxCampaignsPerMailbox = size;
  }

  return {
    campaignCount: campaigns.length,
    mailboxCount: mailboxToCampaigns.size,
    sharedMailboxCount,
    maxCampaignsPerMailbox,
  };
}

export function orderCampaignsMailboxFirst(campaigns = []) {
  if (!Array.isArray(campaigns) || campaigns.length <= 1) return campaigns || [];

  const mailboxBuckets = new Map();
  const campaignsWithoutMailbox = [];

  for (const campaign of campaigns) {
    const mailboxes = getCampaignMailboxEmails(campaign);
    if (mailboxes.length === 0) {
      campaignsWithoutMailbox.push(campaign);
      continue;
    }
    for (const mailbox of mailboxes) {
      if (!mailboxBuckets.has(mailbox)) mailboxBuckets.set(mailbox, []);
      mailboxBuckets.get(mailbox).push(campaign);
    }
  }

  const ordered = [];
  const selectedCampaignIds = new Set();
  const mailboxKeys = Array.from(mailboxBuckets.keys()).sort();
  let progressed = true;

  while (progressed) {
    progressed = false;
    for (const mailbox of mailboxKeys) {
      const bucket = mailboxBuckets.get(mailbox);
      if (!bucket || bucket.length === 0) continue;

      while (bucket.length > 0) {
        const candidate = bucket.shift();
        const candidateId = String(candidate?._id || "");
        if (!candidateId || selectedCampaignIds.has(candidateId)) continue;
        selectedCampaignIds.add(candidateId);
        ordered.push(candidate);
        progressed = true;
        break;
      }
    }
  }

  for (const campaign of [...campaignsWithoutMailbox, ...campaigns]) {
    const campaignId = String(campaign?._id || "");
    if (!campaignId || selectedCampaignIds.has(campaignId)) continue;
    selectedCampaignIds.add(campaignId);
    ordered.push(campaign);
  }

  return ordered;
}

