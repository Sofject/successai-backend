import jsdom from "jsdom";
import { cleanImageUrlsInBody } from "../../common/utils/uploadImg.js";
import * as googleService from "../../common/services/google.service.js";
import * as azureService from "../../common/services/azure.service.js";
import Provider from "../../account/enum/provider.enum.js";

const { JSDOM } = jsdom;

const QUILL_SIZE_MAP = {
  "ql-size-small": "0.75em",
  "ql-size-extra-small": "0.65em",
  "ql-size-medium": "1em",
  "ql-size-large": "1.5em",
};

const QUILL_FONT_MAP = {
  "ql-font-arial": "Arial, sans-serif",
  "ql-font-comic-sans": '"Comic Sans MS", cursive, sans-serif',
  "ql-font-courier-new": '"Courier New", monospace',
  "ql-font-georgia": "Georgia, serif",
  "ql-font-helvetica": "Helvetica, Arial, sans-serif",
  "ql-font-lucida": '"Lucida Sans Unicode", "Lucida Grande", sans-serif',
};

const QUILL_ALIGN_MAP = {
  "ql-align-center": "center",
  "ql-align-right": "right",
  "ql-align-justify": "justify",
};

function normalizeAddressValue(value) {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    if (value.address) return value.address;
    if (value.email) return value.email;
  }
  return null;
}

export function normalizeAddressList(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((entry) => {
      if (!entry) return null;
      if (typeof entry === "string") return entry;
      if (entry.address) return entry.address;
      if (entry.email) return entry.email;
      return null;
    })
    .filter(Boolean);
}

export function inlineQuillClassesToStyles(html = "") {
  if (!html || typeof html !== "string") return html;

  try {
    const dom = new JSDOM(`<body>${html}</body>`);
    const { document } = dom.window;

    document.querySelectorAll("[class]").forEach((node) => {
      const styles = [];
      const classes = Array.from(node.classList);

      classes.forEach((cls) => {
        if (QUILL_SIZE_MAP[cls]) {
          styles.push(`font-size: ${QUILL_SIZE_MAP[cls]}`);
          node.classList.remove(cls);
        }
        if (QUILL_FONT_MAP[cls]) {
          styles.push(`font-family: ${QUILL_FONT_MAP[cls]}`);
          node.classList.remove(cls);
        }
        if (QUILL_ALIGN_MAP[cls]) {
          styles.push(`text-align: ${QUILL_ALIGN_MAP[cls]}`);
          node.classList.remove(cls);
        }
      });

      if (styles.length) {
        const existingStyle = node.getAttribute("style");
        const mergedStyle = [existingStyle, ...styles].filter(Boolean).join("; ");
        node.setAttribute("style", mergedStyle);
      }

      if (node.classList.length === 0) {
        node.removeAttribute("class");
      }
    });

    return document.body.innerHTML;
  } catch (error) {
    return html;
  }
}

export function replacePTags(html = "") {
  if (!html || typeof html !== "string") return html;
  return html
    // Empty <p> (blank line the user added) → block div with <br> so height is preserved
    .replace(/<p([^>]*?)(?:\s+style="[^"]*")?>\s*(<br\s*\/?>|&nbsp;)\s*<\/p>/gi, (_, attrs) => {
      const rest = (attrs || "").replace(/\s+style="[^"]*"/i, "").trim();
      return `<div${rest ? " " + rest : ""} style="margin:0;padding:0"><br></div>`;
    })
    // Empty <div> → normalize legacy blank blocks the same way
    .replace(/<div([^>]*?)(?:\s+style="[^"]*")?>\s*(<br\s*\/?>|&nbsp;)\s*<\/div>/gi, (_, attrs) => {
      const rest = (attrs || "").replace(/\s+style="[^"]*"/i, "").trim();
      return `<div${rest ? " " + rest : ""} style="margin:0;padding:0"><br></div>`;
    })
    // Content <p> → <div> with margin reset (prevents Outlook double-spacing)
    .replace(/<p([^>]*?)(?:\s+style="([^"]*)")?>/gi, (_, attrs, existingStyle) => {
      const base = "margin:0;padding:0";
      const style = existingStyle ? `${existingStyle};${base}` : base;
      const rest = (attrs || "").replace(/\s+style="[^"]*"/i, "").trim();
      return `<div${rest ? " " + rest : ""} style="${style}">`;
    })
    .replace(/<\/p>/gi, "</div>");
}

export function convertToPlainText(html = "") {
  let plainText = html.replace(/<\/p>/gi, "\r\n");
  plainText = plainText.replace(
    /<(div|h[1-6]|li|hr|blockquote|pre|table|tbody|thead|tfoot|tr|td|th)[^>]*>/gi,
    "\r\n"
  );
  plainText = plainText.replace(
    /<img[^>]+src=["']cid:embedded-image-(\d+)@nodemailer.com["'][^>]*>/gi,
    "[Image at position $1]"
  );
  plainText = plainText.replace(/<[^>]*>/g, "");
  plainText = plainText
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return plainText.trim();
}

async function downloadImageFromUrl(url) {
  const axios = (await import("axios")).default;
  const response = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 10000,
    headers: { Accept: "image/*" },
  });

  return {
    base64: Buffer.from(response.data, "binary").toString("base64"),
    contentType: response.headers["content-type"] || "image/png",
  };
}

