import {
  getRuntimeMetricsSnapshot,
  incrementCounter,
  observeHistogram,
  setGauge,
} from "../common/utils/runtime-metrics.js";

export function recordCampaignTickMetrics({
  shardIndex = 0,
  shardCount = 1,
  campaignsMatched = 0,
  campaignsSelectedForShard = 0,
  campaignsProcessed = 0,
  campaignsSkipped = 0,
  campaignErrors = 0,
  emailsQueued = 0,
  emailsProcessed = 0,
  dispatchAccepted = 0,
  dispatchBlockedByWorkspaceBudget = 0,
  dispatchBlockedByProviderBudget = 0,
  dispatchBlockedByAccountBudget = 0,
  dispatchBlockedByQueueSoftWatermark = 0,
  dispatchBlockedByQueueHardWatermark = 0,
  dispatchSkippedNoAccount = 0,
  dispatchSkippedNoLeadCapacity = 0,
  tickDurationMs = 0,
  emailsPerMinute = 0,
  skipReasons = {},
} = {}) {
  const labels = { shardIndex, shardCount };

  incrementCounter("campaign_v2_ticks_total", 1, labels);
  incrementCounter("campaign_v2_campaigns_processed_total", campaignsProcessed, labels);
  incrementCounter("campaign_v2_campaigns_skipped_total", campaignsSkipped, labels);
  incrementCounter("campaign_v2_campaign_errors_total", campaignErrors, labels);
  incrementCounter("campaign_v2_emails_queued_total", emailsQueued, labels);
  incrementCounter("campaign_v2_emails_processed_total", emailsProcessed, labels);
  incrementCounter("campaign_v2_dispatch_accepted_total", dispatchAccepted, labels);
  incrementCounter(
    "campaign_v2_dispatch_blocked_workspace_budget_total",
    dispatchBlockedByWorkspaceBudget,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_blocked_provider_budget_total",
    dispatchBlockedByProviderBudget,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_blocked_account_budget_total",
    dispatchBlockedByAccountBudget,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_blocked_queue_soft_total",
    dispatchBlockedByQueueSoftWatermark,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_blocked_queue_hard_total",
    dispatchBlockedByQueueHardWatermark,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_skipped_no_account_total",
    dispatchSkippedNoAccount,
    labels
  );
  incrementCounter(
    "campaign_v2_dispatch_skipped_no_lead_capacity_total",
    dispatchSkippedNoLeadCapacity,
    labels
  );

  observeHistogram("campaign_v2_tick_duration_ms", tickDurationMs, labels);
  observeHistogram("campaign_v2_emails_per_minute", emailsPerMinute, labels);

  setGauge("campaign_v2_campaigns_matched", campaignsMatched, labels);
  setGauge("campaign_v2_campaigns_selected", campaignsSelectedForShard, labels);
  setGauge("campaign_v2_emails_per_minute_current", emailsPerMinute, labels);

  for (const [skipReason, count] of Object.entries(skipReasons || {})) {
    incrementCounter("campaign_v2_skip_reason_total", Number(count || 0), {
      ...labels,
      skipReason,
    });
  }
}

export function recordBackpressureDecision({
  action = "allow",
  totalLag = 0,
  maxQueueLag = 0,
  softLimit = 0,
  hardLimit = 0,
  source = "scheduler",
} = {}) {
  incrementCounter("campaign_v2_backpressure_decisions_total", 1, { action, source });
  setGauge("campaign_v2_backpressure_total_lag", totalLag, { source });
  setGauge("campaign_v2_backpressure_max_queue_lag", maxQueueLag, { source });
  setGauge("campaign_v2_backpressure_soft_limit", softLimit, { source });
  setGauge("campaign_v2_backpressure_hard_limit", hardLimit, { source });
}

export function recordCampaignSchedulerJob({
  queueName = "campaignScheduleQueue",
  action = "started",
  phase = "v2",
  shardIndex = 0,
  shardCount = 1,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_scheduler_job_lifecycle_total", 1, {
    queueName,
    action,
    phase,
  });
  setGauge("campaign_v2_scheduler_job_last_seen_at", Date.now(), {
    queueName,
    action,
    phase,
    shardIndex,
    shardCount,
  });
  if (durationMs > 0) {
    observeHistogram("campaign_v2_scheduler_job_duration_ms", durationMs, {
      queueName,
      action,
      phase,
      shardIndex,
      shardCount,
    });
  }
}

