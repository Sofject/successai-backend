import Campaign from "../../campaigns/models/campaign.model.js";
import Account from "../../account/models/account.model.js"
import moment from "moment-timezone";
import CampaignSchedule from "../../campaigns/models/campaign-schedule.model.js";
import { getSequenceStepsByCampaign, populateCampaignSchedule } from "../../campaigns/campaign.service.js";
import WorkSpace from "../../workSpaces/models/workSpace.model.js";
import LeadsCampaign from "../../leads/models/leads-campaign.model.js";
import CampaignSequence from "../../campaigns/models/campaign-sequence.model.js";
import SequenceVariant from "../../campaigns/models/sequence-variant.model.js";
import { SequencesType } from "../../campaigns/enum/campaign-sequences-type.enum.js";
import { updateOnboardingAttributes } from "../../common/utils/intercom.js";
import { cleanImageUrlsInBody, deleteImagesFromS3, uploadImage } from "../../common/utils/uploadImg.js";
import CampaignLog from "../../campaigns/models/campaign-logs.model.js";
import User from "../../user/models/user.model.js";
import jsdom from "jsdom";
const { JSDOM } = jsdom;

export function getCampaignsPaginatedList(query, options) {
  return Campaign.paginate(query, options);
}

export async function getCampaignName(id, workspaceId) {
  const campaign = await Campaign.findOne({ _id: id, workspaceId: workspaceId }).select("name");
  const modifiedCampaign = {
    campaignId: campaign?._id,
    name: campaign?.name,
  };
  return modifiedCampaign;
}

export async function getCampaignStatus(id, workspaceId) {
  const campaign = await Campaign.findOne({ _id: id, workspaceId: workspaceId }).select("status");
  const modifiedCampaign = {
    campaignId: campaign?._id,
    status: campaign?.status,
  };
  return modifiedCampaign;
}

export async function setCampaignName(campaignId, name, workspaceId) {
  try {
    const updatedCampaign = await Campaign.findOneAndUpdate({ _id: campaignId, workspaceId: workspaceId }, { name }, { new: true });

    if (!updatedCampaign) {
      return { status: 'fail', message: 'Campaign not found' };
    }

    return { status: 'success', campaign: updatedCampaign };
  } catch (error) {
    return { status: 'fail', message: "Campaign not found" };
  }
}

export async function getCampaignAccounts(id, workspaceId) {
  const campaign = await Campaign.findOne({ _id: id, workspaceId: workspaceId }).select("options.emailAccounts");
  const emailAccounts = campaign?.options?.emailAccounts
  return emailAccounts;
}

export async function updateCampaignAccount(campaign_id, email, workspaceId) {
  try {
    const updatedEmail = email.trim();

    const account = await Account.findOne({
      email: updatedEmail,
      workspaceId: workspaceId
    });

    if (!account) {
      return { status: 'fail', message: `${updatedEmail} does not exist in this workspace` };
    }

    let update = { $addToSet: { 'options.emailAccounts': updatedEmail } };

    const updatedCampaign = await Campaign.findOneAndUpdate(
      { _id: campaign_id, workspaceId: workspaceId },
      update,
      { new: true }
    );

    if (!updatedCampaign) {
      return { status: 'fail', message: 'Campaign not found' };
    }

    return { status: 'success', campaign: updatedCampaign };
  } catch (error) {
    return { status: 'fail', message: 'Campaign not found' };
  }
}


export async function updateCampaignAccounts(campaign_id, emails, workspaceId, action) {
  try {
    const uniqueEmails = [...new Set(emails.map(email => email.trim()))];
    const validEmails = [];

    for (const email of uniqueEmails) {
      const account = await Account.findOne({
        email: email,
        workspaceId: workspaceId
      });

      if (!account) {
        return { status: 'fail', message: `${email} does not exist in this workspace` };
      }
      validEmails.push(email);
    }

    const campaign = await Campaign.findOne({
      _id: campaign_id,
      workspaceId: workspaceId
    });

    if (!campaign) {
      return { status: 'fail', message: 'Campaign not found' };
    }

    let updatedEmailAccounts = campaign?.options?.emailAccounts || [];

    if (action === 'add') {
      updatedEmailAccounts = [...new Set([...updatedEmailAccounts, ...validEmails])];
    } else if (action === 'remove') {
      updatedEmailAccounts = updatedEmailAccounts.filter(email => !validEmails.includes(email));
    } else {
      return { status: 'fail', message: 'Invalid action. Use "add" or "remove".' };
    }

    const updatedCampaign = await Campaign.findOneAndUpdate(
      { _id: campaign_id, workspaceId: workspaceId },
      { 'options.emailAccounts': updatedEmailAccounts },
      { new: true }
    );

    return { status: 'success', campaign: updatedCampaign };
  } catch (error) {
    return { status: 'fail', message: 'An error occurred while updating the campaign' };
  }
}

