function decodeGmailBody(data = "") {
  if (!data) return "";
  const normalized = String(data).replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf-8");
}

function parseAddressList(headerValue = "") {
  if (!headerValue) return [];
  return headerValue
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = entry.match(/(?:^|")([^"]*)"?\s*<([^>]+)>|([^\s<]+@[^\s>]+)/);
      const name = match ? (match[1] || "").trim() : "";
      const address = match ? (match[2] || match[3] || "").trim() : entry.trim();
      return { name, address };
    })
    .filter((entry) => entry.address);
}

function extractMessageIdList(value = "") {
  if (!value) return [];
  const matches = String(value).match(/<[^>]+>/g);
  if (matches?.length) {
    return matches.map((item) => item.trim()).filter(Boolean);
  }
  const single = String(value).trim();
  return single ? [single] : [];
}

export function parseGmailMessageToEmailEngineFormat(messageData = {}) {
  const payload = messageData?.payload || {};
  const headerList = Array.isArray(payload?.headers) ? payload.headers : [];
  const headers = {};
  headerList.forEach((header) => {
    if (header?.name) {
      headers[String(header.name).toLowerCase()] = header.value;
    }
  });

  const fromHeader = headers["from"] || "";
  const fromList = parseAddressList(fromHeader);
  const fromPrimary = fromList[0] || { name: "", address: fromHeader.trim() };
  const toList = parseAddressList(headers["to"] || "");
  const ccList = parseAddressList(headers["cc"] || "");
  const bccList = parseAddressList(headers["bcc"] || "");

  let bodyText = "";
  let bodyHtml = "";

  const getBody = (part) => {
    if (part?.body?.data) {
      const content = decodeGmailBody(part.body.data);
      if (part.mimeType === "text/plain") {
        bodyText = content;
      } else if (part.mimeType === "text/html") {
        bodyHtml = content;
      }
    }

    if (Array.isArray(part?.parts)) {
      for (const child of part.parts) {
        if (child.mimeType === "text/plain" && child.body?.data) {
          bodyText = decodeGmailBody(child.body.data);
        }
        if (child.mimeType === "text/html" && child.body?.data) {
          bodyHtml = decodeGmailBody(child.body.data);
        }
        if (Array.isArray(child.parts) && child.parts.length > 0) {
          getBody(child);
        }
      }
    }
  };

  getBody(payload);

  const labelIds = Array.isArray(messageData?.labelIds) ? messageData.labelIds : [];
  const isSent = labelIds.includes("SENT");
  const isInbox = labelIds.includes("INBOX");
  const subject = headers["subject"] || "";
  const bodyLower = (bodyText + bodyHtml).toLowerCase();
  const autoReplyPatterns = [
    /automatic reply/i,
    /auto-reply/i,
    /out of office/i,
    /away from/i,
    /vacation/i,
    /automat/i,
  ];
  const isAutoReply = autoReplyPatterns.some((pattern) =>
    pattern.test(subject) || pattern.test(bodyLower)
  );
  const internetMessageId = headers["message-id"] || messageData.id;

  return {
    messageId: internetMessageId,
    providerMessageId: messageData.id || null,
    threadId: messageData.threadId || null,
    subject,
    from: {
      name: fromPrimary.name,
      address: fromPrimary.address,
    },
    to: toList,
    text: {
      plain: bodyText,
      html: bodyHtml,
      id: messageData.threadId || null,
    },
    messageSpecialUse: isSent ? "\\Sent" : isInbox ? "\\Inbox" : "",
    isAutoReply,
    cc: ccList.length > 0 ? ccList : undefined,
    bcc: bccList.length > 0 ? bccList : undefined,
    inReplyTo: headers["in-reply-to"] || null,
    references: extractMessageIdList(headers["references"]),
    date: headers["date"] || new Date().toISOString(),
    // Include headers for bounce detection
    headers,
  };
}
