import client from "./intercom-client.js";
import * as tokenService from "../token/token.service.js";
import moment from "moment";
import { Operators } from "intercom-client";
import { intercomLogger } from "../common/utils/logger.js";
import { getUserById, fetchUsersInLast14Days } from "../user/user.service.js";
import { successTierPlans } from "../appsumo/utils/getPlan.js";
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants from "../common/utils/constants.js";
import rollbar from "../common/utils/rollbar.js";
import User from "../user/models/user.model.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { planNames } from "../billing/enum/plan-names.js";
import { getEarlyBirdPlanInfo } from "../billing/enum/EarlyBird-usage.js";
import axios from 'axios';
import fetch from 'node-fetch';
import Account from "../account/models/account.model.js";
import { decreaseTotalAccountsForId, deleteAccountFromEmailEngine } from "../account/account.service.js";

export const createUser = async (data, plan, appSumo = 'N/A') => {
  try {
    const isAppSumoPlan = successTierPlans[plan?.data?.plan_id] || plan?.data?.plan_id
    const { email, name, _id, createdAt, isPartner, partnerAccountId } = data;
    if (isPartner || partnerAccountId) {
      return { success: true }
    }
    const token = tokenService.generateLoginToken(_id);
    const { first, last } = name;
    const intercomUser = {
      external_id: String(_id),
      email,
      name: first + " " + last,
      signed_up_at: createdAt,
      custom_attributes: {
        account_activated: false,
        verification_link: `${process.env.CLIENT_APP_VERIFY_AUTH_URL}?token=${token}`,
        AppSumoPlan: plan && isAppSumoPlan ? (successTierPlans[plan?.data?.plan_id] || appSumo) : appSumo,
        paid: plan ? true : false,
        LifeTimePlan: plan && !isAppSumoPlan ? plan : 'N/A',
        subscription_plan: plan ? undefined : "No Subscription",
        trial_is_on: plan ? false : true,
        trial_days_left: plan ? 0 : 1825,
        email_account_linked: false,
        contacts_added: false,
        sequences_created: false,
        sending_schedule_created: false,
        campaign_reviewed: false,
        campaign_launched: false,
        team_members_invited: false,
        starter_trial_seven_days: false,
        growth_trial_seven_days: false,
        infinity_trial_seven_days: false,
      },
    };
    const response = await createIntercomContact(intercomUser);
    if (!response.ok) {
      throw new Error(`Failed to create user: ${response.statusText}`);
    }
    const user = await response.json();

    const event = {
      eventName: "registered",
      userId: user.id,
      id: user.id,
      email: user.email,
      metadata: plan && isAppSumoPlan ? { appsumo: 'app sumo user registered', } : plan ? { LifeTime: "life time user added" } : {},
      createdAt: Math.round(Date.now() / 1000),
      trial_is_on: plan ? false : true,

    };

    await createIntercomEvent(event, data);
    return { success: true }
  } catch (err) {
    intercomLogger.error(err);
    return { success: false }
  }
};