export async function processImagesInBody(body = "") {
  let processedBody = body;
  const attachments = [];
  let imageIndex = 1;

  const base64ImgTagRegex =
    /<img([^>]*?)\s+src\s*=\s*["']?\s*data:\s*image\/(\w+)\s*;\s*base64\s*,\s*([A-Za-z0-9+/=\s]+)\s*["']?([^>]*?)>/gi;
  const base64ImgMatches = [...body.matchAll(base64ImgTagRegex)];

  for (const match of base64ImgMatches) {
    const [fullMatch, beforeSrc, imageType, base64Image, afterSrc] = match;
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    const cleanBase64 = base64Image.replace(/\s+/g, "");

    processedBody = processedBody.replace(
      fullMatch,
      `<img${beforeSrc}src="cid:${cid}"${afterSrc}>`
    );

    attachments.push({
      filename: `image${imageIndex}.${imageType === "jpeg" ? "jpg" : imageType}`,
      content: cleanBase64,
      encoding: "base64",
      cid,
      contentType: `image/${imageType}`,
    });
    imageIndex += 1;
  }

  const base64ImageRegex =
    /\s*data:\s*image\/(\w+)\s*;\s*base64\s*,\s*([A-Za-z0-9+/=\s]+)/gi;
  const base64Matches = [...processedBody.matchAll(base64ImageRegex)];

  for (const match of base64Matches) {
    const [fullMatch, imageType, base64Image] = match;
    const cid = `embedded-image-${imageIndex}@nodemailer.com`;
    const cleanBase64 = base64Image.replace(/\s+/g, "");

    processedBody = processedBody.replace(fullMatch, `cid:${cid}`);
    attachments.push({
      filename: `image${imageIndex}.${imageType === "jpeg" ? "jpg" : imageType}`,
      content: cleanBase64,
      encoding: "base64",
      cid,
      contentType: `image/${imageType}`,
    });
    imageIndex += 1;
  }

  const s3UrlRegex =
    /(https?:\/\/[^\s<>"']*\.s3\.[^\s<>"']*\.amazonaws\.com\/[^\s<>"']*)/gi;
  const urls = [...processedBody.matchAll(s3UrlRegex)].map((match) => match[1]);

  for (const imageUrl of new Set(urls)) {
    try {
      const { base64, contentType } = await downloadImageFromUrl(imageUrl);
      const cid = `embedded-image-${imageIndex}@nodemailer.com`;
      processedBody = processedBody.replace(new RegExp(imageUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), `cid:${cid}`);
      attachments.push({
        filename: `image${imageIndex}.${contentType.includes("jpeg") ? "jpg" : "png"}`,
        content: base64,
        encoding: "base64",
        cid,
        contentType,
      });
      imageIndex += 1;
    } catch (_) {
      // Ignore image download failures and keep original URL in the body.
    }
  }

  return { body: processedBody, attachments };
}

function buildFromHeader(account, emailData = {}) {
  const fromEmail = emailData?.fromEmail || account?.email;
  const name = emailData?.name;
  const senderName =
    typeof emailData?.senderName === "string"
      ? emailData.senderName
      : [name?.first, name?.last].filter(Boolean).join(" ").trim();

  if (senderName) {
    return `${senderName} <${fromEmail}>`;
  }

  return fromEmail;
}

function normalizeReplyTo(replyTo) {
  if (!replyTo) return null;
  if (typeof replyTo === "string") {
    return { address: replyTo, name: "" };
  }

  return {
    address: normalizeAddressValue(replyTo),
    name:
      replyTo?.name ||
      [replyTo?.firstName, replyTo?.lastName].filter(Boolean).join(" ").trim(),
  };
}

export async function buildNormalizedPayload({
  account,
  emailData = {},
  previousMessage = null,
  messageText = "",
}) {
  let body = inlineQuillClassesToStyles(emailData?.body || "");
  body = cleanImageUrlsInBody(body);
  body = replacePTags(body);

  const { body: processedBody, attachments } = await processImagesInBody(body);
  const textBody = convertToPlainText(processedBody);
  const htmlBody = `${processedBody}<!-- campaign-token:${emailData?.unique_id || ""} -->`;

  const listUnsubscribeHeader =
    emailData?.unique_id && process.env.TRACKING_LINK
      ? `<${process.env.TRACKING_LINK}/api/campaigns/track/unsubscribe/${emailData.unique_id}>`
      : null;

  return {
    from: buildFromHeader(account, emailData),
    fromEmail: emailData?.fromEmail || account?.email,
    to: normalizeAddressList(emailData?.to),
    subject: emailData?.subject || "",
    html: htmlBody,
    text: textBody,
    attachments,
    cc: normalizeAddressList(emailData?.cc),
    bcc: normalizeAddressList(emailData?.bcc),
    replyTo: normalizeReplyTo(emailData?.replyTo),
    inReplyTo: emailData?.inReplyTo || null,
    references: previousMessage || null,
    messageId: emailData?.messageId || null,
    uniqueId: emailData?.unique_id || null,
    listUnsubscribe: listUnsubscribeHeader,
    reference:
      messageText
        ? {
            message: messageText,
            action: "reply",
            inline: true,
          }
        : null,
  };
}

export function buildEmailEnginePayload(normalized) {
  const data = {
    to: normalized.to.map((address) => ({ address })),
    subject: normalized.subject,
    text: normalized.text,
    html: normalized.html,
    attachments: normalized.attachments,
    cc: normalized.cc,
    bcc: normalized.bcc,
  };

  if (normalized.replyTo?.address) {
    data.replyTo = [
      {
        name: normalized.replyTo.name || "",
        address: normalized.replyTo.address,
      },
    ];
  }

  if (normalized.reference) {
    data.reference = normalized.reference;
  }

  if (normalized.inReplyTo || normalized.references || normalized.listUnsubscribe) {
    data.headers = {};
    if (normalized.inReplyTo) data.headers["In-Reply-To"] = normalized.inReplyTo;
    if (normalized.references) data.headers["References"] = normalized.references;
    if (normalized.listUnsubscribe) {
      data.headers["List-Unsubscribe"] = normalized.listUnsubscribe;
      data.headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    }
  }

  return data;
}

export async function buildLambdaRequestPayload(account, normalized) {
  const accountConfig = {
    type: account.provider,
    email: account.email,
  };

  if (account.provider === Provider.Google_OAuth) {
    const { accessToken } = await googleService.getTokenByRefreshToken(
      account.googleRefreshToken
    );
    accountConfig.oauth = {
      clientId: process.env.V2_GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: process.env.V2_GOOGLE_OAUTH_CLIENT_SECRET,
      refreshToken: account.googleRefreshToken,
      accessToken,
    };
  } else if (account.provider === Provider.Microsoft_OAuth) {
    const tokenResult = await azureService.getTokenByRefreshToken(
      account.microsoftRefreshToken,
      account
    );
    accountConfig.oauth = {
      clientId: process.env.V2_MICROSOFT_OAUTH_CLIENT_ID,
      clientSecret: process.env.V2_MICROSOFT_OAUTH_CLIENT_SECRET,
      refreshToken: account.microsoftRefreshToken,
      accessToken: tokenResult.accessToken,
    };
  } else {
    accountConfig.smtp = {
      host: account?.smtp?.host,
      port: account?.smtp?.port,
      secure: Number(account?.smtp?.port) === 465,
      username: account?.smtp?.username,
      password: account?.smtp?.password,
    };
  }

  return {
    accountConfig,
    from: normalized.from,
    to: normalized.to[0] || null,
    subject: normalized.subject,
    html: normalized.html,
    text: normalized.text,
    attachments: normalized.attachments,
    headers: normalized.inReplyTo || normalized.references
      ? {
          ...(normalized.inReplyTo ? { "In-Reply-To": normalized.inReplyTo } : {}),
          ...(normalized.references ? { References: normalized.references } : {}),
        }
      : {},
    replyTo: normalized.replyTo?.address
      ? {
          name: normalized.replyTo.name || "",
          address: normalized.replyTo.address,
        }
      : null,
    cc: normalized.cc,
    bcc: normalized.bcc,
    messageId: normalized.messageId,
    inReplyTo: normalized.inReplyTo,
    references: normalized.references,
  };
}

export function buildGraphPayload(normalized) {
  return {
    to: normalized.to[0] || "",
    subject: normalized.subject,
    html: normalized.html,
    text: normalized.text,
    cc: normalized.cc,
    bcc: normalized.bcc,
    replyTo: normalized.replyTo?.address
      ? {
          address: normalized.replyTo.address,
          name: normalized.replyTo.name || "",
        }
      : null,
    inReplyTo: normalized.inReplyTo,
    references: normalized.references,
    attachments: normalized.attachments,
    messageId: normalized.messageId,
  };
}

export function buildSmtpMailOptions(normalized) {
  const hasHeaders = normalized.inReplyTo || normalized.references || normalized.listUnsubscribe;
  return {
    from: normalized.from,
    to: normalized.to,
    subject: normalized.subject,
    html: normalized.html,
    text: normalized.text,
    attachments: normalized.attachments,
    cc: normalized.cc,
    bcc: normalized.bcc,
    inReplyTo: normalized.inReplyTo || undefined,
    headers: hasHeaders
      ? {
          ...(normalized.inReplyTo ? { "In-Reply-To": normalized.inReplyTo } : {}),
          ...(normalized.references ? { References: normalized.references } : {}),
          ...(normalized.listUnsubscribe
            ? {
                "List-Unsubscribe": normalized.listUnsubscribe,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }
            : {}),
        }
      : undefined,
    replyTo: normalized.replyTo?.address
      ? {
          name: normalized.replyTo.name || "",
          address: normalized.replyTo.address,
        }
      : undefined,
    messageId: normalized.messageId || undefined,
  };
}