export function recordCampaignSingletonEnqueue({
  queueName = "campaignScheduleQueue",
  action = "checked",
  state = "none",
  source = "unknown",
} = {}) {
  incrementCounter("campaign_v2_scheduler_singleton_enqueue_total", 1, {
    queueName,
    action,
    state,
    source,
  });
  setGauge("campaign_v2_scheduler_singleton_last_seen_at", Date.now(), {
    queueName,
    action,
    state,
    source,
  });
}

export function recordMailboxPolicyDecision({
  policyEnabled = false,
  hourlyBudgetEnabled = false,
  adaptiveCooldownEnabled = false,
  droppedByHourlyBudget = 0,
  droppedByCooldown = 0,
  selectedCampaigns = 0,
  inputCampaigns = 0,
  shardIndex = 0,
  shardCount = 1,
} = {}) {
  const labels = { shardIndex, shardCount };
  setGauge("campaign_v2_mailbox_policy_enabled", Number(Boolean(policyEnabled)), labels);
  setGauge(
    "campaign_v2_mailbox_policy_hourly_budget_enabled",
    Number(Boolean(hourlyBudgetEnabled)),
    labels
  );
  setGauge(
    "campaign_v2_mailbox_policy_adaptive_cooldown_enabled",
    Number(Boolean(adaptiveCooldownEnabled)),
    labels
  );
  incrementCounter(
    "campaign_v2_mailbox_policy_hourly_budget_dropped_total",
    droppedByHourlyBudget,
    labels
  );
  incrementCounter(
    "campaign_v2_mailbox_policy_cooldown_dropped_total",
    droppedByCooldown,
    labels
  );
  setGauge("campaign_v2_mailbox_policy_input_campaigns", inputCampaigns, labels);
  setGauge("campaign_v2_mailbox_policy_selected_campaigns", selectedCampaigns, labels);
}

export function recordProviderCircuitState({
  openCircuitCount = 0,
  source = "worker",
} = {}) {
  setGauge("campaign_v2_provider_open_circuits", openCircuitCount, { source });
}

export function recordCampaignRuntimeTopology({
  shardCount = 1,
  shardingEnabled = false,
  forcedShardIndex = "all",
  queueCount = 1,
  campaignQueueConcurrency = 1,
  mailboxDispatchConcurrency = 1,
  mailboxFirstExecutionEnabled = false,
  legacySchedulerEnabled = true,
} = {}) {
  setGauge("campaign_v2_runtime_shard_count", shardCount, {});
  setGauge("campaign_v2_runtime_sharding_enabled", Number(Boolean(shardingEnabled)), {});
  setGauge("campaign_v2_runtime_queue_count", queueCount, {});
  setGauge(
    "campaign_v2_runtime_campaign_queue_concurrency",
    campaignQueueConcurrency,
    {}
  );
  setGauge(
    "campaign_v2_runtime_mailbox_dispatch_concurrency",
    mailboxDispatchConcurrency,
    {}
  );
  setGauge(
    "campaign_v2_runtime_mailbox_first_execution_enabled",
    Number(Boolean(mailboxFirstExecutionEnabled)),
    {}
  );
  setGauge(
    "campaign_v2_runtime_legacy_scheduler_enabled",
    Number(Boolean(legacySchedulerEnabled)),
    {}
  );
  setGauge(
    "campaign_v2_runtime_forced_shard_index",
    forcedShardIndex === null || forcedShardIndex === "all" ? -1 : Number(forcedShardIndex),
    {}
  );
}

export function recordSendRateLimitDecision({
  action = "allow",
  scope = "none",
  provider = "unknown",
  workspaceId = "unknown",
  accountId = "unknown",
  source = "scheduler",
} = {}) {
  incrementCounter("campaign_v2_send_rate_limit_decisions_total", 1, {
    action,
    scope,
    provider,
    accountId,
    source,
  });
  setGauge("campaign_v2_send_rate_limit_last_workspace", Number(action === "allow"), {
    scope,
    workspaceId,
    accountId,
    source,
  });
}

