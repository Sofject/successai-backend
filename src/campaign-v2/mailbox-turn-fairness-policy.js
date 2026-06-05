function getCampaignProgress(candidate = {}) {
  const dailyLimit = Number(candidate.dailyLimit || 0);
  const sentAndQueuedToday = Number(candidate.sentAndQueuedToday || 0);
  return dailyLimit > 0 ? sentAndQueuedToday / dailyLimit : sentAndQueuedToday;
}

export function getFairCampaignOrder(candidates = []) {
  const eligible = candidates.filter((candidate) => candidate.eligible);
  return [...eligible].sort((left, right) => {
    const progressDiff = getCampaignProgress(left) - getCampaignProgress(right);
    if (progressDiff !== 0) return progressDiff;

    const servedDiff = Number(left.lastServedAtMs || 0) - Number(right.lastServedAtMs || 0);
    if (servedDiff !== 0) return servedDiff;

    const countDiff = Number(left.servedCount || 0) - Number(right.servedCount || 0);
    if (countDiff !== 0) return countDiff;

    return String(left.campaignId).localeCompare(String(right.campaignId));
  });
}
