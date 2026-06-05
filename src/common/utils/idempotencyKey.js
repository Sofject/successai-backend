import crypto from "crypto";

function toId(value) {
  if (value == null || value === "") return "";
  if (typeof value === "string") return value;
  if (value?.toString) return value.toString();
  return String(value);
}

function normalizeChannel(channel) {
  const normalized = String(channel || "email").trim().toLowerCase();
  return normalized || "email";
}

function normalizeAccountScope(accountScope) {
  const normalized = toId(accountScope).trim();
  return normalized || "auto";
}

export function buildDeterministicIdempotencySource({
  workspaceId,
  campaignId,
  leadId,
  sequenceId,
  sequenceStep,
  channel,
  accountScope,
} = {}) {
  return [
    toId(workspaceId),
    toId(campaignId),
    toId(leadId),
    toId(sequenceId),
    String(Number(sequenceStep || 0)),
    normalizeChannel(channel),
    normalizeAccountScope(accountScope),
  ].join("|");
}

export function buildDeterministicIdempotencyKey(parts = {}) {
  const raw = buildDeterministicIdempotencySource(parts);
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function isSha256Hex(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