export const deleteUserFromIntercom = async (email) => {
  try {
    const intercomUser = await client.contacts.search({
      data: {
        query: {
          field: "email",
          operator: Operators.EQUALS,
          value: email,
        },
      },
    });
    if (intercomUser.data.length > 0) {
      await client.contacts.delete({ id: intercomUser.data[0].id });
    }
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
}

export const findUserFromIntercom = async (email) => {
  try {
    const intercomUser = await client.contacts.search({
      data: {
        query: {
          field: "email",
          operator: Operators.EQUALS,
          value: email,
        },
      },
    });
    return intercomUser.data.find((user) => user.email === email);
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
};

export const createIntercomEvent = async (event, user) => {
  try {
    if (!(user?.isPartner || user?.partnerAccountId)){
      return await client.events.create(event);
    }
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
};

export const createIntercomAttribute = async (attribute, user) => {
  try {
    if (!(user?.isPartner || user?.partnerAccountId)){
      await client.contacts.update(attribute);
    }
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
};

export const checkIntercomAvailability = async (email) => {
  try {
    const intercomUser = await client.contacts.search({
      data: {
        query: {
          field: "email",
          operator: Operators.EQUALS,
          value: email,
        },
      },
    });
    return intercomUser;
  } catch (error) {
    // console.error("Error checking Intercom availability:", error);
    rollbar.error("Error checking Intercom availability:", error);
  }
};

export const updateIntercomEmail = async (id, email) => {
  try {
    const response = await client.contacts.update({
      id: id,
      email: email
    });

    return response;
  } catch (error) {
    throw error;
  }
};

export const updateIntercomTrailAttribute = async () => {
  await pingSite24x7('updateIntercomTrailAttribute', Constants.CRON_START);
  try {
    const usersInLast14Days = await fetchUsersInLast14Days();

    for (const user of usersInLast14Days) {
      const email = user.email;
      const intercomUser = await checkIntercomAvailability(email);

      if (!(intercomUser?.data[0]?.custom_attributes?.subscription_plan) && !(user?.isPartner || user?.partnerAccountId)) {
        if (intercomUser.data.length > 0) {

          // Calculate pending trial days
          const createdDate = moment(user.createdAt);
          const currentDays = moment();
          const pendingTrialDays = Math.max(
            0,
            14 - currentDays.diff(createdDate, "days")
          );

          // Update Intercom contact with pending trial days
          const response = await client.contacts.update({
            id: intercomUser.data[0].id,
            customAttributes: {
              trial_days_left: pendingTrialDays,
            },
          });

        } else {
          // console.log(`User with email ${email} not found in Intercom.`);
          rollbar.error(`User with email ${email} not found in Intercom.`);
        }
      }
    }

    // Optionally, you can return or do something else with the processed users
    await pingSite24x7('updateIntercomTrailAttribute', Constants.CRON_END);
    return usersInLast14Days;
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
};

export const UpdateIntercomEvent = async (user, event, value) => {
  try {
    const userData = await getUserById(user);
    const intercomUser = await client.contacts.search({
      data: {
        query: {
          field: "email",
          operator: Operators.EQUALS,
          value: userData.email,
        },
      },
    });

    const createEventdata = {
      eventName: event,
      email: userData.email,
      metadata: {},
      createdAt: Math.round(Date.now() / 1000),
    };
    await createIntercomEvent(createEventdata, userData);

    let EventValue;
    const incomingAttributes = intercomUser.data[0].custom_attributes;
    if (incomingAttributes.hasOwnProperty(event)) {
      EventValue = incomingAttributes[event] + 1;
    } else {
      EventValue = value ? value : 1;
    }
    const response = await client.contacts.update({
      id: intercomUser.data[0].id,
      customAttributes: {
        [event]: EventValue,
      },
    });
    return response;
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
};

export const updateIntercomUsers = async (userId = null, refunded = null) => {
  const ACCESS_TOKEN = process.env.INTERCOM_TOKEN;
  try {
    const users = userId
      ? await User.find({ _id: userId })
      : await User.find();

    for (const user of users) {
      const email = user.email;
      const intercomUser = await checkIntercomAvailability(email);
      console.log('email', email);
      const data = await calculateWorkspacesAndPaidStatus(user);
      const values = {
        Customer_Id: data?.customer_id,
        MultiWorkspaces: data.formattedWorkspaces,
        paid: data.paid,
        trial_is_on: data.paid === true ? false : true,
        successaiUserID: user._id,
        Workspace_Accounts: data.formattedAccountsWorkspaces,
        Total_Connected_Accounts: data.totalAccounts,
        Refunded: refunded || data?.refund ? true : false,
      };

      if (data.paid === true) {
        values.trial_days_left = 0;
      } else {
        values.trial_days_left = data?.trial_days_left;
      }

      if (intercomUser.data.length > 0 && !(user?.isPartner || user?.partnerAccountId)) {
        const intercomId = intercomUser.data[0].id;
        const response = await fetch(`https://api.intercom.io/contacts/${intercomId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Intercom-Version': '2.11',
            Authorization: `Bearer ${ACCESS_TOKEN}`,
          },
          body: JSON.stringify({
            external_id: String(user?._id),
            custom_attributes: values,
          }),
        });

        if (!response.ok) {
          throw new Error(`Failed to update Intercom user: ${response.statusText}`);
        }

        const responseData = await response.json();
        console.log('Successfully Updated');
      }
    }
  } catch (err) {
    console.error('Failed to update Intercom users:', err);
  }
};



const calculateWorkspacesAndPaidStatus = async (user) => {
  const workspacesData = [];
  let paid = false;
  let refund = false;
  const workspaceAccounts = [];
  let totalAccounts = 0;
  let customer_id = '';
  let trial_days_left = 0;

  const workspaces = await WorkSpace.find({ createdBy: user._id });

  for (const workspace of workspaces) {
    const workspacePlan = await WorkspacePlan.findOne({ workspace: workspace._id });

    if (workspacePlan) {
      let planName = 'Free Plan';

      const sendingWarmupPlanId = workspacePlan.subscription?.sendingWarmup?.planId;
      if (sendingWarmupPlanId != null) {
        planName = planNames[sendingWarmupPlanId] ?? 'Free Plan';
      }

      if (planName === 'Free Plan') {
        const earlybirdId = workspacePlan.EarlyBidDetails?.planId;
        if (earlybirdId != null) {
          const ePlan = getEarlyBirdPlanInfo(earlybirdId);
          planName = ePlan?.name ?? 'Free Plan';
        } else if (workspace?.assignedPlan != null) {
          planName = `Appsumo ${workspace.assignedPlan}`;
        }
      }

      const trialDays = calculateTrialDaysFromExpiry(workspacePlan?.freeTrialExpiresAt);
      if (trialDays > trial_days_left) {
        trial_days_left = trialDays;
      }

      paid = paid || planName !== 'Free Plan'; // Simplified logic
      refund = workspace?.isEarlyBirdDealRefund ?? workspace?.isAppSumoRefund ?? false;
      customer_id = workspacePlan?.stripeCustomerId;

      totalAccounts += workspace.totalAccounts;
      workspaceAccounts.push(`${workspace.name} - ${workspace.totalAccounts}`)
      workspacesData.push(`${workspace.name} - ${planName}`);
    }
  }

  const formattedWorkspaces = workspacesData.join("  ||  ");
  const formattedAccountsWorkspaces = workspaceAccounts.join("  ||  ");
  return { formattedWorkspaces, paid, formattedAccountsWorkspaces, totalAccounts, refund, customer_id, trial_days_left };
}



const calculateTrialDays = (user) => {
  const createdDate = moment(user.createdAt);
  const currentDays = moment();
  const pendingTrialDays = Math.max(
    0,
    14 - currentDays.diff(createdDate, "days")
  );

  return pendingTrialDays;
}


const calculateTrialDaysFromExpiry = (expiryDate) => {
  const now = moment();
  const expiry = moment(expiryDate);

  const remainingDays = Math.max(0, expiry.diff(now, "days"));

  return remainingDays;
};




export const fetchAndDeleteContacts = async () => {
  let url = 'https://api.intercom.io/contacts?per_page=10';

  const ACCESS_TOKEN = process.env.INTERCOM_TOKEN;
  while (url) {
    try {
      const resp = await axios.get(url, {
        headers: {
          'Intercom-Version': '2.10',
          Authorization: `Bearer ${ACCESS_TOKEN}`,
        },
      });

      const data = resp?.data;
      for (const contact of data?.data) {
        if (contact?.email) {
          const userExists = await User.findOne({ email: contact?.email });

          if (!userExists) {
            console.log(`Deleting contact with email: ${contact?.email}`);

            await axios.delete(`https://api.intercom.io/contacts/${contact?.id}`, {
              headers: {
                'Intercom-Version': '2.10',
                Authorization: `Bearer ${ACCESS_TOKEN}`,
              },
            });
          } else {
            console.log(`User with email: ${contact?.email} exists, skipping.`);
          }
        } else {
          console.log(`Contact with id ${contact?.id} has no email, skipping.`);
        }
      }

      if (!data?.pages?.next) {
        url = null;
        break;
      }

      url = `https://api.intercom.io/contacts?starting_after=${data?.pages?.next?.starting_after}&per_page=10`;
    } catch (error) {
      console.error('Error processing contacts:', error?.response?.data || error?.message);
      break;
    }
  }

  console.log('Completed processing contacts.');
};

export const getOnboardingAttributes = async (user) => {
  try {
    //this code should be added
    const userData = await getUserById(user);
    if (userData?.isPartner || userData?.partnerAccountId){
      return {}
    }
    const intercomUser = await client.contacts.search({
      data: {
        query: {
          field: "email",
          operator: Operators.EQUALS,
          value: userData.email,
        },
      },
    });
    const customAttributes = intercomUser?.data?.[0]?.custom_attributes ?? {}
    return customAttributes;
  } catch (err) {
    intercomLogger.error(err);
    throw err;
  }
}

export const deleteUnusedAccounts = async () => {
  const oneMonthAgo = moment().subtract(1, 'months').toDate();
  const users = await User.find({ lastLogin: { $lt: oneMonthAgo } }).then((results) => results.map((res) => res?._id));

  const workspaces = await WorkSpace.find({ createdBy: { $in: users } });

  for (const workspace of workspaces) {
    const workspacePlan = await WorkspacePlan.findOne({ workspace: workspace?._id });

    if (!workspacePlan) {
      console.warn(`Workspace plan not found for workspace: ${workspace._id}`);
      continue;
    }


    const sendingWarmupPlanId = workspacePlan?.subscription?.sendingWarmup?.planId;
    const earlybirdId = workspacePlan?.EarlyBidDetails?.planId;
    if (sendingWarmupPlanId != null || earlybirdId != null || workspace?.assignedPlan != null) {
      console.info(`Skipping workspace ${workspace?._id} as it's not on the Free Plan.`);
      continue;
    }


    const accounts = await Account.find({ workspaceId: workspace?._id }).populate('connectionWith');

    for (const account of accounts) {
      const { _id, emailEngineAccountId, connectionWith } = account;

      if (!emailEngineAccountId || !connectionWith) {
        console.warn(`Skipping account ${_id} due to missing emailEngineAccountId or connectionWith.`);
        continue;
      }

      try {
        const deletedAccount = await deleteAccountFromEmailEngine(emailEngineAccountId, connectionWith);
        if (!deletedAccount?.data?.deleted) {
          throw new Error('failed');
        }
      } catch (error) {
        console.error(`Failed to delete account from email engine: ${_id}`, error);
        continue;
      }

      await Account.updateOne(
        { _id },
        {
          $set: {
            status: AccountStatus.Paused,
            'warmup.status': WarmupStatus.Paused,
            emailEngineAccountId: null,
          },
        },
      );

      await decreaseTotalAccountsForId(connectionWith);
      console.info('Account status updated successfully:', _id);
    }
  }
};

const createIntercomContact = async (intercomUser) => {
  const response = await fetch('https://api.intercom.io/contacts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Intercom-Version': '2.13',
      Authorization: `Bearer ${process.env.INTERCOM_TOKEN}`
    },
    body: JSON.stringify(intercomUser),
  });

  return response;
}

export const createMissingUsersOnIntercom = async () => {
  console.log('inside the script')

  try {
    const users = await User.find();

    for (const user of users) {
      if (!user.email) continue;

      try {
        const intercomUser = await checkIntercomAvailability(user.email);
        console.log(intercomUser?.data.length)
        if (intercomUser?.data?.length === 0) {
          const intercomResponse = await createUser(user, null);
          if (intercomResponse?.success) {
            console.log(`success! User created ${user.email} `)
          }
        }
      } catch (err) {
        console.error(`Error checking user ${user.email} in Intercom:`, err?.response?.data || err?.message);
      }
    }

  } catch (err) {
    console.error('Error fetching users from database:', err?.message);
  }
};
