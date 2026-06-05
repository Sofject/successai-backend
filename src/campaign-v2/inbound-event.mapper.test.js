import { buildStableInboundEventId, mapInboundEvent } from "./inbound-event.mapper.js";

describe("inbound-event.mapper", () => {
  it("builds deterministic eventId for same source/event/payload", () => {
    const payload = {
      message: { messageId: "m-123", publishTime: "2026-02-26T10:00:00.000Z" },
      data: { messageId: "inner-1" },
    };

    const id1 = buildStableInboundEventId({
      source: "google_pubsub",
      eventType: "reply",
      rawPayload: payload,
    });
    const id2 = buildStableInboundEventId({
      source: "google_pubsub",
      eventType: "reply",
      rawPayload: payload,
    });

    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[a-f0-9]{40}$/);
  });

  it("changes eventId when source changes", () => {
    const rawPayload = { messageId: "same-message" };
    const idPubSub = buildStableInboundEventId({
      source: "google_pubsub",
      eventType: "reply",
      rawPayload,
    });
    const idGraph = buildStableInboundEventId({
      source: "outlook_graph",
      eventType: "reply",
      rawPayload,
    });

    expect(idPubSub).not.toBe(idGraph);
  });

  it("builds distinct eventIds for different outlook graph messages", () => {
    const payloadA = {
      value: [
        {
          clientState: "account-1",
          resource: "users('me')/messages('graph-message-123')",
          changeType: "created",
          subscriptionId: "sub-1",
        },
      ],
    };
    const payloadB = {
      value: [
        {
          clientState: "account-1",
          resource: "users('me')/messages('graph-message-456')",
          changeType: "created",
          subscriptionId: "sub-1",
        },
      ],
    };

    const idA = buildStableInboundEventId({
      source: "outlook_graph",
      eventType: "reply",
      rawPayload: payloadA,
    });
    const idB = buildStableInboundEventId({
      source: "outlook_graph",
      eventType: "reply",
      rawPayload: payloadB,
    });

    expect(idA).not.toBe(idB);
  });

  it("maps inbound event with normalized meta fields", () => {
    const now = new Date("2026-02-26T12:34:56.000Z");
    const event = mapInboundEvent({
      source: "email_engine",
      eventType: "sending_status",
      rawPayload: { data: { messageId: "abc" } },
      headers: {
        "x-request-id": "req-1",
        "user-agent": "jest-agent",
      },
      query: { x: "1" },
      now,
    });

    expect(event.source).toBe("email_engine");
    expect(event.eventType).toBe("sending_status");
    expect(event.receivedAt).toBe("2026-02-26T12:34:56.000Z");
    expect(event.payload).toEqual({ data: { messageId: "abc" } });
    expect(event.meta).toEqual({
      requestId: "req-1",
      userAgent: "jest-agent",
      query: { x: "1" },
    });
    expect(event.canonical.provider).toBe("smtp");
    expect(event.canonical.primaryMessageId).toBe("abc");
    expect(event.eventId).toMatch(/^[a-f0-9]{40}$/);
  });

  it("falls back safely for invalid payload/query", () => {
    const event = mapInboundEvent({
      source: "google_pubsub",
      eventType: "reply",
      rawPayload: null,
      headers: {},
      query: null,
    });

    expect(event.payload).toEqual({});
    expect(event.meta.query).toEqual({});
    expect(event.meta.requestId).toBeNull();
  });

  it("maps canonical fields for google pubsub payload", () => {
    const encodedData = Buffer.from(
      JSON.stringify({
        emailAddress: "Rahul@Success.ai",
        historyId: "987654321",
      })
    ).toString("base64");

    const event = mapInboundEvent({
      source: "google_pubsub",
      eventType: "reply",
      rawPayload: {
        message: {
          messageId: "pubsub-msg-1",
          publishTime: "2026-02-26T10:00:00.000Z",
          data: encodedData,
        },
        subscription: "projects/x/subscriptions/y",
      },
    });

    expect(event.canonical).toEqual({
      primaryMessageId: "pubsub-msg-1",
      providerMessageId: "pubsub-msg-1",
      providerThreadId: null,
      accountHintEmail: "rahul@success.ai",
      accountHintId: null,
      historyId: "987654321",
      eventTimestamp: "2026-02-26T10:00:00.000Z",
      provider: "google",
      sourceDetails: {
        subscription: "projects/x/subscriptions/y",
      },
    });
  });

  it("maps canonical fields for outlook graph payload", () => {
    const event = mapInboundEvent({
      source: "outlook_graph",
      eventType: "reply",
      rawPayload: {
        value: [
          {
            clientState: "account-1",
            resource: "users('me')/messages('graph-message-123')",
            changeType: "created",
            subscriptionId: "sub-1",
          },
        ],
      },
    });

    expect(event.canonical.primaryMessageId).toBe("graph-message-123");
    expect(event.canonical.providerMessageId).toBe("graph-message-123");
    expect(event.canonical.accountHintId).toBe("account-1");
    expect(event.canonical.provider).toBe("microsoft");
    expect(event.canonical.sourceDetails).toEqual({
      notificationCount: 1,
      subscriptionId: "sub-1",
      changeType: "created",
    });
  });
});