export async function campaignUpdate(campaign_id, status, workspaceId) {
  try {

    if (status === "active") {
      const [leads, sequences, campaign] = await Promise.all([
        LeadsCampaign.find({ campaign: campaign_id }),
        CampaignSequence.find({ campaign: campaign_id }),
        Campaign.findOne({ _id: campaign_id })
      ]);

      if (leads.length === 0) {
        return { status: 'fail', message: 'No leads were found for the selected campaign. Please add leads to continue.' };
      }

      if (sequences.length === 0) {
        return { status: 'fail', message: 'No sequences found for the selected campaign. Please add a sequence to proceed.' };
      }

      if (!campaign?.options?.emailAccounts?.length) {
        return { status: 'fail', message: 'No email account associated with this campaign. Please add an email account to proceed.' };
      }

      const emailAccounts = campaign?.options?.emailAccounts;
      const accountStatuses = await Promise.all(
        emailAccounts.map(async (email) => {
          const account = await Account.findOne({ email: email });
          return account?.status;
        })
      );

      const allNotConnected = accountStatuses.every(status => status !== 'connected');
      if (allNotConnected) {
        return { status: 'fail', message: 'All email accounts must be connected to proceed with this campaign.' };
      }
    }

    const updatedCampaign = await Campaign.findOneAndUpdate(
      { _id: campaign_id, workspaceId: workspaceId },
      {
        status: status,
        errorMsg: "",
        isLaunched: true,
      },
      { new: true }
    );

    if (!updatedCampaign) {
      return { status: 'fail', message: 'Campaign not found' };
    }

    return { status: 'success', campaign: updatedCampaign };
  } catch (error) {
    return { status: 'fail', message: 'Campaign not found' };
  }
}

export async function updateSchedule(campaign_id, start_date, end_date, schedules, workspaceId) {
  try {
    const [firstSchedule] = schedules;
    const { name, days, timezone, timing } = firstSchedule;
    const { from, to } = timing;
    const campaign = await Campaign.findOne({ _id: campaign_id, workspaceId: workspaceId });

    const validTimezones = moment.tz.names();
    if (!validTimezones.includes(timezone)) {
      return { status: 'fail', message: 'Invalid timezone' };
    };

    if (start_date) {
      const start = validateDate(start_date, 'start date');
      if (start?.status === 'fail') {
        return start;
      }
    }
    if (end_date) {
      const end = validateDate(end_date, 'end date');
      if (end.status === 'fail') {
        return end;
      }
      if (moment(end_date, 'MM-DD-YYYY').isBefore(moment(start_date, 'MM-DD-YYYY'))) {
        return { status: 'fail', returnStatus: 400, message: 'End date cannot be less than start date.' };
      }
    }

    const startDate = moment.tz(start_date, timezone).toDate();
    const endDate = moment.tz(end_date, timezone).toDate();

    const newSchedule = {
      name,
      from: moment(from, "HH:mm").format("hh:mm A"),
      to: moment(to, "HH:mm").format("hh:mm A"),
      timezone: timezone + " (GMT" + moment.tz(timezone).format("Z") + ")",
      sun: days["7"] || false,
      mon: days["1"] || false,
      tue: days["2"] || false,
      wed: days["3"] || false,
      thu: days["4"] || false,
      fri: days["5"] || false,
      sat: days["6"] || false,
      campaign: campaign_id,
      isDefault: true,
      createdBy: campaign?.createdBy
    };

    await CampaignSchedule.deleteMany({ campaign: campaign_id });

    let updatedCampaign;
    if (start_date && end_date) {
      updatedCampaign = await Campaign.findOneAndUpdate(
        { _id: campaign_id, workspaceId: workspaceId },
        {
          startDate: startDate,
          endDate: endDate,
          isCampaignTimezone: true
        },
        { new: true }
      );

      if (!updatedCampaign) {
        return { status: 'fail', message: 'Campaign not found' };
      }
    } else {
      updatedCampaign = await Campaign.findOneAndUpdate(
        { _id: campaign_id, workspaceId: workspaceId },
        { isCampaignTimezone: true },
        { new: true }
      );

      if (!updatedCampaign) {
        return { status: 'fail', message: 'Campaign not found' };
      }
    }
    const schedule = await CampaignSchedule.create(newSchedule);

    if (!schedule) {
      return { status: 'fail', message: 'Schedule not found' };
    }

    await populateCampaignSchedule(updatedCampaign);
    
    return { status: 'success', campaign: updatedCampaign };
  } catch (error) {
    console.log(`error`, error)
    return { status: 'fail', message: 'An error occurred', error };
  }
}