export function recordPrimaryDispatchDecision({
  action = "allow",
  reason = "accepted",
  scope = "none",
  provider = "unknown",
  workspaceId = "unknown",
  accountId = "unknown",
  queueDepth = 0,
  queueWaiting = 0,
  queueActive = 0,
  queueDelayed = 0,
  providerFloorBorrowed = 0,
  source = "campaign_v2_primary_dispatch",
} = {}) {
  incrementCounter("campaign_v2_primary_dispatch_decisions_total", 1, {
    action,
    reason,
    scope,
    provider,
    source,
  });
  if (providerFloorBorrowed > 0) {
    incrementCounter("campaign_v2_primary_dispatch_provider_floor_borrow_total", 1, {
      provider,
      source,
    });
  }
  setGauge("campaign_v2_primary_dispatch_queue_depth", queueDepth, {
    source,
    workspaceId,
  });
  setGauge("campaign_v2_primary_dispatch_queue_waiting", queueWaiting, {
    source,
    workspaceId,
  });
  setGauge("campaign_v2_primary_dispatch_queue_active", queueActive, {
    source,
    workspaceId,
  });
  setGauge("campaign_v2_primary_dispatch_queue_delayed", queueDelayed, {
    source,
    workspaceId,
  });
  setGauge("campaign_v2_primary_dispatch_provider_floor_borrow_last", providerFloorBorrowed, {
    provider,
    workspaceId,
    source,
  });
}

export function recordMailboxOwnershipDecision({
  action = "assigned",
  source = "initial_send",
  reason = "selected",
  workspaceId = "unknown",
  campaignId = "unknown",
  accountId = "unknown",
} = {}) {
  incrementCounter("campaign_v2_mailbox_ownership_decisions_total", 1, {
    action,
    source,
    reason,
  });
  setGauge("campaign_v2_mailbox_ownership_last_seen", Date.now(), {
    workspaceId,
    campaignId,
    accountId,
    action,
    source,
    reason,
  });
}

export function recordMailboxShadowPlan({
  workspaceId = "unknown",
  campaignId = "unknown",
  mailboxCount = 0,
  eligibleLeadCount = 0,
  blockedLeadCount = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_mailbox_shadow_plans_total", 1, {
    workspaceId,
  });
  setGauge("campaign_v2_mailbox_shadow_mailbox_count", mailboxCount, {
    workspaceId,
    campaignId,
  });
  setGauge("campaign_v2_mailbox_shadow_eligible_leads", eligibleLeadCount, {
    workspaceId,
    campaignId,
  });
  setGauge("campaign_v2_mailbox_shadow_blocked_leads", blockedLeadCount, {
    workspaceId,
    campaignId,
  });
  observeHistogram("campaign_v2_mailbox_shadow_plan_duration_ms", durationMs, {
    workspaceId,
    campaignId,
  });
}

export function recordMailboxShadowBucket({
  workspaceId = "unknown",
  campaignId = "unknown",
  mailboxId = "unknown",
  provider = "unknown",
  totalLeadCount = 0,
  freshLeadCount = 0,
  followupLeadCount = 0,
} = {}) {
  setGauge("campaign_v2_mailbox_shadow_bucket_total_leads", totalLeadCount, {
    workspaceId,
    campaignId,
    mailboxId,
    provider,
  });
  setGauge("campaign_v2_mailbox_shadow_bucket_fresh_leads", freshLeadCount, {
    workspaceId,
    campaignId,
    mailboxId,
    provider,
  });
  setGauge("campaign_v2_mailbox_shadow_bucket_followup_leads", followupLeadCount, {
    workspaceId,
    campaignId,
    mailboxId,
    provider,
  });
}

