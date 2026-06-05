import handleIncomingWebhook from '../common/utils/handleIncomingWebhook.js';
import EventOptions from './enum/webhook-inegration.enum.js';
import Event from './models/Intergration-webhook.model.js';
import { getCampaignEvent } from '../campaigns/campaign.service.js';
import Campaign from '../campaigns/models/campaign.model.js';

const handleWebhook = async (label, campaignEmail) => {
  const campaign = await Campaign.findById(campaignEmail?.campaign_id, 'workspaceId name createdBy').lean();
  if (!campaign) {
    throw new Error('Campaign not found');
  }

  const events = await Event.find({
    campaignId: { $in: [campaignEmail?.campaign_id, "all"] },
    workspaceId: campaign.workspaceId,
    eventType: {
      $in: [
        EventOptions?.Interested,
        EventOptions?.NotInterested,
        EventOptions?.Neutral,
        EventOptions?.Booked,
        EventOptions?.Closed,
        EventOptions?.MeetingCompleteNotClosed,
        EventOptions?.OutOFOFFice,
        EventOptions?.WrongPerson,
        EventOptions?.Unsubscribe
      ]
    }
  }).lean();

  const eventTypeMap = {
    "lead": EventOptions?.Neutral,
    "interested": EventOptions?.Interested,
    "meeting booked": EventOptions?.Booked,
    "meeting completed": EventOptions?.MeetingCompleteNotClosed,
    "closed": EventOptions?.Closed,
    "out of office": EventOptions?.OutOFOFFice,
    "wrong person": EventOptions?.WrongPerson,
    "not interested": EventOptions?.NotInterested,
    "other": EventOptions?.Neutral,
    "unsubscribed": EventOptions?.Unsubscribe
  };

  const eventMap = events.reduce((acc, event) => {
    acc[event.eventType] = event;
    return acc;
  }, {});

  const normalizedLabelName = label.name?.trim().toLowerCase();
  let eventType = eventTypeMap[normalizedLabelName];

  if (!eventType && label.type) {
    const typeBasedMapping = {
      "positive": EventOptions?.Interested,
      "negative": EventOptions?.NotInterested,
      "neutral": EventOptions?.Neutral
    };
    eventType = typeBasedMapping[label.type];
  }

  if (eventType && eventMap[eventType]) {
    const campaignEventObj = await getCampaignEvent(campaignEmail?.campaign_id, eventType);
    if (campaignEventObj?.campaign) {
      try {
        await handleIncomingWebhook(
          campaignEventObj.campaign, 
          campaignEventObj.event, 
          campaignEmail
        );
      } catch (webhookError) {
        console.error('Webhook failed:', webhookError.message);
      }
    }
  }
};

export default handleWebhook;