export async function createCampaign(name, timezone, workspaceId) {
  const lowercaseName = name.toLowerCase();

  try {

    const validTimezones = moment.tz.names();
    if (!validTimezones.includes(timezone)) {
      return { status: 'fail', message: 'Invalid timezone' };
    };

    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const userCampaigns = await Campaign.find({ workspaceId: workspaceId });
    const duplicateCampaign = userCampaigns.find(campaign => campaign.name.toLowerCase() === lowercaseName);
    if (duplicateCampaign) {
      return { status: 'fail', message: 'Campaign name already exists' };
    }

    const options = {
      emailAccounts: [],
      dailyMaxLimit: "20",
      stopOnReply: true,
      stopOnAutoReply: true,
      trackOpen: true,
      trackClickedLink: false,
      textOnly: false,
    };

    const startDate = moment.tz(new Date(), timezone).startOf("day").toDate();
    const endDate = moment.tz(new Date(), timezone).add(1, "days").endOf("day").toDate();

    const campaign = await Campaign.create({
      name,
      options,
      createdBy: workspace?.createdBy,
      startDate,
      endDate,
      workspaceId: workspace?._id,
      isCampaignTimezone: true,
    });

    await createSchedule(
      {
        name: "Default",
        isDefault: true,
        from: "9:00 AM",
        to: "6:00 PM",
        timezone: `${timezone} (GMT${moment.tz(timezone).format("Z")})`,
      },
      campaign,
      workspace?.createdBy
    );

    await populateCampaignSchedule(campaign);

    return { status: 'success', campaign };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export async function createCampaignSequences(campaign, body, subject, type, workspaceId, waitDays = 1) {
  try {

    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const validWaitDays = waitDays && !isNaN(waitDays) && waitDays > 0 ? parseInt(waitDays) : 1;

    const lastStep = await CampaignSequence
      .findOne({ campaign })
      .sort({ step: -1 })
      .select('step')
      .lean();

    const step = (lastStep?.step || 0) + 1;

    const sequenceIds = await CampaignSequence.find({ campaign }, { _id: 1 }).lean();
    const ids = sequenceIds.map(doc => doc._id);

    let data = {
      body,
      subject,
      type
    };

    if (type === SequencesType.LINKEDIN_CONNECT || subject === "LINKEDIN INVITE") {
      const existingVariant = await SequenceVariant.findOne({
        sequenceId: { $in: ids },
        $or: [
          { type: SequencesType.LINKEDIN_CONNECT },
          { subject: "LINKEDIN INVITE" }
        ]
      }).lean();

      if (existingVariant) {
        return { status: 'fail', message: 'A LinkedIn Invitation connection step has already been added to this campaign.' };
      }
    } else if (type === SequencesType.LINKEDIN_MESSAGE || subject === "LINKEDIN MESSAGE") {
      const campaignData = await Campaign.findById(campaign).select('options');
      if (campaignData?.options?.sendMessageImmediately) {
        const existingVariant = await SequenceVariant.findOne({
          sequenceId: { $in: ids },
          $or: [
            { type: SequencesType.LINKEDIN_MESSAGE },
            { subject: "LINKEDIN MESSAGE" }
          ]
        }).lean();
        if (!existingVariant) {
          data.sendMessageImmediately = true;
        }
      }
    }

    const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;

    const authUser = await User.findById(workspace?.createdBy)
      .select('email isPartner partnerAccountId')
      .lean();

    (async () => {
      try {
        const isPartnerUser = authUser?.isPartner || authUser?.partnerAccountId
        await updateOnboardingAttributes(authUser?.email, 'sequences_created', true, isPartnerUser);
      } catch (error) {
        return { status: 'fail', message: error.message };
      }
    })();

    const sequence = await CampaignSequence.create({ step, waitDays: validWaitDays, campaign, createdBy: workspace?.createdBy });
    if (sequence) {
      const name = 'A';
      const matches = [...body.matchAll(base64ImageRegex)]; // Fixed: Spread the iterator

      if (matches.length > 0) {
        const updatedBody = await uploadImage(matches, body);
        data.body = updatedBody;
      }

      await SequenceVariant.create({
        ...data,
        sequenceId: sequence._id, // Fixed: Use sequence._id instead of sequence object
        name
      });
    }

    const response = {
      step,
      sequence,
      campaign
    };

    await createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: `Step ${sequence.step} has been successfully created.`
    });

    return { status: 'success', message: "Sequence created successfully.", response };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export async function createVariant(sequenceId, body, subject, type, workspaceId) {
  try {

    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const base64ImageRegex = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/g;
    const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

    const sequence = await CampaignSequence.findById({ _id: sequenceId });
    if (!sequence) {
      return { status: 'fail', message: `Sequence with ID ${sequenceId} not found.` };
    }

    let data = {
      body,
      subject,
      type
    };

    const matches = [...body.matchAll(base64ImageRegex)];
    if (matches.length > 0) {
      const updatedBody = await uploadImage(matches, body);
      data.body = updatedBody;
    }

    // Normalize any S3 image URLs in the body before saving
    if (data?.body) {
      data.body = cleanImageUrlsInBody(data.body);
    }

    const existingVariantsCount = await SequenceVariant.countDocuments({ sequenceId });
    const variantLabel = alphabetLabels[existingVariantsCount % 26];

    const variant = await SequenceVariant.create({
      ...data,
      sequenceId,
      name: variantLabel,
    });

    await createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: `Step ${sequence.step} sequence, variant ${variantLabel} added.`
    });

    return {
      status: 'success',
      message: 'Variant created successfully',
      data: {
        sequence,
        variant,
        variantLabel
      }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export async function createCampaignLog({ campaignId, logMessage }) {
  const log = new CampaignLog({ campaignId, logMessage });
  await log.save();
  return log;
}

export async function updateSequence(workspaceId, sequenceId, waitDays) {
  try {
    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const oldSequence = await CampaignSequence.findById(sequenceId);
    if (!oldSequence) {
      return { status: 'fail', message: 'Sequence not found' };
    }

    const validWaitDays = waitDays && !isNaN(waitDays) && waitDays > 0
      ? parseInt(waitDays)
      : oldSequence.waitDays;

    const update = { waitDays: validWaitDays };

    const newSequence = await CampaignSequence.findByIdAndUpdate(sequenceId, update, {
      new: true,
    });

    if (!newSequence) {
      return { status: 'fail', message: 'Failed to update sequence' };
    }

    let logMessage = `Step ${newSequence.step} sequence updated.`;
    if (oldSequence.waitDays !== newSequence.waitDays) {
      logMessage += ` waitDays changed from ${oldSequence.waitDays} to ${newSequence.waitDays}.`;
    }

    await createCampaignLog({
      campaignId: oldSequence.campaign,
      logMessage,
    });

    return {
      status: 'success',
      message: 'Sequence updated successfully',
      data: newSequence
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export async function deleteSequence(workspaceId, sequenceId) {
  try {

    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const sequence = await CampaignSequence.findByIdAndDelete(sequenceId);

    if (!sequence) {
      return { status: 'fail', message: 'Sequence not found' };
    }

    const sequenceVariants = await SequenceVariant.find({ sequenceId: sequenceId });

    const bodies = sequenceVariants.map(variant => variant.body);

    const imgSrcs = extractImageSrcsFromMultipleBodies(bodies);

    await deleteImagesFromS3(imgSrcs);

    await SequenceVariant.deleteMany({ sequenceId: sequenceId });

    await CampaignSequence.updateMany(
      {
        step: { $gt: sequence.step },
        campaign: sequence.campaign,
      },
      {
        $inc: { step: -1 },
      }
    );

    // Fetch updated campaign steps
    const campaignSteps = await getSequenceStepsByCampaign(sequence.campaign);

    // Check if deleted sequence was a LinkedIn message step
    const deletedMessageVariant = sequenceVariants.find(
      (v) => v.type === SequencesType.LINKEDIN_MESSAGE
    );

    if (deletedMessageVariant && deletedMessageVariant.sendMessageImmediately) {
      // Find next message step (sorted by createdAt)
      const messageVariants = campaignSteps
        .flatMap((step) =>
          step.variants.filter(
            (v) =>
              v.type === SequencesType.LINKEDIN_MESSAGE &&
              ["LINKEDIN MESSAGE"].includes(v.subject)
          )
        )
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

      if (messageVariants.length > 0) {
        // First one in the sorted list is now the "next" message
        const nextMessage = messageVariants[0];

        await SequenceVariant.updateOne(
          { _id: new mongoose.Types.ObjectId(nextMessage._id) },
          { $set: { sendMessageImmediately: true } }
        );
      } else {
        // No message step exists anymore -> set campaign flag to false
        await Campaign.updateOne(
          { _id: new mongoose.Types.ObjectId(sequence.campaign) },
          { $set: { "options.sendMessageImmediately": false } }
        );

        var warningMSG = "No LinkedIn message steps left. 'Send Message Immediately' option disabled for this campaign.";
      }
    }

    return {
      status: 'success',
      message: 'Sequence deleted successfully',
      data: { sequence, warningMSG: warningMSG ?? "" }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export async function deleteVariant(variantId, workspaceId) {
  try {

    const workspace = await WorkSpace.findById({ _id: workspaceId });
    if (!workspace) {
      return { status: 'fail', message: 'Workspace not found' };
    }

    const { body: bodyWithImages, name: variantName } = await SequenceVariant.findById({ _id: variantId });
    const imagesToBeDeleted = extractImageSrcs(bodyWithImages);
    await deleteImagesFromS3(imagesToBeDeleted);

    const variant = await SequenceVariant.findByIdAndDelete({ _id: variantId });
    if (!variant) {
      return { status: 'fail', message: 'Variant not found' };
    }

    const { sequenceId } = variant;
    const variants = await SequenceVariant.find({ sequenceId }).sort({ name: 1 });
    const alphabetLabels = [...Array(26)].map((_, i) => String.fromCharCode(65 + i));

    const updatePromises = variants.map((v, i) =>
      SequenceVariant.updateOne({ _id: v?._id }, { name: alphabetLabels[i] })
    );
    await Promise.all(updatePromises);

    const sequence = await CampaignSequence.findById({ _id: variant?.sequenceId });

    await createCampaignLog({
      campaignId: sequence.campaign,
      logMessage: `Step ${sequence.step} sequence, variant ${variantName} deleted.`,
    });

    return {
      status: 'success',
      message: 'Variant deleted successfully',
      data: { sequence }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

export function createSchedule(data, campaign, user) {
  return CampaignSchedule.create({
    ...data,
    campaign,
    createdBy: user,
  });
}

function validateDate(date, label) {
  if (!moment(date, 'MM-DD-YYYY', true).isValid()) {
    return { status: 'fail', returnStatus: 400, message: `Invalid ${label} format. Expected format is MM-DD-YYYY.` };
  }
  return { status: 'success' };
}

function extractImageSrcs(body = '') {
  if (typeof body !== 'string') return [];
  const dom = new JSDOM(body);
  const images = [...dom.window.document.querySelectorAll('img')];
  return [...new Set(images.map(img => img.src).filter(Boolean))];
}

function extractImageSrcsFromMultipleBodies(bodies = []) {
  if (!Array.isArray(bodies)) return [];
  const srcs = bodies.flatMap(body => extractImageSrcs(body));
  return [...new Set(srcs)];
}