export function recordMailboxDispatchLifecycle({
  action = "started",
  reason = "none",
  workspaceId = "unknown",
  campaignId = "unknown",
  mailboxId = "unknown",
  provider = "unknown",
  leadCount = 0,
  queuedEmails = 0,
  emailsProcessed = 0,
  dispatchAccepted = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_mailbox_dispatch_lifecycle_total", 1, {
    action,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_dispatch_last_lead_count", leadCount, {
    workspaceId,
    campaignId,
    mailboxId,
    action,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_dispatch_last_queued_emails", queuedEmails, {
    workspaceId,
    campaignId,
    mailboxId,
    action,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_dispatch_last_emails_processed", emailsProcessed, {
    workspaceId,
    campaignId,
    mailboxId,
    action,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_dispatch_last_dispatch_accepted", dispatchAccepted, {
    workspaceId,
    campaignId,
    mailboxId,
    action,
    reason,
    provider,
  });
  if (durationMs > 0) {
    observeHistogram("campaign_v2_mailbox_dispatch_duration_ms", durationMs, {
      workspaceId,
      campaignId,
      mailboxId,
      action,
      reason,
      provider,
    });
  }
}

export function recordMailboxDispatchQueueDepth({
  waiting = 0,
  active = 0,
  delayed = 0,
} = {}) {
  setGauge("campaign_v2_mailbox_dispatch_queue_waiting", waiting, {});
  setGauge("campaign_v2_mailbox_dispatch_queue_active", active, {});
  setGauge("campaign_v2_mailbox_dispatch_queue_delayed", delayed, {});
  setGauge(
    "campaign_v2_mailbox_dispatch_queue_depth",
    Number(waiting || 0) + Number(active || 0) + Number(delayed || 0),
    {}
  );
}

export function recordMailboxDueRegistration({
  registered = 0,
  campaignLinks = 0,
  inputCampaigns = 0,
  source = "campaign_scheduler",
} = {}) {
  incrementCounter("campaign_v2_mailbox_due_registrations_total", registered, { source });
  incrementCounter("campaign_v2_mailbox_due_campaign_links_total", campaignLinks, { source });
  setGauge("campaign_v2_mailbox_due_last_input_campaigns", inputCampaigns, { source });
  setGauge("campaign_v2_mailbox_due_last_registered", registered, { source });
}

