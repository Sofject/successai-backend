import { parseGmailMessageToEmailEngineFormat } from "./gmail-reply-parser.js";

describe("gmail reply parser", () => {
  it("extracts RFC message headers needed for campaign reply matching", () => {
    const html = '<div>Hello there</div>';
    const plain = "Hello there";
    const message = {
      id: "gmail-internal-id-123",
      threadId: "gmail-thread-456",
      labelIds: ["INBOX"],
      payload: {
        headers: [
          { name: "Subject", value: "Re: Checking in" },
          { name: "From", value: '"Prospect" <prospect@example.com>' },
          { name: "To", value: '"Sender" <sender@success.ai>' },
          { name: "Cc", value: '"Manager" <manager@example.com>' },
          { name: "Message-ID", value: "<reply-message@example.com>" },
          { name: "In-Reply-To", value: "<original-message@example.com>" },
          {
            name: "References",
            value: "<root-message@example.com> <original-message@example.com>",
          },
        ],
        parts: [
          {
            mimeType: "text/plain",
            body: {
              data: Buffer.from(plain, "utf-8")
                .toString("base64")
                .replace(/\+/g, "-")
                .replace(/\//g, "_"),
            },
          },
          {
            mimeType: "text/html",
            body: {
              data: Buffer.from(html, "utf-8")
                .toString("base64")
                .replace(/\+/g, "-")
                .replace(/\//g, "_"),
            },
          },
        ],
      },
    };

    const parsed = parseGmailMessageToEmailEngineFormat(message);

    expect(parsed).toMatchObject({
      messageId: "<reply-message@example.com>",
      providerMessageId: "gmail-internal-id-123",
      threadId: "gmail-thread-456",
      inReplyTo: "<original-message@example.com>",
      references: ["<root-message@example.com>", "<original-message@example.com>"],
      subject: "Re: Checking in",
      from: {
        name: "Prospect",
        address: "prospect@example.com",
      },
      to: [
        {
          name: "Sender",
          address: "sender@success.ai",
        },
      ],
    });
    expect(parsed.cc).toEqual([
      {
        name: "Manager",
        address: "manager@example.com",
      },
    ]);
    expect(parsed.text.plain).toBe(plain);
    expect(parsed.text.html).toBe(html);
    expect(parsed.messageSpecialUse).toBe("\\Inbox");
  });
});
