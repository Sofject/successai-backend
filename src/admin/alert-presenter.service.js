const ALERT_PRESENTATION = {
  campaign_stuck: {
    label: 'Campaign stuck',
    ownerTeam: 'engineering_review',
    ownerLabel: 'Engineering review',
    reason: 'Campaign has not sent recently while it appears eligible to send.',
    recommendedAction: 'Open campaign diagnosis, confirm schedule/mailboxes/leads, then escalate if setup is healthy.',
  },
  all_accounts_disconnected: {
    label: 'No sending mailboxes',
    ownerTeam: 'user_action_needed',
    ownerLabel: 'User action needed',
    reason: 'Campaign has no operational sending mailbox.',
    recommendedAction: 'Ask the user to reconnect, unpause, or add a sending mailbox.',
  },
  campaign_accounts_degraded: {
    label: 'Mailbox health issue',
    ownerTeam: 'support_can_resolve',
    ownerLabel: 'Support can resolve',
    reason: 'One or more campaign mailboxes are degraded.',
    recommendedAction: 'Review mailbox health and help reconnect or replace affected accounts.',
  },
  daily_limit_exhausted: {
    label: 'Daily limit reached',
    ownerTeam: 'support_can_resolve',
    ownerLabel: 'Support can resolve',
    reason: 'Campaign or mailbox reached the daily sending limit.',
    recommendedAction: 'Confirm the daily cap and advise waiting for the next sending day or increasing capacity.',
  },
  no_leads_remaining: {
    label: 'No leads remaining',
    ownerTeam: 'user_action_needed',
    ownerLabel: 'User action needed',
    reason: 'Campaign has no eligible leads left to send.',
    recommendedAction: 'Ask the user to add leads or review blocked lead reasons.',
  },
  high_error_rate: {
    label: 'High send error rate',
    ownerTeam: 'engineering_review',
    ownerLabel: 'Engineering review',
    reason: 'Recent sending attempts are failing at a high rate.',
    recommendedAction: 'Review recent errors and queue evidence before marking resolved.',
  },
  schedule_misconfiguration: {
    label: 'Schedule issue',
    ownerTeam: 'support_can_resolve',
    ownerLabel: 'Support can resolve',
    reason: 'Campaign schedule configuration looks invalid or incomplete.',
    recommendedAction: 'Review campaign schedule and timezone settings.',
  },
  shard_imbalance: {
    label: 'Shard imbalance',
    ownerTeam: 'engineering_review',
    ownerLabel: 'Engineering review',
    reason: 'Queue or worker load appears uneven across shards.',
    recommendedAction: 'Review worker and queue distribution.',
  },
  account_connection_failed: {
    label: 'Account connection failed',
    ownerTeam: 'user_action_needed',
    ownerLabel: 'User action needed',
    reason: 'An email account connection failed.',
    recommendedAction: 'Ask the user to reconnect the mailbox.',
  },
  warmup_health_critical: {
    label: 'Warmup health critical',
    ownerTeam: 'support_can_resolve',
    ownerLabel: 'Support can resolve',
    reason: 'Mailbox warmup health needs attention.',
    recommendedAction: 'Review warmup errors and mailbox provider status.',
  },
};

const STATUS_PRESENTATION = {
  active: {
    label: 'Active',
    description: 'This alert is open and needs review.',
  },
  acknowledged: {
    label: 'Acknowledged',
    description: 'Someone has seen this alert and is working on it. It remains open.',
  },
  resolved: {
    label: 'Resolved',
    description: 'An admin manually closed this alert.',
  },
  auto_resolved: {
    label: 'Auto-resolved',
    description: 'The system closed this alert after the condition cleared.',
  },
};

const ACTION_DEFINITIONS = {
  acknowledge: {
    label: 'Acknowledge',
    description: 'Mark that support/dev has seen the alert. This does not close it.',
    destructive: false,
  },
  resolve: {
    label: 'Resolve',
    description: 'Close the alert because the issue is fixed or no longer valid.',
    destructive: false,
  },
  open_diagnosis: {
    label: 'Open diagnosis',
    description: 'Open Campaign Operations diagnosis for this campaign.',
    destructive: false,
  },
  open_campaign: {
    label: 'Open campaign',
    description: 'Open the campaign in the app/admin context.',
    destructive: false,
  },
  copy_support_summary: {
    label: 'Copy support summary',
    description: 'Copy a plain-language summary that support can share internally or with the client after review.',
    destructive: false,
  },
  recheck_health: {
    label: 'Recheck now',
    description: 'Run alert detection again for this campaign.',
    destructive: false,
  },
};

function getAlertRule(alertType) {
  return ALERT_PRESENTATION[alertType] || {
    label: String(alertType || 'Alert').replace(/_/g, ' '),
    ownerTeam: 'system_monitoring',
    ownerLabel: 'System monitoring',
    reason: 'System alert needs review.',
    recommendedAction: 'Review the alert details and decide whether support or engineering should own it.',
  };
}

function getSeverityRank(severity) {
  return {
    critical: 4,
    high: 3,
    medium: 2,
    low: 1,
  }[severity] || 0;
}

function buildSupportSummary(alert, rule) {
  const campaignName = alert?.campaignId?.name || alert?.campaign?.campaignName || 'Unknown campaign';
  const workspaceName = alert?.workspaceId?.name || alert?.workspace?.workspaceName || 'Unknown workspace';
  return `${rule.label}: ${campaignName} in ${workspaceName}. ${rule.reason} Recommended action: ${rule.recommendedAction}`;
}

function getAvailableActions(alert = {}) {
  const actions = [];
  const isOpen = alert.status === 'active' || alert.status === 'acknowledged';
  if (alert.campaignId) {
    actions.push('open_diagnosis', 'open_campaign', 'recheck_health');
  }
  actions.push('copy_support_summary');
  if (alert.status === 'active') actions.push('acknowledge');
  if (isOpen) actions.push('resolve');
  return actions.map((key) => ({ key, ...ACTION_DEFINITIONS[key] })).filter((action) => action.label);
}

export function presentAlert(alert = {}) {
  const rule = getAlertRule(alert.alertType);
  const status = STATUS_PRESENTATION[alert.status] || {
    label: alert.status || 'Unknown',
    description: 'Alert status is unknown.',
  };

  return {
    typeLabel: rule.label,
    ownerTeam: rule.ownerTeam,
    ownerLabel: rule.ownerLabel,
    reason: rule.reason,
    recommendedAction: rule.recommendedAction,
    supportSummary: buildSupportSummary(alert, rule),
    severityRank: getSeverityRank(alert.severity),
    statusLabel: status.label,
    statusDescription: status.description,
    availableActions: getAvailableActions(alert),
    actionDefinitions: ACTION_DEFINITIONS,
  };
}

export function attachAlertPresentation(alert = {}) {
  return {
    ...alert,
    presentation: presentAlert(alert),
  };
}

export function summarizePresentedAlerts(alerts = []) {
  return alerts.reduce((summary, alert) => {
    const ownerTeam = alert?.presentation?.ownerTeam || presentAlert(alert).ownerTeam;
    summary.byOwnerTeam[ownerTeam] = (summary.byOwnerTeam[ownerTeam] || 0) + 1;
    return summary;
  }, {
    byOwnerTeam: {},
  });
}
