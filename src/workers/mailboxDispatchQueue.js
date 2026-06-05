import { Queue } from "bullmq";
import { campaignRedisConfig } from "./campaignQueue.js";

const MAILBOX_DISPATCH_QUEUE_NAME = "campaignMailboxDispatchQueue";

export function isMailboxDispatchShadowQueueEnabled() {
  return (process.env.MAILBOX_DISPATCH_SHADOW_QUEUE_ENABLED || "false").toLowerCase() === "true";
}

export function isMailboxFirstExecutionEnabled() {
  return (process.env.MAILBOX_FIRST_EXECUTION_ENABLED || "false").toLowerCase() === "true";
}

export const mailboxDispatchQueue = new Queue(
  MAILBOX_DISPATCH_QUEUE_NAME,
  campaignRedisConfig
);

export function getMailboxDispatchJobOptions(overrides = {}) {
  return {
    removeOnComplete: true,
    removeOnFail: 100,
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 1000,
    },
    ...overrides,
  };
}

export async function enqueueMailboxDispatchShadow(payload, options = {}) {
  return mailboxDispatchQueue.add(
    "campaign_mailbox_dispatch_shadow",
    payload,
    getMailboxDispatchJobOptions(options)
  );
}

export async function enqueueMailboxDispatchJob(payload, options = {}) {
  return mailboxDispatchQueue.add(
    payload?.shadow ? "campaign_mailbox_dispatch_shadow" : "campaign_mailbox_dispatch",
    payload,
    getMailboxDispatchJobOptions(options)
  );
}
