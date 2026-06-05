import emailValidator from "email-validator";

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

export function validatePipelineRecipientEmail(value) {
  const email = normalizeEmail(value);
  if (!email) {
    return {
      valid: false,
      email: null,
      reason: "Recipient email is missing",
    };
  }

  if (/\s/.test(email)) {
    return {
      valid: false,
      email,
      reason: "Recipient email contains whitespace",
    };
  }

  const parts = email.split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      valid: false,
      email,
      reason: "Recipient email must include a valid local part and domain",
    };
  }

  const [localPart, domain] = parts;
  if (
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    localPart.includes("..") ||
    domain.includes("..")
  ) {
    return {
      valid: false,
      email,
      reason: "Recipient email contains invalid dot placement",
    };
  }

  if (!emailValidator.validate(email)) {
    return {
      valid: false,
      email,
      reason: "Recipient email has invalid syntax",
    };
  }

  return {
    valid: true,
    email,
    reason: null,
  };
}