export function recordMailboxDueTurn({
  action = "shadow_candidate_selected",
  reason = "candidate_selected",
  workspaceId = "unknown",
  mailboxId = "unknown",
  provider = "unknown",
  selectedCampaignId = "unknown",
  candidateSelected = false,
  candidateScanCount = 0,
  candidateDurationMs = 0,
  candidateReasonCounts = {},
  dispatchPayloadReady = false,
  dispatchPayloadReason = "unknown",
  dispatchPayloadDurationMs = 0,
  dispatchQuotaBaselineMode = "unknown",
  dispatchCampaignBaselineCount = 0,
  dispatchAccountBaselineCount = 0,
  reservationReady = false,
  reservationReason = "unknown",
  reservationDurationMs = 0,
  reservationDuplicateFound = false,
  reservationAccountCapRemaining = 0,
  reservationCampaignCapRemaining = 0,
  reservationInflightActive = 0,
  reservationInflightMax = 0,
  candidateCount = 0,
  eligibleCandidateCount = 0,
  readyLeadCount = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_mailbox_due_turns_total", 1, {
    action,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_due_candidate_selected", Number(Boolean(candidateSelected)), {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  setGauge("campaign_v2_mailbox_due_last_candidate_scan_count", candidateScanCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  setGauge("campaign_v2_mailbox_due_dispatch_payload_ready", Number(Boolean(dispatchPayloadReady)), {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    dispatchPayloadReason,
  });
  setGauge("campaign_v2_mailbox_due_dispatch_campaign_baseline_count", dispatchCampaignBaselineCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    dispatchPayloadReason,
    dispatchQuotaBaselineMode,
  });
  setGauge("campaign_v2_mailbox_due_dispatch_account_baseline_count", dispatchAccountBaselineCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    dispatchPayloadReason,
    dispatchQuotaBaselineMode,
  });
  setGauge("campaign_v2_mailbox_due_reservation_ready", Number(Boolean(reservationReady)), {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_reservation_duplicate_found", Number(Boolean(reservationDuplicateFound)), {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_reservation_account_cap_remaining", reservationAccountCapRemaining, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_reservation_campaign_cap_remaining", reservationCampaignCapRemaining, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_reservation_inflight_active", reservationInflightActive, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_reservation_inflight_max", reservationInflightMax, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
    reservationReason,
  });
  setGauge("campaign_v2_mailbox_due_last_candidate_count", candidateCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  setGauge("campaign_v2_mailbox_due_last_eligible_candidate_count", eligibleCandidateCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  setGauge("campaign_v2_mailbox_due_last_ready_lead_count", readyLeadCount, {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  setGauge("campaign_v2_mailbox_due_last_seen_at", Date.now(), {
    workspaceId,
    mailboxId,
    selectedCampaignId,
    action,
    reason,
  });
  for (const [candidateReason, count] of Object.entries(candidateReasonCounts || {})) {
    incrementCounter(
      "campaign_v2_mailbox_due_candidate_reason_total",
      Number(count || 0),
      {
        action,
        reason,
        candidateReason,
      }
    );
  }
  if (candidateDurationMs > 0) {
    observeHistogram("campaign_v2_mailbox_due_candidate_duration_ms", candidateDurationMs, {
      workspaceId,
      mailboxId,
      selectedCampaignId,
      action,
      reason,
    });
  }
  if (dispatchPayloadDurationMs > 0) {
    observeHistogram("campaign_v2_mailbox_due_dispatch_payload_duration_ms", dispatchPayloadDurationMs, {
      workspaceId,
      mailboxId,
      selectedCampaignId,
      action,
      reason,
      dispatchPayloadReason,
    });
  }
  if (reservationDurationMs > 0) {
    observeHistogram("campaign_v2_mailbox_due_reservation_duration_ms", reservationDurationMs, {
      workspaceId,
      mailboxId,
      selectedCampaignId,
      action,
      reason,
      reservationReason,
    });
  }
  if (durationMs > 0) {
    observeHistogram("campaign_v2_mailbox_due_turn_duration_ms", durationMs, {
      workspaceId,
      mailboxId,
      selectedCampaignId,
      action,
      reason,
    });
  }
}

export function recordMailboxDueClaim({
  claimed = 0,
  batchSize = 0,
  source = "mailbox_due_worker",
} = {}) {
  incrementCounter("campaign_v2_mailbox_due_claims_total", claimed, { source });
  setGauge("campaign_v2_mailbox_due_last_claimed", claimed, { source });
  setGauge("campaign_v2_mailbox_due_batch_size", batchSize, { source });
}

export function recordMailboxDueSendResult({
  enqueued = false,
  reason = "unknown",
  scope = "none",
  workspaceId = "unknown",
  mailboxId = "unknown",
  campaignId = "unknown",
  provider = "unknown",
  sendEnabled = false,
  sendAllowed = false,
  retryAfterMs = 0,
  durationMs = 0,
  releaseFailureCount = 0,
} = {}) {
  incrementCounter("campaign_v2_mailbox_due_send_results_total", 1, {
    enqueued: String(Boolean(enqueued)),
    reason,
    scope,
    provider,
    sendEnabled: String(Boolean(sendEnabled)),
    sendAllowed: String(Boolean(sendAllowed)),
  });
  setGauge("campaign_v2_mailbox_due_last_send_enqueued", Number(Boolean(enqueued)), {
    workspaceId,
    mailboxId,
    campaignId,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_due_last_send_retry_after_ms", retryAfterMs, {
    workspaceId,
    mailboxId,
    campaignId,
    reason,
    provider,
  });
  if (releaseFailureCount > 0) {
    incrementCounter("campaign_v2_mailbox_due_release_failures_total", releaseFailureCount, {
      workspaceId,
      mailboxId,
      campaignId,
      reason,
      provider,
    });
  }
  if (durationMs > 0) {
    observeHistogram("campaign_v2_mailbox_due_send_duration_ms", durationMs, {
      workspaceId,
      mailboxId,
      campaignId,
      reason,
      provider,
    });
  }
}

export function recordAutoscalerEvaluation({
  currentCount = 0,
  targetCount = 0,
  min = 0,
  max = 0,
  scaleOutLag = 0,
  scaleInLag = 0,
  pollMs = 0,
  lag = {},
} = {}) {
  setGauge("campaign_v2_pipeline_autoscaler_current_count", currentCount, {});
  setGauge("campaign_v2_pipeline_autoscaler_target_count", targetCount, {});
  setGauge("campaign_v2_pipeline_autoscaler_min", min, {});
  setGauge("campaign_v2_pipeline_autoscaler_max", max, {});
  setGauge("campaign_v2_pipeline_autoscaler_scale_out_lag", scaleOutLag, {});
  setGauge("campaign_v2_pipeline_autoscaler_scale_in_lag", scaleInLag, {});
  setGauge("campaign_v2_pipeline_autoscaler_poll_ms", pollMs, {});
  setGauge("campaign_v2_pipeline_queue_ingest_lag", Number(lag?.ingestLag || 0), {});
  setGauge("campaign_v2_pipeline_queue_prepare_lag", Number(lag?.prepareLag || 0), {});
  setGauge("campaign_v2_pipeline_queue_send_lag", Number(lag?.sendLag || 0), {});
  setGauge("campaign_v2_pipeline_queue_finalize_lag", Number(lag?.finalizeLag || 0), {});
}

export function recordAccountFairnessDecision({
  action = "accepted",
  reason = "selected",
  workspaceId = "unknown",
  campaignId = "unknown",
  accountId = "unknown",
  selectedCampaignId = "unknown",
  windowKey = "unknown",
  competingCampaignCount = 0,
} = {}) {
  incrementCounter("campaign_v2_account_fairness_decisions_total", 1, {
    action,
    reason,
  });
  setGauge("campaign_v2_account_fairness_last_competing_campaign_count", competingCampaignCount, {
    workspaceId,
    campaignId,
    accountId,
    selectedCampaignId,
    windowKey,
    action,
    reason,
  });
  setGauge("campaign_v2_account_fairness_last_seen", Date.now(), {
    workspaceId,
    campaignId,
    accountId,
    selectedCampaignId,
    windowKey,
    action,
    reason,
  });
}

export function recordCampaignMailboxQuarantineEvent({
  action = "observed",
  source = "campaign_selection",
  reason = "unknown",
  workspaceId = "unknown",
  campaignId = "unknown",
  accountId = "unknown",
  provider = "unknown",
  active = true,
  leadCount = 0,
  quarantinedUntil = null,
} = {}) {
  incrementCounter("campaign_v2_mailbox_quarantine_events_total", 1, {
    action,
    source,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_quarantine_active", Number(Boolean(active)), {
    workspaceId,
    campaignId,
    accountId,
    source,
    reason,
    provider,
  });
  setGauge("campaign_v2_mailbox_quarantine_blocked_lead_count", Number(leadCount || 0), {
    workspaceId,
    campaignId,
    accountId,
    source,
    reason,
    provider,
  });
  if (quarantinedUntil) {
    const ts =
      quarantinedUntil instanceof Date
        ? quarantinedUntil.getTime()
        : new Date(quarantinedUntil).getTime();
    if (Number.isFinite(ts)) {
      setGauge("campaign_v2_mailbox_quarantine_until_ts", ts, {
        workspaceId,
        campaignId,
        accountId,
        source,
        reason,
        provider,
      });
    }
  }
}

export function recordCampaignMailboxPoolIsolationEvent({
  action = "observed",
  source = "campaign_selection",
  reason = "unknown",
  workspaceId = "unknown",
  campaignId = "unknown",
  accountId = "unknown",
  provider = "unknown",
  domain = "unknown",
  active = true,
  isolatedMailboxCount = 0,
  totalMailboxCount = 0,
} = {}) {
  incrementCounter("campaign_v2_mailbox_pool_isolation_events_total", 1, {
    action,
    source,
    reason,
    provider,
    domain,
  });
  setGauge("campaign_v2_mailbox_pool_isolation_active", Number(Boolean(active)), {
    workspaceId,
    campaignId,
    accountId,
    source,
    reason,
    provider,
    domain,
  });
  setGauge(
    "campaign_v2_mailbox_pool_isolation_isolated_mailbox_count",
    Number(isolatedMailboxCount || 0),
    {
      workspaceId,
      campaignId,
      accountId,
      source,
      reason,
      provider,
      domain,
    }
  );
  setGauge(
    "campaign_v2_mailbox_pool_isolation_total_mailbox_count",
    Number(totalMailboxCount || 0),
    {
      workspaceId,
      campaignId,
      accountId,
      source,
      reason,
      provider,
      domain,
    }
  );
}

export function recordCampaignLeadRecoverySweep({
  action = "completed",
  source = "scheduler",
  scannedCount = 0,
  recoveredCount = 0,
  deferredCount = 0,
  skippedCount = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_lead_recovery_sweeps_total", 1, {
    action,
    source,
  });
  incrementCounter("campaign_v2_lead_recovery_scanned_total", Number(scannedCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_lead_recovery_recovered_total", Number(recoveredCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_lead_recovery_deferred_total", Number(deferredCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_lead_recovery_skipped_total", Number(skippedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_recovery_last_scanned", Number(scannedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_recovery_last_recovered", Number(recoveredCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_recovery_last_deferred", Number(deferredCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_recovery_last_skipped", Number(skippedCount || 0), {
    action,
    source,
  });
  if (durationMs > 0) {
    observeHistogram("campaign_v2_lead_recovery_duration_ms", durationMs, {
      action,
      source,
    });
  }
}

export function recordCampaignLeadRecoveryEvent({
  action = "observed",
  source = "unknown",
  reason = "unknown",
  recoveryState = "unknown",
  workspaceId = "unknown",
  campaignId = "unknown",
  leadId = "unknown",
  accountId = "unknown",
  temporary = null,
  recoveryEligibleAt = null,
} = {}) {
  incrementCounter("campaign_v2_lead_recovery_events_total", 1, {
    action,
    source,
    reason,
    recoveryState,
    temporary:
      typeof temporary === "boolean"
        ? temporary
          ? "true"
          : "false"
        : "unknown",
  });
  setGauge("campaign_v2_lead_recovery_last_seen", Date.now(), {
    workspaceId,
    campaignId,
    leadId,
    accountId,
    action,
    source,
    reason,
    recoveryState,
  });
  if (recoveryEligibleAt) {
    const ts =
      recoveryEligibleAt instanceof Date
        ? recoveryEligibleAt.getTime()
        : new Date(recoveryEligibleAt).getTime();
    if (Number.isFinite(ts)) {
      setGauge("campaign_v2_lead_recovery_eligible_at_ts", ts, {
        workspaceId,
        campaignId,
        leadId,
        accountId,
        action,
        source,
        reason,
        recoveryState,
      });
    }
  }
}

export function recordCampaignLeadReconciliationSweep({
  action = "completed",
  source = "scheduler",
  scannedCount = 0,
  reconciledCount = 0,
  releasedCount = 0,
  deferredCount = 0,
  escalatedCount = 0,
  skippedCount = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_lead_reconciliation_sweeps_total", 1, {
    action,
    source,
  });
  incrementCounter(
    "campaign_v2_lead_reconciliation_scanned_total",
    Number(scannedCount || 0),
    { action, source }
  );
  incrementCounter(
    "campaign_v2_lead_reconciliation_reconciled_total",
    Number(reconciledCount || 0),
    { action, source }
  );
  incrementCounter(
    "campaign_v2_lead_reconciliation_released_total",
    Number(releasedCount || 0),
    { action, source }
  );
  incrementCounter(
    "campaign_v2_lead_reconciliation_deferred_total",
    Number(deferredCount || 0),
    { action, source }
  );
  incrementCounter(
    "campaign_v2_lead_reconciliation_escalated_total",
    Number(escalatedCount || 0),
    { action, source }
  );
  incrementCounter(
    "campaign_v2_lead_reconciliation_skipped_total",
    Number(skippedCount || 0),
    { action, source }
  );
  setGauge("campaign_v2_lead_reconciliation_last_scanned", Number(scannedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_reconciliation_last_reconciled", Number(reconciledCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_reconciliation_last_released", Number(releasedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_reconciliation_last_deferred", Number(deferredCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_reconciliation_last_escalated", Number(escalatedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_lead_reconciliation_last_skipped", Number(skippedCount || 0), {
    action,
    source,
  });
  if (durationMs > 0) {
    observeHistogram("campaign_v2_lead_reconciliation_duration_ms", durationMs, {
      action,
      source,
    });
  }
}

export function recordCampaignRecoverySweep({
  action = "completed",
  source = "scheduler",
  scannedCount = 0,
  recoveredCount = 0,
  degradedCount = 0,
  skippedCount = 0,
  durationMs = 0,
} = {}) {
  incrementCounter("campaign_v2_campaign_recovery_sweeps_total", 1, {
    action,
    source,
  });
  incrementCounter("campaign_v2_campaign_recovery_scanned_total", Number(scannedCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_campaign_recovery_recovered_total", Number(recoveredCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_campaign_recovery_degraded_total", Number(degradedCount || 0), {
    action,
    source,
  });
  incrementCounter("campaign_v2_campaign_recovery_skipped_total", Number(skippedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_campaign_recovery_last_scanned", Number(scannedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_campaign_recovery_last_recovered", Number(recoveredCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_campaign_recovery_last_degraded", Number(degradedCount || 0), {
    action,
    source,
  });
  setGauge("campaign_v2_campaign_recovery_last_skipped", Number(skippedCount || 0), {
    action,
    source,
  });
  if (durationMs > 0) {
    observeHistogram("campaign_v2_campaign_recovery_duration_ms", durationMs, {
      action,
      source,
    });
  }
}

export function recordCampaignRecoveryStateEvent({
  action = "observed",
  source = "scheduler",
  workspaceId = "unknown",
  campaignId = "unknown",
  status = "unknown",
  availableAccountCount = 0,
  totalAccountCount = 0,
} = {}) {
  incrementCounter("campaign_v2_campaign_recovery_events_total", 1, {
    action,
    source,
    status,
  });
  setGauge("campaign_v2_campaign_recovery_last_seen", Date.now(), {
    workspaceId,
    campaignId,
    action,
    source,
    status,
  });
  setGauge("campaign_v2_campaign_recovery_available_accounts", Number(availableAccountCount || 0), {
    workspaceId,
    campaignId,
    action,
    source,
    status,
  });
  setGauge("campaign_v2_campaign_recovery_total_accounts", Number(totalAccountCount || 0), {
    workspaceId,
    campaignId,
    action,
    source,
    status,
  });
}

export function recordCampaignDeliverabilityReadinessEvent({
  action = "evaluated",
  source = "launch",
  workspaceId = "unknown",
  campaignId = "unknown",
  verdict = "pass",
  issueCount = 0,
  blockingIssueCount = 0,
  warningCount = 0,
  infoCount = 0,
  countsByCategory = {},
  topIssueCode = "none",
} = {}) {
  incrementCounter("campaign_v2_deliverability_readiness_events_total", 1, {
    action,
    source,
    verdict,
    topIssueCode,
  });
  setGauge("campaign_v2_deliverability_readiness_issue_count", Number(issueCount || 0), {
    workspaceId,
    campaignId,
    action,
    source,
    verdict,
  });
  setGauge(
    "campaign_v2_deliverability_readiness_blocking_issue_count",
    Number(blockingIssueCount || 0),
    {
      workspaceId,
      campaignId,
      action,
      source,
      verdict,
    }
  );
  setGauge("campaign_v2_deliverability_readiness_warning_count", Number(warningCount || 0), {
    workspaceId,
    campaignId,
    action,
    source,
    verdict,
  });
  setGauge("campaign_v2_deliverability_readiness_info_count", Number(infoCount || 0), {
    workspaceId,
    campaignId,
    action,
    source,
    verdict,
  });
  setGauge("campaign_v2_deliverability_readiness_last_seen", Date.now(), {
    workspaceId,
    campaignId,
    action,
    source,
    verdict,
    topIssueCode,
  });

  for (const [category, count] of Object.entries(countsByCategory || {})) {
    setGauge(
      "campaign_v2_deliverability_readiness_category_issue_count",
      Number(count || 0),
      {
        workspaceId,
        campaignId,
        action,
        source,
        verdict,
        category,
      }
    );
  }
}

export function getCampaignOpsMetricsSnapshot() {
  return getRuntimeMetricsSnapshot();
}
