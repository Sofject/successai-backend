import axios from "axios";
import LeadsSearch from "./models/leads-search.model.js";
import LeadsCampaign from "./models/leads-campaign.model.js";
import LeadsList from "./models/leads-list.model.js";
import SearchType from "./enum/search-type.enum.js";
import HttpErrors from "http-errors";
import {LeadFind , ExcludeIndustries} from "./enum/lead-find.enum.js";
import LeadStatus from "./enum/lead-status.enum.js";
import * as billingService from "../billing/billing.service.js";
import * as campaignService from "../campaigns/campaign.service.js";
import { flatObject } from "../common/utils/utils.js";
import * as uniboxService from "../unibox/unibox.service.js";
import * as utils from "../common/utils/utils.js";
import mongoose, { Types } from "mongoose";
import List from "../lists/models/list.model.js";
import { createList } from "../lists/list.service.js";
import Campaign from "../campaigns/models/campaign.model.js";
import CampaignStatus from "../campaigns/enum/campaign-status.enum.js";
import LeadsUsage from "./models/lead-usage.model.js";
import LeadSaved from "./models/leads.saved.model.js";
import CompanySaved from "./models/company-saved.js";
import LeadCampaignSaved from "./models/leads.saved.campaign.model.js";
import BulkJobChunk from "./models/bulk-job-chunk.model.js";
import {
  buildChunkQueuePayload,
  createBulkJobChunk,
  isChunkModeEnabledForJobType,
  rollbackPreparedChunkDispatch,
  summarizeParentChunks,
} from "./services/bulk-job-orchestrator.service.js";
import { resetLeadForFreshCampaignInsert } from "./services/campaign-lead-reset.service.js";
import * as warmupService from "../warmup/warmup.service.js";
import { normalizeDomain } from "../common/services/blocklist.service.js";
import _ from "lodash";
import RocketReachApiUsage from "../../src/user/models/rocketReach-api-usage.model.js";
import { cacheLeadLookupQueue, csvLeadLookupQueue, campaignsLeadLookupQueue, campaignLeadVerificationLookupQueue, useCSVBouncerQueue, workerquery, workerquerycampaign, workercompanyquery, successAIPollingQueue } from "../workers/leadQueues.js";
import {
  CAMPAIGN_IMPORT_QUEUE,
  COMPANY_EXPORT_QUEUE,
  LEAD_EXPORT_QUEUE,
} from "../workers/leadQueueNames.js";
import { createRequest, updateRequest } from "../monitor/monitor.service.js";
import { PromisePool } from "@supercharge/promise-pool";
import { pingSite24x7 } from "../common/utils/cronMonitorSite24x7.js";
import Constants from "../common/utils/constants.js";
import rollbar from "../common/utils/rollbar.js";
import logger from "../common/utils/logger.js";
import { getWorkerKey, disableApolloKeyfor30min } from "./apolloKeyManager.js";
import {
  getFilterWorkerKey,
  filterDisableApolloKeyfor30min,
} from "./filterApolloKeyManager.js";
import EventOptions from "../integration/enum/webhook-inegration.enum.js";
import CampaignEmail from "../campaigns/models/campaign-email.model.js";
import Event from "../integration/models/Intergration-webhook.model.js";
import handleIncomingWebhook from "../common/utils/handleIncomingWebhook.js";
import { getRandomProxy } from "../common/services/proxy.service.js";
import WorkSpace from "../workSpaces/models/workSpace.model.js";
import { stringify, parse } from 'flatted';
import Person from "./models/apollo-keys-cache.model.js";
import moment from "moment-timezone";
import leadfinderRedisConnection from './leadFinderRedisClient.js';
import WorkspacePlan from "../billing/models/workspace-plan.model.js";
import { fetchLeadDataByEmailIdFromCenteralDataBase } from "../integration/zapier/service.js";
import CampaignEmailLabel from "../campaigns/models/campaign-email-label.model.js";
import Account from "../account/models/account.model.js";
import { query } from "express";
import { countryVariants } from "./filterConfig.js";
import BatchCsvData from "./csvData.model.js";
import ComapnyBatchCsvData from "./companyCsvData.model.js";
import crypto from "crypto";
import User from "../user/models/user.model.js";
import { updateOnboardingAttributes } from '../common/utils/intercom.js';
import { fetchSearchDataFromCenteralDataBase, fetchCompanyDataFromCenteralDataBase, fetchMultipleLeadsByIdAndEmail, fetchLeadByIdAndEmail, fetchCompanyDetails, fetchSuggestions, getLeadsCountByIntentTopic } from "./helper/elasticSearch.js";
import { checkAlreadyExist } from "./helper/checkDuplicateLeads.js";
import { filterLeadData, filterLeadDataPhone, filterLeadDataCampaign, filterLeadDataCampaignPhone, fetchLeadDataPhone, fetchLeadData } from "./helper/filterData.js";
import { extractQueryData } from "./helper/dataExtractor.js";
import { deductLeadCreditAdvance, deductLeadCredit, deductVerifiedLeadCredit, checkIfUserHasEnoughLeadCredits } from "./helper/creditDeduction.js";
import {
  canStartLeadCampaignImportImmediately,
  canStartLeadSavedJobImmediately,
  validateEnqueuePayload
} from "../workers/worker.util.js";
import { saveLeadsToList } from "../lists/list.service.js";
import DealpipelineStage from "../dealPipelineAICRM/models/dealpipeline.stage.model.js";
import { getContactByEmail, getUserDetailsByHubspotUserId, updateContactById } from "../integration/hubspot/service.js";
import Integrations from "../integration/models/Integration.model.js";

const createNameFromQuery = (query) =>
  Object.values(query)
    .flat()
    .filter(value => typeof value !== 'object' || value === null) // Filter out objects but keep null
    .slice(0, 3)
    .join(", ");

const cache = new Map();
const REOON_BASE_URL = "https://emailverifier.reoon.com/api/v1";
const REOON_CREATE_BULK_TASK_URL = `${REOON_BASE_URL}/create-bulk-verification-task/`;
const REOON_GET_BULK_RESULT_URL = `${REOON_BASE_URL}/get-result-bulk-verification-task/`;
const SUCCESSAI_POLL_PENDING_THRESHOLD = Number(process.env.SUCCESSAI_POLL_PENDING_THRESHOLD || 10);
const SUCCESSAI_POLL_FAST_DELAY_MS = Number(process.env.SUCCESSAI_POLL_FAST_DELAY_MS || 10 * 1000);
const SUCCESSAI_POLL_SLOW_DELAY_MS = Number(process.env.SUCCESSAI_POLL_SLOW_DELAY_MS || 60 * 1000);

function mapReoonStatusToInternal(status) {
  const normalizedStatus = (status || "").toString().toLowerCase();

  if (normalizedStatus === "safe") return "deliverable";

  if (["catch_all", "inbox_full", "role_account"].includes(normalizedStatus)) {
    return "risky";
  }

  if (["invalid", "disabled", "disposable", "spamtrap"].includes(normalizedStatus)) {
    return "undeliverable";
  }

  return "unknown";
}

function normalizeReoonResults(resultsObj) {
  if (!resultsObj || typeof resultsObj !== "object") return [];

  const uniqueResults = new Map();
  for (const result of Object.values(resultsObj)) {
    const email = normalizeEmail(result?.email);
    if (!email) continue;

    uniqueResults.set(email, {
      email,
      status: mapReoonStatusToInternal(result?.status),
      reason: result?.status || null,
      account: result?.username || null,
      dns: result?.mx_records || null,
      domain: result?.domain || null,
      provider: "reoon",
      score: typeof result?.overall_score === "number" ? result.overall_score : null,
      toxic: Boolean(result?.is_spamtrap),
    });
  }

  return Array.from(uniqueResults.values());
}

async function createReoonBulkTask(emails, taskName) {
  const apiKey = process.env.REOON_API_KEY;
  if (!apiKey) {
    throw new Error("REOON_API_KEY is not configured");
  }

  const payload = {
    key: apiKey,
    emails,
  };

  if (taskName) {
    payload.name = String(taskName).slice(0, 25);
  }

  const response = await axios.post(REOON_CREATE_BULK_TASK_URL, payload, {
    headers: {
      "Content-Type": "application/json",
    },
    timeout: 60000,
  });

  const taskId = response?.data?.task_id;
  if (
    (response?.status === 201 || response?.status === 200) &&
    response?.data?.status === "success" &&
    taskId != null
  ) {
    return String(taskId);
  }

  throw new Error(response?.data?.reason || "Failed to create Reoon bulk verification task");
}

async function getReoonBulkTaskResult(taskId) {
  const apiKey = process.env.REOON_API_KEY;
  if (!apiKey) {
    throw new Error("REOON_API_KEY is not configured");
  }

  const response = await axios.get(REOON_GET_BULK_RESULT_URL, {
    params: {
      key: apiKey,
      task_id: taskId,
      "task-id": taskId,
    },
    timeout: 60000,
  });

  return response?.data || {};
}

function getSuccessAIPollDelay(pendingCount = 0) {
  return pendingCount <= SUCCESSAI_POLL_PENDING_THRESHOLD
    ? SUCCESSAI_POLL_FAST_DELAY_MS
    : SUCCESSAI_POLL_SLOW_DELAY_MS;
}

function validateBulkEnqueuePayloads(queueName, jobs, requiredFields = [], source = "") {
  for (const job of jobs || []) {
    validateEnqueuePayload({
      queueName,
      jobName: job?.name || "unknown",
      data: job?.data || {},
      requiredFields,
      context: { source, mode: "bulk" }
    });
  }
}

async function addValidatedPollingJob(jobName, data, opts, source) {
  const requiredByJob = {
    pollValidation: ["leadSavedId", "workspaceId", "attemptCount"],
    leadExportValidation: ["batchId", "workspaceId", "attemptCount"],
    campaignExportValidation: ["campaignId", "batchId", "workspaceId", "attemptCount"],
  };
  validateEnqueuePayload({
    queueName: "successAIPollingQueue",
    jobName,
    data,
    requiredFields: requiredByJob[jobName] || ["workspaceId", "attemptCount"],
    context: { source, mode: "single" }
  });
  return successAIPollingQueue.add(jobName, data, opts);
}

async function bootstrapInitialBulkChunk({
  parentDoc,
  parentModel,
  jobType,
  queueName,
  requestedCount,
  workspaceId,
  batchId,
  queryHash,
}) {
  if (!parentDoc || !isChunkModeEnabledForJobType(jobType)) {
    return null;
  }

  const chunk = await createBulkJobChunk({
    parentModel,
    parentId: parentDoc._id,
    batchId,
    workspaceId,
    jobType,
    queueName,
    chunkIndex: 0,
    chunkType: "search_page",
    searchAfter: [],
    queryHash,
    requestedCount,
    expectedChunkSize: requestedCount,
  });

  if (!chunk?._id) {
    throw new Error(
      `[BulkChunkBootstrap] Failed to create initial chunk for ${parentModel}:${batchId}`
    );
  }

  const persistedChunk = await BulkJobChunk.findById(chunk._id).lean();
  if (!persistedChunk?._id) {
    throw new Error(
      `[BulkChunkBootstrap] Initial chunk was not persisted for ${parentModel}:${batchId}`
    );
  }

  return chunk;
}

async function handleInitialBulkEnqueueFailure({
  parentDoc,
  parentModel,
  initialChunk,
  error,
  queueName,
  workspaceId,
  batchId,
}) {
  const normalizedError =
    error instanceof Error ? error : new Error(String(error));
  const ParentModel = parentDoc?.constructor;

  logger.error("[BulkInitialEnqueue] Failed to enqueue initial bulk job", {
    parentModel,
    parentId: parentDoc?._id,
    batchId,
    workspaceId,
    queueName,
    chunkId: initialChunk?._id || null,
    error: normalizedError.message,
  });

  try {
    if (initialChunk?._id) {
      await rollbackPreparedChunkDispatch({
        parentModel,
        parentId: parentDoc?._id,
        previousActiveChunkId: null,
        chunkId: initialChunk._id,
      });
    }
  } catch (rollbackError) {
    logger.error("[BulkInitialEnqueue] Failed to roll back initial chunk", {
      parentModel,
      parentId: parentDoc?._id,
      batchId,
      workspaceId,
      queueName,
      chunkId: initialChunk?._id || null,
      error: rollbackError.message,
    });
  }

  if (ParentModel?.findByIdAndUpdate && parentDoc?._id) {
    await ParentModel.findByIdAndUpdate(parentDoc._id, {
      $set: {
        status: "error",
        workerFailure: true,
        errorMessage: normalizedError.message,
        activeChunkId: null,
      },
    });
  }

  throw normalizedError;
}

async function enqueueInitialBulkJob({
  queue,
  queueName,
  jobData,
  requiredFields,
  source,
  parentDoc,
  parentModel,
  initialChunk,
  workspaceId,
  batchId,
}) {
  try {
    validateBulkEnqueuePayloads(
      queueName,
      jobData,
      requiredFields,
      source
    );
    const createdJobs = await queue.addBulk(jobData, { attempts: 1 });
    if (!Array.isArray(createdJobs) || createdJobs.length === 0) {
      throw new Error(`No jobs were created for ${queueName}`);
    }

    const createdJobIds = createdJobs
      .map((job) => job?.id)
      .filter((jobId) => jobId != null)
      .map((jobId) => String(jobId));

    if (createdJobIds.length !== createdJobs.length) {
      throw new Error(`Initial ${queueName} enqueue returned job(s) without ids`);
    }

    const persistedJobs = await Promise.all(
      createdJobIds.map((jobId) => queue.getJob(jobId))
    );
    const missingJobIds = createdJobIds.filter(
      (_, index) => !persistedJobs[index]
    );

    if (missingJobIds.length > 0) {
      throw new Error(
        `Initial ${queueName} enqueue did not persist jobs: ${missingJobIds.join(", ")}`
      );
    }

    logger.info("[BulkInitialEnqueue] Initial bulk job enqueued", {
      parentModel,
      parentId: parentDoc?._id,
      batchId,
      workspaceId,
      queueName,
      chunkId: initialChunk?._id || null,
      jobIds: createdJobIds,
    });

    if (parentDoc?.constructor?.findByIdAndUpdate && parentDoc?._id) {
      await parentDoc.constructor.findByIdAndUpdate(parentDoc._id, {
        $set: {
          status: "inprogress",
          chunkModeEnabled: true,
          chunkStatsVersion: 1,
          activeChunkId: initialChunk?._id || null,
          workerFailure: false,
          errorMessage: "",
        },
      });
    }

    return createdJobs;
  } catch (error) {
    return handleInitialBulkEnqueueFailure({
      parentDoc,
      parentModel,
      initialChunk,
      error,
      queueName,
      workspaceId,
      batchId,
    });
  }
}

export const getWeeklyTimestamp = () => {
  const now = new Date();
  const day = now.getUTCDay();
  const daysUntilMonday = (day === 0) ? 1 : (8 - day);
  const nextMonday = new Date(now.getTime() + daysUntilMonday * 24 * 60 * 60 * 1000);
  nextMonday.setUTCHours(0, 0, 0, 0);
  return nextMonday.getTime();
};

export async function find(data, user, workspace, workerID) {

  if (user?.searchVerification === false) {

    await User.findOneAndUpdate(
      { _id: user?._id },
      { $set: { searchVerification: true } },
      { new: true }
    );

    (async () => {
      try {
        const isPartnerUser = user?.isPartner || user?.partnerAccountId
        await updateOnboardingAttributes(user?.email, "lead_finder_search", true, isPartnerUser);
      } catch (error) {
        console.error('Error updating onboarding attributes:', error);
      }
    })();
  }

  const apolloApiKey = "acsudbn2rg782r";
  const url = "https://api.apollo.io/v1/mixed_people/search";
  const apiKey = apolloApiKey;
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-cache",
    api_key: apiKey,
  };

  data.page = data.start;
  data.per_page = data.page_size;
  data.api_key = apiKey;
  data.order_by = "score";
  const cacheKey = JSON.stringify(data);

  // if (data.query.current_title) {
  //   data.query.current_title = data.query.current_title.map(
  //     (title) => `'${title}'`
  //   );
  // }

  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }
  let matchedSkills = [];
  let unmatchedSkills = [];

  if (data?.query?.skills) {
    const skillsResult = utils.processSkills(data.query.skills);
    matchedSkills = skillsResult?.matchedSkills;
    unmatchedSkills = skillsResult?.unmatchedSkills;
  }

  const excludeIndustries = ExcludeIndustries
  const qKeywordsValue = Array.isArray(data?.query?.name) && data.query.name.length > 0
    ? data.query.name.join(" ")
    : null;

  const qKeywordsLinkedInUrlValue =
    data?.query?.linkedin && data.query.linkedin.length > 0 ? data.query.linkedin : null;
  const qKeywordsExcludeLinkedInUrlValue =
    data?.query?.exclude_linkedin && data.query.exclude_linkedin.length > 0 ? data.query.exclude_linkedin : null;

  const qCompanyLinkedInUrlValue =
    data?.query?.company_linkedin && data.query.company_linkedin.length > 0 ? data.query.company_linkedin : null;
  const qExcludeCompanyLinkedInUrlValue =
    data?.query?.exclude_company_linkedin && data.query.exclude_company_linkedin.length > 0 ? data.query.exclude_company_linkedin : null;

  const qCompanyNameValue =
    data?.query?.company_name && data.query.company_name.length > 0 ? data.query.company_name[0] : null;
  const qKeyExcludeKeywords = data?.query?.exclude_skills || null;
  const qKeyCompanyKeywords = data?.query?.company_keywords || null;
  const qKeyExcludeCompanyKeywords = data?.query?.exclude_company_keywords || null;
  const qKeySkillsOperator = data?.query?.skills_operator || 'or'; // 'and' or 'or', default to 'or'

  const qKeyJobTitleValue =
    data?.query?.current_title && data.query.current_title.length > 0
      ? data?.query?.current_title.map((title) => title.replace(/^'+|'+$/g, ""))
      : null;

  // General search processing
  const qGeneralIncludeValue = data?.query?.general_include?.length > 0
    ? data.query.general_include
    : null;

  const qGeneralExcludeValue = data?.query?.general_exclude?.length > 0
    ? data.query.general_exclude
    : null;

  const qGeneralSearchTypes = data?.query?.general_search_types || { name: true, email: true, linkedin: false };

  const qKeyJobSchoolValue =
    data?.query?.school && data.query.school.length > 0
      ? data?.query?.school.map((title) => title.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyJobManagementLevelsValue = data?.query?.management_levels?.map((title) => title.replace(/^'+|'+$/g, "")) || null

  const qKeyJobDepartmentsValue = data?.query?.departments?.map((title) =>
    title
      .replace(/^'+|'+$/g, "")
      .toLowerCase()
      .replace(/[\/\\&\s]+/g, "_")
      .replace(/_+/g, "_")
  ) || null;

  const qKeyIndustryValue =
    data?.query?.industry_name?.filter(
      (industry) => !excludeIndustries.includes(industry)
    ) && data.query.industry_name.length > 0
      ? data.query.industry_name.filter(
        (industry) => !excludeIndustries.includes(industry)
      )
      : [];

  const qKeyDomainValue =
    data?.query?.link && data.query.link.length > 0 ? data.query.link : null;

  const qKeyExcludeDomainValue = data?.query?.exclude_link?.length ? data.query.exclude_link : null;

  const qKeyEmployesValue = data?.query?.company_size || null;

  const qKeyOrganizationIdValue =
    data?.query?.keyword && data?.query?.keyword?.length > 0
      ? data?.query?.keyword
      : null;

  const qKeyOrganizationEmployerIdValue =
    data?.query?.employer && data?.query?.employer?.length > 0
      ? data?.query?.employer
      : null;

  // Company location filter
  const filterLocations = (locationArray) => {
    if (!locationArray || !Array.isArray(locationArray) || locationArray.length === 0) {
      return null;
    }

    const filtered = locationArray.filter(location => location !== "All Locations");
    return filtered.length > 0 ? filtered : null;
  };

  const qKeyCountryValue = filterLocations(data?.query?.geo);
  const qKeyStateValue = filterLocations(data?.query?.oGeo);
  const qKeyCityValue = filterLocations(data?.query?.cGeo);

  // Person location filter
  const qKeyPersonCountryValue = filterLocations(data?.query?.persongeo);
  const qKeyPersonStateValue = filterLocations(data?.query?.personoGeo);
  const qKeyPersonCityValue = filterLocations(data?.query?.personcGeo);

  // Exclude Company location filter
  const qKeyExcludeCountryValue = filterLocations(data?.query?.excludeGeo);
  const qKeyExcludeStateValue = filterLocations(data?.query?.excludeOGeo);
  const qKeyExcludeCityValue = filterLocations(data?.query?.excludeCGeo);

  // Exclude Person location filter
  const qKeyExcludePersonCountryValue = filterLocations(data?.query?.personexcludeGeo);
  const qKeyExcludePersonStateValue = filterLocations(data?.query?.personexcludeOGeo);
  const qKeyExcludePersonCityValue = filterLocations(data?.query?.personexcludeCGeo);

  const qKeyIntentTopicValue =
    data?.query?.intentTopic?.filter((topic) => topic !== "All Topic") &&
      data.query.intentTopic.length > 0
      ? data?.query?.intentTopic?.filter((topic) => topic !== "All Topic")
      : null;

  const qKeyTechnologies = data?.query?.major?.map((title) => title.replace(/^'+|'+$/g, "")) || null

  const qKeyLanguage =
    data?.query?.language && data.query.language.length > 0
      ? data?.query?.language.map((languag) => languag.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyMustLanguages = data?.query?.must_languages?.map((lang) => lang.replace(/^'+|'+$/g, "")) || null;

  const skillsArray = unmatchedSkills;

  const qKeywordsRevenue = data?.query?.revenue?.map((num) => parseFloat(num.trim())) || null;

  const qKeywordsIntentScore =
    data?.query?.intentScore && data.query.intentScore.length > 0
      ? data.query.intentScore
      : null;

  const qKeywordsyearsExperience =
    data?.query?.years_experience && data.query.years_experience.length > 0
      ? data.query.years_experience
      : null;

  const qKeyFundingRange =
    data?.query?.funding_range?.length
      ? data.query.funding_range[0].split(',').map(num => parseFloat(num.trim()))
      : null;

  const qKeyFundingDate =
    data?.query?.funding_date?.length
      ? data.query.funding_date[0].split(',').map(date => date.trim())
      : null;

  const qKeyExcludeJobTitleValue =
    data?.query?.excludeCurrentTitle?.length
      ? data.query.excludeCurrentTitle.map(title => title.replace(/^'+|'+$/g, ""))
      : null;

  const qKeyExcludeIndustryValue =
    data?.query?.excludeIndustryName?.length
      ? data.query.excludeIndustryName
      : null;

  const qKeyHasPhone = data?.query?.phone_exists === "phone exist" ? true : data?.query?.phone_exists === "phone doesn't exist" ? false : null;


  let qKeyIsKnown = data?.query?.isKnown || null;


  if (!qKeyIsKnown && data?.query?._searchLabel && data.query._searchLabel.length > 0) {
    const searchLabel = data.query._searchLabel[0];

    if (searchLabel.includes('Known') || searchLabel.includes('Unknown')) {
      const isKnownType = searchLabel.toLowerCase().includes('unknown') ? 'unknown' : 'known';

      const optionsMatch = searchLabel.match(/\((.*?)\)/);
      let options = ['linkedin', 'phone', 'email'];

      if (optionsMatch) {
        const optionsStr = optionsMatch[1];
        options = optionsStr.split(',').map(opt => opt.trim().toLowerCase());
      }

      qKeyIsKnown = {
        type: isKnownType,
        options: options
      };
    }
  }

  const newData = {
    name: qKeywordsValue,
    states: qKeyStateValue,
    locations: qKeyCountryValue,
    city: qKeyCityValue,
    person_locations: qKeyPersonCountryValue,
    person_states: qKeyPersonStateValue,
    person_city: qKeyPersonCityValue,
    titles: qKeyJobTitleValue,
    management_levels: qKeyJobManagementLevelsValue,
    departments: qKeyJobDepartmentsValue,
    intentScores: qKeywordsIntentScore,
    industries: qKeyIndustryValue,
    technologies: qKeyTechnologies,
    companyName: qCompanyNameValue,
    languages: qKeyLanguage,
    mustLanguages: qKeyMustLanguages,
    linkedInUrl: qKeywordsLinkedInUrlValue,
    excludeLinkedInUrl: qKeywordsExcludeLinkedInUrlValue,
    companyLinkedInUrl: qCompanyLinkedInUrlValue,
    excludeCompanyLinkedInUrl: qExcludeCompanyLinkedInUrlValue,
    intentTopic: qKeyIntentTopicValue,
    company_domains:
      qKeyDomainValue ||
      qKeyOrganizationEmployerIdValue ||
      qKeyOrganizationIdValue,
    exclude_company_domains: qKeyExcludeDomainValue,
    employee_count: qKeyEmployesValue,
    annual_revenue: qKeywordsRevenue,
    total_funding: qKeywordsyearsExperience,
    intent: qKeyJobSchoolValue,
    matchedSkill: matchedSkills,
    keywords: skillsArray,
    exclude_keywords: qKeyExcludeKeywords,
    company_keywords: qKeyCompanyKeywords,
    exclude_company_keywords: qKeyExcludeCompanyKeywords,
    all_results: data?.all_results,
    startFrom: data?.page,
    per_page: data?.per_page || data?.totalSelected,
    funding_range: qKeyFundingRange,
    funding_date: qKeyFundingDate,
    excludeLocations: qKeyExcludeCountryValue,
    excludeCity: qKeyExcludeCityValue,
    excludeTitles: qKeyExcludeJobTitleValue,
    excludeIndustries: qKeyExcludeIndustryValue,
    excludeStates: qKeyExcludeStateValue,
    excludePersonLocations: qKeyExcludePersonCountryValue,
    excludePersonStates: qKeyExcludePersonStateValue,
    excludePersonCity: qKeyExcludePersonCityValue,
    general_include: qGeneralIncludeValue,
    general_exclude: qGeneralExcludeValue,
    general_search_types: qGeneralSearchTypes,
    phone_exists: qKeyHasPhone,
    isKnown: qKeyIsKnown,
  };

  const name = qKeywordsValue;
  const locations = qKeyCountryValue;
  const city = qKeyCityValue;
  const states = qKeyStateValue;
  const person_locations = qKeyPersonCountryValue;
  const person_states = qKeyPersonStateValue;
  const person_city = qKeyPersonCityValue;
  const titles = qKeyJobTitleValue;
  const management_levels = qKeyJobManagementLevelsValue;
  const departments = qKeyJobDepartmentsValue;
  const industries = qKeyIndustryValue;
  const technologies = qKeyTechnologies;
  const languages = qKeyLanguage;
  const must_languages = qKeyMustLanguages;
  const companyName = qCompanyNameValue;
  const linkedInUrl = qKeywordsLinkedInUrlValue;
  const excludeLinkedInUrl = qKeywordsExcludeLinkedInUrlValue;
  const companyLinkedInUrl = qCompanyLinkedInUrlValue;
  const excludeCompanyLinkedInUrl = qExcludeCompanyLinkedInUrlValue;
  const intentTopic = qKeyIntentTopicValue;
  const intentScores = qKeywordsIntentScore;
  const company_domains =
    qKeyDomainValue ||
    qKeyOrganizationEmployerIdValue ||
    qKeyOrganizationIdValue;
  const exclude_company_domains = qKeyExcludeDomainValue;
  const employee_count = qKeyEmployesValue;
  const intent = qKeyJobSchoolValue;
  const annual_revenue = qKeywordsRevenue;
  const total_funding = qKeywordsyearsExperience;
  const matchedSkill = matchedSkills;
  const keywords = skillsArray;
  const exclude_keywords = qKeyExcludeKeywords;
  const company_keywords = qKeyCompanyKeywords;
  const exclude_company_keywords = qKeyExcludeCompanyKeywords;
  const skills_operator = qKeySkillsOperator;
  const all_results = data?.all_results;
  const startFrom = data?.page;
  const per_page = data?.per_page || data?.totalSelected;

  try {
    const searchParams = {
      name,
      states,
      locations,
      titles,
      management_levels,
      departments,
      city,
      person_locations,
      person_states,
      person_city,
      industries,
      technologies,
      company_domains,
      exclude_company_domains,
      keywords,
      exclude_keywords,
      company_keywords,
      exclude_company_keywords,
      skills_operator,
      intentScores,
      employee_count,
      annual_revenue,
      total_funding,
      intent,
      intentTopic,
      languages,
      must_languages,
      companyName,
      linkedInUrl,
      excludeLinkedInUrl,
      companyLinkedInUrl,
      excludeCompanyLinkedInUrl,
      matchedSkill,
      all_results,
      startFrom,
      per_page,
      funding_range: qKeyFundingRange,
      funding_date: qKeyFundingDate,
      excludeLocations: qKeyExcludeCountryValue,
      excludeCity: qKeyExcludeCityValue,
      excludeTitles: qKeyExcludeJobTitleValue,
      excludeIndustries: qKeyExcludeIndustryValue,
      excludeStates: qKeyExcludeStateValue,
      excludePersonLocations: qKeyExcludePersonCountryValue,
      excludePersonStates: qKeyExcludePersonStateValue,
      excludePersonCity: qKeyExcludePersonCityValue,
      general_include: qGeneralIncludeValue,
      general_exclude: qGeneralExcludeValue,
      general_search_types: qGeneralSearchTypes,
      phone_exists: qKeyHasPhone,
      isKnown: qKeyIsKnown,
    };

    const filteredParams = Object.fromEntries(
      Object.entries(searchParams).filter(([_, value]) => {
        if (value == null) return false;
        if (Array.isArray(value)) {
          const nonNullArray = value.filter((v) => v != null);
          return nonNullArray.length > 0;
        }
        return true;
      })
    );

    // NEW TAB IMPLEMENTATION
    if (data.tabType === 'new') {
      const queryString = typeof data.query === "string" ? data.query : JSON.stringify(data.query);
      // Generate query hash from current filters
      const currentQueryHash = crypto.createHash("md5").update(queryString).digest("hex");

      // Find last download position for this specific query
      const lastDownload = await LeadSaved.findOne({
        workspaceId: workspace._id,
        queryHash: currentQueryHash,
        status: 'done' // Only completed downloads
      }).sort({ updatedAt: -1 });

      if (lastDownload?.search_after) {
        const countResult = await LeadSaved.aggregate([
          {
            $match: {
              workspaceId: workspace._id,
              queryHash: currentQueryHash,
              status: 'done'
            }
          },
          {
            $group: {
              _id: null,
              totalUsedLeadsCount: { $sum: { $ifNull: ["$totalLeadsAdded", 0] } }
            }
          }
        ]);

        const totalUsedLeadsCount = countResult[0]?.totalUsedLeadsCount || 0;
        if (cache.has(cacheKey)) {
          return cache.get(cacheKey);
        }

        const response = await fetchSearchDataFromCenteralDataBase({
          filteredParams: filteredParams,
          search_after: data.search_after ?? lastDownload.search_after,
          newTab: true
        });

        cache.set(cacheKey, response?.records);

        const filteredPeople = response?.records;
        const people = filteredPeople.map(person => ({
          id: person?.id,
          serial_id: person?.serial_id,
          organization: person?.organization,
          first_name: person?.first_name,
          last_name: person?.last_name,
          name: person?.name,
          linkedin_url: person?.linkedin_url,
          title: person?.title,
          photo_url: person?.photo_url,
          headline: person?.headline,
          email: utils.maskEmail(person?.email),
          state: person?.state,
          city: person?.city,
          country: person?.country,
          phone_numbers: person?.phone_numbers?.length ? utils.maskPhoneNumber(person?.phone_numbers) : [],
          departments: person?.departments,
          subdepartments: person?.subdepartments,
          languages: person?.languages,
          functions: person?.functions,
          seniority: person?.seniority,
          education: person?.education,
          organization: person?.organization,
          createdAt: person?.createdAt,
          updatedAt: person?.updatedAt
        }));

        const pagination = {
          page: response?.currentPage,
          per_page: response?.per_page,
          total_entries: response?.totalRecords - totalUsedLeadsCount,
          search_after: response?.search_after,
        };
        const result = {
            pagination,
            people,
            queryBody: response?.queryBody
          };

        cache.set(cacheKey, result, 60); // 60 second TTL
        
        return result;
      }
    }
    // END NEW TAB IMPLEMENTATION

    if (cache.has(cacheKey)) {
      return cache.get(cacheKey);
    }

    const response = await fetchSearchDataFromCenteralDataBase({
      filteredParams,
    });



    if (data?.all_results) {
      const userObj = user.toObject();
      const totalSelected = data?.totalSelected;
      const batchSize = 100;

      const jobsData = [];
      let start = data?.start;
      const allPagination = [];
      const allPeople = [];
      let recordsCount = 0;
      while (start <= data?.end) {
        const end = data?.end;
        const currentPage = start;
        const remainingItems = end - start + 1;
        const currentBatchSize = Math.min(batchSize, remainingItems);
        if (recordsCount % 50 === 0 && recordsCount !== 0) {
          const { key: apolloApiKey } = getFilterWorkerKey(workerID);
          newData.api_key = apolloApiKey;
        }
        const jobData = {
          data: {
            url,
            user: userObj,
            data: {
              ...data,
              start,
              end,
              totalSelected,
            },
            newData: {
              ...newData,
              startFrom: currentPage,
              per_page: currentBatchSize,
            },
            headers,
          },
        };

        jobsData.push(jobData);
        recordsCount++;
        start = start + currentBatchSize;
      }
      const saveCSV = false;
      const response = await processRequests(jobsData, saveCSV);
      // returnKey();
      return {
        pagination: {
          start: data?.start,
        },
        people: response,
        queryBody: response?.queryBody
      };
    }
    const filteredPeople = response?.records;
    const people = filteredPeople.map(person => ({
      id: person?.id,
      serial_id: person?.serial_id,
      // company_ref: person?.company_ref,
      organization: person?.organization,
      first_name: person?.first_name,
      last_name: person?.last_name,
      name: person?.name,
      linkedin_url: person?.linkedin_url,
      title: person?.title,
      photo_url: person?.photo_url,
      headline: person?.headline,
      email: utils.maskEmail(person?.email),
      state: person?.state,
      city: person?.city,
      country: person?.country,
      phone_numbers: person?.phone_numbers?.length ? utils.maskPhoneNumber(person?.phone_numbers) : [],
      departments: person?.departments,
      subdepartments: person?.subdepartments,
      languages: person?.languages,
      functions: person?.functions,
      seniority: person?.seniority,
      education: person?.education,
      organization: person?.organization,
      createdAt: person?.createdAt,
      updatedAt: person?.updatedAt
    }));

    const pagination = {
      page: response?.currentPage,
      per_page: response?.per_page,
      total_entries: response?.totalRecords,
      search_after: response?.search_after,
    };
      const result = {
        pagination,
        people,
        queryBody: response?.queryBody
      };

      cache.set(cacheKey, result, 60); // TTL 60 seconds

      return result;
  } catch (error) {
    throw error;
  }
}

export async function getCount({ query = {} } = {}) {
  try {
    const result = await getLeadsCountByIntentTopic({ filteredParams: query });
    return { total: result?.pagination?.total_entries ?? 0 };
  } catch (error) {
    console.error("getCount failed", { error });
    throw error;
  }
}

export async function processRequests(jobData, saveCSV, workspaceId, batchId, user, useBounce, skipQuickValidation) {

  const { campaignId, campagin, phoneNumber, checkDuplicates, query, queryHash, listId, listStatus } = jobData[0].data;
  const concurrency = 25;
  const results = [];
  const { results: fetchedData, errors } = await PromisePool.for(jobData)
    .withConcurrency(concurrency)
    .process(async (job, index) => {

      const {
        name,
        locations,
        states,
        titles,
        management_levels,
        departments,
        industries,
        city,
        technologies,
        company_domains,
        exclude_company_domains,
        keywords,
        exclude_keywords,
        company_keywords,
        exclude_company_keywords,
        employee_count,
        intent,
        intentTopic,
        intentScores,
        languages,
        must_languages,
        companyName,
        linkedInUrl,
        excludeLinkedInUrl,
        companyLinkedInUrl,
        excludeCompanyLinkedInUrl,
        matchedSkill,
        annual_revenue,
        total_funding,
        startFrom,
        all_results,
        per_page,
        start,
        end,
        funding_range,
        funding_date,
        excludeLocations,
        excludeCity,
        excludeTitles,
        excludeIndustries,
        excludeStates,
        person_locations,
        person_states,
        person_city,
        excludePersonLocations,
        excludePersonStates,
        excludePersonCity,
        general_include,
        general_exclude,
        general_search_types,
        phone_exists,
        isKnown
      } = job.data.newData;
      const searchParams = {
        name,
        locations,
        states,
        titles,
        management_levels,
        departments,
        city,
        industries,
        technologies,
        company_domains,
        exclude_company_domains,
        intent,
        languages,
        must_languages,
        companyName,
        linkedInUrl,
        excludeLinkedInUrl,
        companyLinkedInUrl,
        excludeCompanyLinkedInUrl,
        matchedSkill,
        intentTopic,
        intentScores,
        keywords,
        exclude_keywords,
        company_keywords,
        exclude_company_keywords,
        employee_count,
        annual_revenue,
        total_funding,
        all_results,
        startFrom,
        per_page,
        start,
        end,
        funding_range,
        funding_date,
        excludeLocations,
        excludeCity,
        excludeTitles,
        excludeIndustries,
        excludeStates,
        person_locations,
        person_states,
        person_city,
        excludePersonLocations,
        excludePersonStates,
        excludePersonCity,
        general_include,
        general_exclude,
        general_search_types,
        phone_exists,
        isKnown
      };
      const filteredParams = Object.fromEntries(
        Object.entries(searchParams).filter(([_, value]) => {

          if (value == null) return false;

          if (Array.isArray(value)) {
            const nonNullArray = value.filter((v) => v != null);
            return nonNullArray.length > 0;
          }

          if (_.startsWith('exclude') && value === false) return false;

          return true;
        })
      );

      if (saveCSV) {

        if (campaignId) {
          const canStartCampaignImport = await canStartLeadCampaignImportImmediately(
            LeadCampaignSaved,
            workspaceId
          );

          if (canStartCampaignImport) {
            const parentJob = await LeadCampaignSaved.findOneAndUpdate(
              { batchId },
              {
                $set: {
                  filteredParams: JSON.stringify(filteredParams),
                  userDetails: JSON.stringify(user)
                }
              },
              { new: true }
            );

            const initialChunk = await bootstrapInitialBulkChunk({
              parentDoc: parentJob,
              parentModel: "LeadCampaignSaved",
              jobType: "campaign_import",
              queueName: CAMPAIGN_IMPORT_QUEUE,
              requestedCount: parentJob?.totalLeads || 0,
              workspaceId,
              batchId,
              queryHash,
            });

            const jobData = [
              {
                name: "apolloLookUpJob",
                data: buildChunkQueuePayload({
                  queueName: CAMPAIGN_IMPORT_QUEUE,
                  parentDoc: parentJob,
                  queryHash,
                  chunkId: initialChunk?._id || null,
                }),
                opts: {
                  attempts: 1,
                  removeOnComplete: {
                    age: 3600,
                    count: 1,
                  },
                  removeOnFail: {
                    age: 6 * 3600,
                  },
                },
              },
            ];

            await enqueueInitialBulkJob({
              queue: workerquerycampaign,
              queueName: CAMPAIGN_IMPORT_QUEUE,
              jobData,
              requiredFields: ["workspaceId", "batchId", "campaignId"],
              source: "find.searchCampaign.addBulk",
              parentDoc: parentJob,
              parentModel: "LeadCampaignSaved",
              initialChunk,
              workspaceId,
              batchId,
            });
          } else {
            await LeadCampaignSaved.findOneAndUpdate(
              { batchId },
              {
                $set: {
                  status: "pending",
                  filteredParams: JSON.stringify(filteredParams),
                  userDetails: JSON.stringify(user)
                }
              }
            );
          }
        } else {
          const canStartImmediately = await canStartLeadSavedJobImmediately(
            LeadSaved,
            workspaceId,
            { listStatus: !!listStatus }
          );

          if (canStartImmediately) {
            const parentJob = await LeadSaved.findOneAndUpdate(
              { batchId },
              {
                $set: {
                  filteredParams: JSON.stringify(filteredParams),
                  user: JSON.stringify(user),
                  skipQuickValidation,
                }
              },
              { new: true }
            );

            const initialChunk = await bootstrapInitialBulkChunk({
              parentDoc: parentJob,
              parentModel: "LeadSaved",
              jobType: listStatus ? "list_import" : "lead_export",
              queueName: LEAD_EXPORT_QUEUE,
              requestedCount: parentJob?.totalLeads || 0,
              workspaceId,
              batchId,
              queryHash,
            });

            const jobData = [
              {
                name: "apolloLookUpJob",
                data: buildChunkQueuePayload({
                  queueName: LEAD_EXPORT_QUEUE,
                  parentDoc: parentJob,
                  queryHash,
                  chunkId: initialChunk?._id || null,
                }),
                opts: {
                  attempts: 1,
                  removeOnComplete: {
                    age: 3600,
                    count: 1,
                  },
                  removeOnFail: {
                    age: 6 * 3600,
                  },
                },
              },
            ];

            await enqueueInitialBulkJob({
              queue: workerquery,
              queueName: LEAD_EXPORT_QUEUE,
              jobData,
              requiredFields: ["workspaceId", "batchId"],
              source: "find.searchLead.addBulk",
              parentDoc: parentJob,
              parentModel: "LeadSaved",
              initialChunk,
              workspaceId,
              batchId,
            });
          } else {
            await LeadSaved.findOneAndUpdate(
              { batchId },
              {
                $set: {
                  status: "pending",
                  filteredParams: JSON.stringify(filteredParams),
                  user: JSON.stringify(user),
                  skipQuickValidation,
                }
              }
            );
          }
        }
      } else {
        const result = await fetchSearchDataFromCenteralDataBase({
          filteredParams,
        });
        results.push(result.records);
      }
    });
  if (errors.length) {
    console.error("Some requests failed:", errors);
    if (saveCSV) {
      const firstError = errors[0]?.raw || errors[0]?.error || errors[0];
      throw (firstError instanceof Error ? firstError : new Error(String(firstError || "Bulk request failed")));
    }
  }

  const combinedPeople = results.flat();

  return combinedPeople;
}





//sffaaehtr
export async function searchCompany(data) {
  const apiKey = "ashfbdnqodiee";
  data.page = data.start;
  data.per_page = data.page_size;
  data.api_key = apiKey;

  data.order_by = "score";
  if (data.query.naics_code) {
    data.query.naics_code = data.query.naics_code?.filter((code) =>
      /^\d+$/.test(code)
    );
  }

  if (data.query.sic_code) {
    data.query.sic_code = data.query.sic_code?.filter((code) =>
      /^\d+$/.test(code)
    );
  }

  const organizationCityLocationsKeyword =
    data?.query?.cGeo && data?.query?.cGeo?.length > 0
      ? data?.query?.cGeo
      : null;


  const organizationTechKeyword =
    data?.query?.techstack && data?.query?.techstack?.length > 0
      ? data?.query?.techstack
      : null;

  const organizationName =
    Array.isArray(data?.query?.name) && data.query.name.length > 0
      ? data.query.name.join(" ")
      : null;

  const organizationfoundedyear =
    data?.query?.founded_year && data?.query?.founded_year?.length > 0
      ? data?.query?.founded_year[0]
      : null;
  const organizationcrunchbaseurl =
    data?.query?.crunchbase_url && data?.query?.crunchbase_url?.length > 0
      ? data?.query?.crunchbase_url[0]
      : null;
  const organizationlinkedinurl =
    data?.query?.linkedin_url && data?.query?.linkedin_url?.length > 0
      ? data?.query?.linkedin_url[0]
      : null;
  //
  const organizationLocation =
    data?.query?.geo && data?.query?.geo?.length > 0 ? data?.query?.geo : null;
  const organizationNotLocationsKeyword =
    data?.query?.oGeo && data?.query?.oGeo?.length > 0
      ? data?.query?.oGeo
      : null;
  const organizationKeyword =
    data?.query?.industry && data?.query?.industry?.length > 0
      ? data?.query?.industry
      : null;
  const organizationIdsKeyword =
    data?.query?.keyword && data?.query?.keyword?.length > 0
      ? data?.query?.keyword
      : null;
  const organizationNumEmployeesRangesKeyword =
    data?.query?.employees && data?.query?.employees?.length > 0
      ? data?.query?.employees
      : null;

  const qKeywordsIntentScore =
    data?.query?.intentScore && data.query.intentScore.length > 0
      ? data.query.intentScore
      : null;
  const qKeyIntentTopicValue =
    data?.query?.intentTopic?.filter((topic) => topic !== "All Topic") &&
      data.query.intentTopic.length > 0
      ? data?.query?.intentTopic?.filter((topic) => topic !== "All Topic")
      : null;

  // industry filter
  const qKeyIndustryValue =
    data?.query?.industry_name?.length
      ? data.query.industry_name
      : null;

  const qKeyExcludeIndustryValue =
    data?.query?.excludeIndustryName?.length
      ? data.query.excludeIndustryName
      : null;

  // domain filter
  const qKeyDomainValue =
    data?.query?.link && data.query.link.length > 0 ? data.query.link : null;

  const qKeyExcludeDomainValue = data?.query?.exclude_link?.length ? data.query.exclude_link : null;

  // technology filter
  const qKeyTechnologyValue = data?.query?.major?.map((title) => title.replace(/^'+|'+$/g, "")) || null

  // revenue filter
  const qKeywordsRevenue = data?.query?.revenue?.map((num) => parseFloat(num.trim())) || null;

  // employee count filter
  const qKeyEmployesValue = data?.query?.company_size || null;

  // keyword filter
  const qKeyKeywords = data?.query?.skills || null;
  const qKeyExcludeKeywords = data?.query?.exclude_skills || null;
 
  const qKeyExcludeCountryValue =
    data?.query?.excludeGeo?.length
      ? data.query.excludeGeo.filter(location => location !== "All Locations")
      : null;

  const qKeyExcludeCityValue =
    data?.query?.excludeCGeo?.length
      ? data.query.excludeCGeo.filter(location => location !== "All Locations")
      : null;

  const qKeyExcludeStateValue =
    data?.query?.excludeOGeo?.length
      ? data.query.excludeOGeo.filter(location => location !== "All Locations")
      : null;

  const qKeyCompanyLinkedInValue =
    data?.query?.company_linkedin?.length
      ? data.query.company_linkedin
      : null;

  const qKeyExcludeCompanyLinkedInValue =
    data?.query?.exclude_company_linkedin?.length
      ? data.query.exclude_company_linkedin
      : null;


  let qKeyIsKnownCompany = data?.query?.isKnown || null;


  if (!qKeyIsKnownCompany && data?.query?._searchLabel && data.query._searchLabel.length > 0) {
    const searchLabel = data.query._searchLabel[0];

    if (searchLabel.includes('Known') || searchLabel.includes('Unknown')) {
      const isKnownType = searchLabel.toLowerCase().includes('unknown') ? 'unknown' : 'known';


      const optionsMatch = searchLabel.match(/\((.*?)\)/);
      let options = ['domain', 'name'];

      if (optionsMatch) {
        const optionsStr = optionsMatch[1];
        options = optionsStr.split(',').map(opt => opt.trim().toLowerCase());
      }

      qKeyIsKnownCompany = {
        type: isKnownType,
        options: options
      };
    }
  }
  const locations = organizationLocation;
  const states = organizationNotLocationsKeyword;
  const citys = organizationCityLocationsKeyword;
  const techstack = organizationTechKeyword;
  const industries = organizationKeyword;
  const orgName = organizationName;
  const employee_count = organizationNumEmployeesRangesKeyword;
  const organizationIds = organizationIdsKeyword;
  const founded_year = organizationfoundedyear;
  const crunchbase_url = organizationcrunchbaseurl;
  const linkedin_url = organizationlinkedinurl;
  const intentScores = qKeywordsIntentScore;
  const intentTopic = qKeyIntentTopicValue;
  const domainNames = qKeyDomainValue;
  const excludeDomain = qKeyExcludeDomainValue;
  const excludeCity = qKeyExcludeCityValue;
  const excludeCountry = qKeyExcludeCountryValue;
  const excludeStates = qKeyExcludeStateValue;
  const industryNames = qKeyIndustryValue;
  const excludeIndustryNames = qKeyExcludeIndustryValue;
  const technologies = qKeyTechnologyValue;
  const annual_revenue = qKeywordsRevenue;
  const employees = qKeyEmployesValue;
  const company_keywords = qKeyKeywords;
  const exclude_keywords = qKeyExcludeKeywords;
  const company_linkedin = qKeyCompanyLinkedInValue;
  const exclude_company_linkedin = qKeyExcludeCompanyLinkedInValue;
  const startFrom = data?.start;
  const per_page = data?.page_size;
  const searchParams = {
    locations,
    industries,
    orgName,
    organizationIds,
    employee_count,
    citys,
    states,
    techstack,
    founded_year,
    crunchbase_url,
    linkedin_url,
    intentScores,
    intentTopic,
    domainNames,
    excludeDomain,
    excludeCity,
    excludeStates,
    excludeCountry,
    industryNames,
    excludeIndustryNames,
    technologies,
    annual_revenue,
    employees,
    company_keywords,
    exclude_keywords,
    company_linkedin,
    exclude_company_linkedin,
    isKnown: qKeyIsKnownCompany,
    startFrom,
    per_page,
  };
  const filteredParams = Object.fromEntries(
    Object.entries(searchParams).filter(([_, value]) => {
      if (value == null) return false;

      if (Array.isArray(value)) {
        const nonNullArray = value.filter((v) => v != null);
        return nonNullArray.length > 0;
      }

      return true;
    })
  );

  try {
    const response = await fetchCompanyDataFromCenteralDataBase({
      filteredParams,
    });

    const companies = response.records.map((row) => {
      const location = [row.city, row.state, row.country]
        .filter(Boolean)
        .join(", ") || null;

      const technology_names_text =
        Array.isArray(row.technology_names)
          ? row.technology_names.join(", ")
          : null;

      return {
        ...row,
        location,
        technology_names_text,
      };
    });

    const pagination = {
      page: response?.currentPage,
      per_page: response?.per_page,
      total_entries: response?.totalRecords,
    };
    return { pagination, companies };
  } catch (error) {
    throw error;
  }
}

export async function getCompanyById(companyId) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;

  try {
    // Fetch company details using the existing helper function
    const companyMap = await fetchCompanyDetails([companyId], apiKey, url);

    // Check if company was found
    if (!companyMap || !companyMap[companyId]) {
      return null;
    }

    // Format response to match searchCompany structure
    const company = companyMap[companyId];
    const pagination = {
      page: 1,
      per_page: 1,
      total_entries: 1,
    };

    return { pagination, companies: [company] };
  } catch (error) {
    throw error;
  }
}

export async function lookup(id, user) {
  const url = `https://api.rocketreach.co/api/v2/person/lookup?id=${id}`;
  const apiKey = process.env.ROCKET_REACH_API_KEY;
  const headers = { "x-api-key": apiKey };
  try {
    const { data: result } = await axios.get(url, { headers });
    await RocketReachApiUsage.findOneAndUpdate(
      { user: user._id },
      { $inc: { personLookup: 1 } },
      { upsert: true }
    );
    return result;
  } catch (err) {
    throw new HttpErrors.BadRequest(err.response.data.detail);
  }
}

export async function useBouncer(dataArray) {
  const apikey = process.env.USEBOUNCER_API_KEY;
  const url = "https://api.usebouncer.com/v1.1/email/verify/batch";
  const options = {
    method: "post",
    headers: {
      "x-api-key": apikey,
      "Content-Type": "application/json",
    },
    body: dataArray,
  };
  try {
    const { data: result } = await axios.post(url, options.body, {
      headers: options.headers,
    });
  } catch (e) {
    rollbar.error("useBouncer", e);
  }
}

export async function checkEmailStatusFromUseBouncer(leadEmail) {
  const apikey = process.env.USEBOUNCER_API_KEY;
  const url = `https://api.usebouncer.com/v1.1/email/verify?timeout=30&email=${encodeURIComponent(
    leadEmail
  )}`;

  const options = {
    method: "GET",
    headers: {
      "x-api-key": apikey,
      "Content-Type": "application/json",
    },
  };
  const response = await fetch(url, options);

  if (response?.ok) {
    const result = await response.json();
    // console.log("result from single lead verification : ", result)
    return result;
  } else {
    console.error("Error:", response.status, response.statusText);
    return null;
  }
}

export async function checkEmailStatusFromUseBouncerBulk(emails) {
  const apikey = process.env.USEBOUNCER_API_KEY;
  const backendUrl = process.env.BACKEND_URL
  const webhookUrl = `${backendUrl}/api/leads/bouncer-webhook`;
  const emailPayload = emails.map((email) => ({ email }));

  const url = `https://api.usebouncer.com/v1.1/email/verify/batch?callback=${webhookUrl}`;
  // const url = `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch-with-callback?callback=${webhookUrl}`;
  // // const url = `http://localhost:8000/api/verify/email/batch-with-callback?callback=${webhookUrl}`;
  console.log("about to call the validation script...")
  try {
    const response = await axios.post(
      url,
      emailPayload,
      {
        headers: {
          "x-api-key": apikey,
          "Content-Type": "application/json",
        },
      }
    );

    if (response?.status === 201 || response?.status === 200) {
      console.log("Batch created successfully:", response.data);
      return response.data;
    } else {
      console.error("Unexpected response:", response.status, response.statusText);
      return null;
    }
  } catch (error) {
    console.error("Error creating batch:", error.response?.data || error.message);
    return null;
  }
}

// SuccessAI Email Validation Functions - Partial Sync API
export async function checkExistingBatchPolling(batchId) {
  try {
    const jobs = await successAIPollingQueue.getJobs(['waiting', 'delayed', 'active']);
    return jobs.find(job =>
      job.name === 'campaignExportValidation' &&
      job.data?.batchId === batchId
    );
  } catch (error) {
    console.error('Error checking existing batch polling:', error);
    return null;
  }
}

export async function checkExistingLeadPolling(leadSavedId) {
  try {
    const jobs = await successAIPollingQueue.getJobs(['waiting', 'delayed', 'active']);
    return jobs.find(job =>
      job.name === 'pollValidation' &&
      job.data?.leadSavedId === leadSavedId
    );
  } catch (error) {
    console.error('Error checking existing lead polling:', error);
    return null;
  }
}

export async function processValidatedCampaignEmails(validatedResults, batchEmailMap, campaignId) {
  const deliverableResults = validatedResults.filter(v => v.status.toLowerCase() === 'deliverable');

  if (deliverableResults.length === 0) return;


  // Group deliverable emails by batch
  const batchGroups = new Map();
  for (const result of deliverableResults) {
    const batchInfo = batchEmailMap.get(result.email);
    if (batchInfo && !batchGroups.has(batchInfo.batchId)) {
      batchGroups.set(batchInfo.batchId, []);
    }
    if (batchInfo) {
      batchGroups.get(batchInfo.batchId).push(batchInfo.leadData);
    }
  }

  // Save deliverable leads per batch
  for (const [batchId, leads] of batchGroups) {
    const savedDoc = await LeadCampaignSaved.findOne({ batchId });
    if (savedDoc && leads.length > 0) {
      await saveToCampaignData(
        leads, savedDoc.campaign, savedDoc.user, savedDoc.workspaceId,
        savedDoc.phoneNumber, batchId, savedDoc.list, false // Don't update totalLeadsAdded - already counted when fetched
      );
    }
  }
}

export async function updateBatchCsvDataValidationStatus(validatedResults, workspaceId, batchId = null) {
  if (validatedResults.length === 0) return;


  const bulkOps = validatedResults.map(result => ({
    updateMany: {
      filter: {
        workspaceId,
        "data.email": result.email,
        ...(batchId ? { batchId } : {}) // If batchId provided, filter by it
      },
      update: {
        $set: {
          "data.validation_status": result.status.toUpperCase(),
          updatedAt: new Date()
        }
      }
    }
  }));

  if (bulkOps.length > 0) {
    await performBulkWriteWithRetry(bulkOps);
  }
}

export async function updateAllBatchesPendingEmails(batches, stillPendingEmails, reoonTaskId = null) {
  const stillPendingSet = new Set(
    (Array.isArray(stillPendingEmails) ? stillPendingEmails : [])
      .map((entry) => (typeof entry === "string" ? entry : entry?.email))
      .map((email) => normalizeEmail(email))
      .filter(Boolean)
  );

  for (const batch of batches) {
    const updatedPendingEmails = (batch.pendingEmails || [])
      .map((pendingEntry) => {
        if (typeof pendingEntry === "string") {
          return {
            email: normalizeEmail(pendingEntry),
          };
        }

        return {
          ...pendingEntry,
          email: normalizeEmail(pendingEntry?.email),
        };
      })
      .filter((pendingEntry) => pendingEntry.email && stillPendingSet.has(pendingEntry.email))
      .map((pendingEntry) => ({
        ...pendingEntry,
        validationProvider: "reoon",
        ...(
          pendingEntry?.reoonTaskId
            ? { reoonTaskId: pendingEntry.reoonTaskId }
            : (reoonTaskId ? { reoonTaskId: String(reoonTaskId) } : {})
        ),
      }));

    await LeadCampaignSaved.findOneAndUpdate(
      { batchId: batch.batchId },
      {
        $set: {
          pendingEmails: updatedPendingEmails
        }
      }
    );
  }
}

export async function checkEmailStatusFromSuccessAIRustSingle(email) {
  const apikey = 'aUvwA4z1g24xMhDKwERfEfCRy7rm45ZxTxpxcDNBTKt0o4ol3uXdrO3ZNS8VJ8Bm';
  const url = 'http://successvalid.vps.webdock.cloud/validate';

  try {
    const response = await axios.get(url, {
      params: { email },
      headers: {
        'x-api-key': apikey,
        'Content-Type': 'application/json',
      },
      timeout: 60000,
    });

    if (response?.status === 200) {
      const data = response.data;

      // Check for 5.1.1 alias error
      const smtpError = typeof data?.smtp?.error?.message === 'string' ? data.smtp.error.message : '';
      const isAliasError = smtpError.includes("5.1.1");

      const status =
        isAliasError
          ? "undeliverable"
          : data.is_reachable === "safe"
            ? "deliverable"
            : data.is_reachable === "risky"
              ? "risky"
              : data.is_reachable === "invalid"
                ? "undeliverable"
                : "unknown";

      return {
        email: data.input,
        status,
      };
    }

    return null;
  } catch (error) {
    console.error("SuccessAI Rust single validation error:", error.response?.data || error.message);
    return null;
  }
}

export async function checkEmailStatusFromSuccessAIRust(emails) {
  const apikey = 'aUvwA4z1g24xMhDKwERfEfCRy7rm45ZxTxpxcDNBTKt0o4ol3uXdrO3ZNS8VJ8Bm';
  const url = 'http://successvalid.vps.webdock.cloud/validate';

  try {
    const response = await axios.post(
      url,
      { emails },
      {
        headers: {
          'x-api-key': apikey,
          'Content-Type': 'application/json',
        },
        timeout: 60000,
      }
    );

    if (response?.status === 200) {
      const validatedResults = response.data || [];

      // Extract validated emails
      const mappedResults = validatedResults.map(result => {
        const email = result?.input?.toLowerCase();

        const smtpError = typeof result?.smtp?.error?.message === 'string' ? result.smtp.error.message : '';
        const isAliasError = smtpError.includes("5.1.1");

        const status =
          isAliasError
            ? "undeliverable"
            : result.is_reachable === "safe"
              ? "deliverable"
              : result.is_reachable === "risky"
                ? "risky"
                : result.is_reachable === "invalid"
                  ? "undeliverable"
                  : "unknown"; // fallback

        return { email, status };
      }).filter(Boolean);

      const validated = mappedResults.filter(r => r.status !== "unknown");

      const unknownEmails = mappedResults
        .filter(r => r.status === "unknown")
        .map(r => r.email);

      const validatedEmails = mappedResults.map(r => r.email);

      const missingEmails = emails
        .map(e => e.toLowerCase())
        .filter(e => !validatedEmails.includes(e));

      const pending = [...new Set([...unknownEmails, ...missingEmails])];

      return { validated, pending };
    }
  } catch (error) {
    console.error("SuccessAI Rust validation error:", error.response?.data || error.message);
    return { validated: [], pending: emails };
  }
}

function toUniqueNormalizedEmails(emails = []) {
  if (!Array.isArray(emails)) return [];

  return [...new Set(
    emails
      .map((email) => typeof email === "string" ? email.trim().toLowerCase() : "")
      .filter(Boolean)
  )];
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

const REOON_VALIDATION_TIMEOUT_MS = Number(
  process.env.REOON_VALIDATION_TIMEOUT_MS || 20000
);

async function runWithTimeout(promiseFactory, timeoutMs, label) {
  let timeoutHandle;

  try {
    return await Promise.race([
      promiseFactory(),
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

export async function checkEmailStatusFromSuccessAI(emails, options = {}) {
  const normalizedEmails = toUniqueNormalizedEmails(emails);

  if (normalizedEmails.length === 0) {
    return {
      validated: [],
      pending: [],
      reoonTaskId: options?.taskId ? String(options.taskId) : null,
      reoonTaskStatus: "completed",
      provider: "reoon",
    };
  }

  let reoonTaskId = options?.taskId ? String(options.taskId) : null;

  try {
    if (!reoonTaskId) {
      const taskName = options?.taskName || `Lead-${Date.now().toString().slice(-8)}`;
      reoonTaskId = await runWithTimeout(
        () => createReoonBulkTask(normalizedEmails, taskName),
        REOON_VALIDATION_TIMEOUT_MS,
        "Reoon create task"
      );
    }

    const taskResult = await runWithTimeout(
      () => getReoonBulkTaskResult(reoonTaskId),
      REOON_VALIDATION_TIMEOUT_MS,
      "Reoon get task result"
    );
    const taskStatus = (taskResult?.status || "").toString().toLowerCase();
    const normalizedResults = normalizeReoonResults(taskResult?.results);
    const validatedEmailSet = new Set(normalizedResults.map((result) => result.email));
    const pending = normalizedEmails.filter((email) => !validatedEmailSet.has(email));

    if (taskStatus === "completed") {
      return {
        validated: normalizedResults,
        pending,
        reoonTaskId,
        reoonTaskStatus: taskStatus,
        provider: "reoon",
        progress: taskResult?.progress_percentage,
      };
    }

    if (taskStatus === "waiting" || taskStatus === "running") {
      return {
        validated: normalizedResults,
        pending,
        reoonTaskId,
        reoonTaskStatus: taskStatus,
        provider: "reoon",
        progress: taskResult?.progress_percentage,
      };
    }

    console.error("Reoon unexpected task status:", {
      taskId: reoonTaskId,
      status: taskResult?.status,
      reason: taskResult?.reason,
    });

    return {
      validated: normalizedResults,
      pending,
      reoonTaskId,
      reoonTaskStatus: taskStatus || "error",
      provider: "reoon",
    };
  } catch (error) {
    console.error("Reoon validation error:", error.response?.data || error.message);

    return {
      validated: [],
      pending: normalizedEmails,
      reoonTaskId: reoonTaskId || null,
      reoonTaskStatus: "error",
      provider: "reoon",
    };
  }
}

export async function adaptSuccessAIResponse(successAIResults) {
  return successAIResults.map(result => ({
    email: result.email,
    status: result.status, // 'deliverable', 'undeliverable', etc.
    reason: result.reason,
    account: result.account,
    dns: result.dns,
    domain: result.domain,
    provider: result.provider,
    score: result.score,
    toxic: result.toxic
  }));
}

// Store pending validation for polling
export async function storePendingValidation({
  leadSavedId, email, apolloData, jobData, phoneNumber, campaignId, workspaceId, user, reoonTaskId
}) {
  try {
    const normalizedPendingEmail = normalizeEmail(email);
    const taskId = reoonTaskId ? String(reoonTaskId) : null;

    if (campaignId) {
      // Update LeadCampaignSaved with pending email
      await LeadCampaignSaved.findOneAndUpdate(
        { _id: leadSavedId },
        {
          $push: {
            pendingEmails: {
              email: normalizedPendingEmail,
              apolloData,
              jobData,
              phoneNumber,
              validationProvider: "reoon",
              ...(taskId ? { reoonTaskId: taskId } : {}),
              createdAt: new Date()
            }
          },
          $set: {
            status: 'validating',
            validationStatus: 'polling'
          }
        }
      );
    } else {
      await LeadSaved.findByIdAndUpdate(
        { _id: leadSavedId }, {
        $push: {
          pendingEmails: {
            email: normalizedPendingEmail,
            apolloData,
            jobData,
            phoneNumber,
            validationProvider: "reoon",
            ...(taskId ? { reoonTaskId: taskId } : {}),
            createdAt: new Date()
          }
        },
        $set: {
          status: 'validating',
          validationStatus: 'polling'
        }
      });
    }
    // 🔄 Check if polling already exists for this leadSavedId
    const existingLeadJob = await checkExistingLeadPolling(leadSavedId);

    if (!existingLeadJob) {
      // Schedule polling job for this leadSavedId
      const pollingJobData = {
        leadSavedId,
        workspaceId,
        campaignId,
        user,
        attemptCount: 1
      };
      await addValidatedPollingJob('pollValidation', pollingJobData, {
        delay: getSuccessAIPollDelay(1),
        attempts: 1
      }, 'storePendingValidation.start');
    } else {
      console.log(`Polling job already exists for LeadSaved ID: ${leadSavedId}`);
    }
  } catch (error) {
    console.error('Error storing pending validation:', error);
    rollbar.error('Error storing pending validation:', error);
  }
}

// Real-time validation function for immediate processing
export async function validateAndSaveRealTime({
  workspaceId, batchId, user, response: filteredDataSelected, phoneNumber, csvId, listId, listStatus, queryHash, allListIds = []
}) {
  if (filteredDataSelected.length === 0) { return; }

  console.log(`🚀 Real-time validation for batch ${batchId}: ${filteredDataSelected.length} leads`);

  const emails = filteredDataSelected.map(lead => lead.email).filter(Boolean);
  if (emails.length === 0) { return; }

  try {
    // 1️⃣ First, save ALL leads to BatchCsvData with 'PROCESSING' status
    const findSavedObj = await LeadSaved.findOne({ batchId });

    // Check for duplicates
    const existingData = await BatchCsvData.find(
      { workspaceId, "data.email": { $in: emails } },
      { "data.email": 1 }
    ).lean();

    const existingEmails = new Set(existingData.map(item => item.data.email));
    const uniqueData = filteredDataSelected.filter(item =>
      item.email && !existingEmails.has(item.email)
    );

    if (uniqueData.length === 0) { return; }

    // Check lead limits
    const currentTotalLeadsAdded = findSavedObj?.totalLeadsAdded || 0;
    const totalLeads = findSavedObj?.totalLeads || 0;
    const remainingLeads = totalLeads - currentTotalLeadsAdded;

    if (remainingLeads <= 0) {
      await LeadSaved.updateMany(
        { batchId },
        { $inc: { count: 1 }, $set: { status: "done" } }
      );
      return;
    }

    const leadsToInsert = uniqueData.slice(0, remainingLeads);

    // Determine which lists to save to
    const listsToSave = allListIds && allListIds.length > 0 ?
      allListIds :
      (findSavedObj?.targetListIds && findSavedObj.targetListIds.length > 0 ?
        findSavedObj.targetListIds :
        [listId]
      );

    // 2️⃣ Save ALL leads with 'PENDING' status initially
    for (const currentListId of listsToSave) {
      const existingInList = await BatchCsvData.find(
        { workspaceId, "data.email": { $in: leadsToInsert.map(item => item.email) }, list: currentListId },
        { "data.email": 1 }
      ).lean();

      const existingEmailsInList = new Set(existingInList.map(item => item.data.email));
      const uniqueLeadsForList = leadsToInsert.filter(item => !existingEmailsInList.has(item.email));

      if (uniqueLeadsForList.length === 0) continue;

      const bulkData = uniqueLeadsForList.map(item => ({
        updateOne: {
          filter: { workspaceId, "data.email": item.email, list: currentListId },
          update: {
            $set: {
              workspaceId,
              batchId: findSavedObj?.batchId || batchId,
              createdAt: new Date(),
              updatedAt: new Date(),
              csvId: new mongoose.Types.ObjectId(csvId || findSavedObj?._id),
              queryHash,
              list: currentListId,
              data: {
                ...item,
                validation_status: 'PENDING',
                email_status: ''
              }
            },
          },
          upsert: true,
        },
      }));

      await performBulkWriteWithRetry(bulkData);
    }

    // 3️⃣ Now perform validation from rust backend
    const validationResult = await checkEmailStatusFromSuccessAIRust(emails);

    // 4️⃣ Update BatchCsvData with validation results
    const statusUpdates = [];

    // Process validated results
    if (validationResult.validated && validationResult.validated.length > 0) {
      for (const result of validationResult.validated) {
        statusUpdates.push({
          updateMany: {
            filter: {
              workspaceId,
              "data.email": result.email,
              list: { $in: listsToSave }
            },
            update: {
              $set: {
                "data.validation_status": result.status.toUpperCase(),
                "data.email_status": result.status.toUpperCase(),
                verifyAt: new Date()
              }
            }
          }
        });
      }
    }

    // Now perform validation from success ai for pending emails
    if (validationResult.pending && validationResult.pending.length >= 0) {
      const validationResultSuccessAi = await checkEmailStatusFromSuccessAI(validationResult.pending);

      // Process validated results from SuccessAI
      if (validationResultSuccessAi.validated && validationResultSuccessAi.validated.length > 0) {

        for (const result of validationResultSuccessAi.validated) {
          statusUpdates.push({
            updateMany: {
              filter: {
                workspaceId,
                "data.email": result.email,
                list: { $in: listsToSave }
              },
              update: {
                $set: {
                  "data.validation_status": result.status.toUpperCase(),
                  "data.email_status": result.status.toUpperCase(),
                  verifyAt: new Date()
                }
              }
            }
          });
        }
      }

      // Process pending results
      if (validationResultSuccessAi.pending && validationResultSuccessAi.pending.length > 0) {
        statusUpdates.push({
          updateMany: {
            filter: {
              workspaceId,
              "data.email": { $in: validationResultSuccessAi.pending },
              list: { $in: listsToSave }
            },
            update: {
              $set: {
                "data.validation_status": 'PENDING',
                "data.verifyAt": new Date()
              }
            }
          }
        });

        // Track pending emails for polling retries
        await LeadSaved.findOneAndUpdate(
          { batchId },
          {
            $push: {
              pendingEmails: {
                $each: validationResultSuccessAi.pending.map(email => ({
                  email: normalizeEmail(email),
                  validationProvider: "reoon",
                  ...(validationResultSuccessAi?.reoonTaskId ? { reoonTaskId: validationResultSuccessAi.reoonTaskId } : {}),
                }))
              }
            }
          }
        );
      }
    }

    // Apply all status updates
    if (statusUpdates.length > 0) {
      await performBulkWriteWithRetry(statusUpdates);
    }

    // 5️⃣ Update LeadSaved counters
    await LeadSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: {
          totalLeadsAdded: leadsToInsert.length,
          totalBatchesCreated: 1
        },
        $set: { phoneNumber }
      }
    );
    await LeadSaved.updateMany(
      { batchId },
      {
        $set: { status: "inprogress" }
      }
    );

    const leadsCount = leadsToInsert.length;

    await deductVerifiedLeadCredit(user, workspaceId, leadsCount);
    await deductLeadCredit(user, workspaceId, leadsCount);

    // Check if batch is complete
    const updatedMainRecord = await LeadSaved.findOne({ batchId });
    if (updatedMainRecord.totalLeadsAdded >= updatedMainRecord.totalLeads) {
      await LeadSaved.updateMany(
        { batchId },
        { $set: { status: "done" } }
      );
    }

  } catch (error) {
    console.error(`❌ Error in validation for batch ${batchId}:`, error);

    // Mark as FAILED
    await BatchCsvData.updateMany(
      {
        workspaceId,
        "data.email": { $in: emails },
        "data.validation_status": 'PROCESSING'
      },
      {
        $set: {
          "data.validation_status": 'FAILED',
          "data.verifyAt": new Date()
        }
      }
    );

    // Still update counters
    await LeadSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: {
          totalLeadsAdded: filteredDataSelected.length,
          totalBatchesCreated: 1
        }
      }
    );
  }
}

/* 
  This function uses our own validation backend instead of usebouncer.
  Replace it once we have fully migrated from usebouncer.
*/
export async function checkEmailStatusFromValidationBulk(emails) {
  const backendUrl = process.env.BACKEND_URL
  const webhookUrl = `${backendUrl}/api/leads/validation-webhook`;
  // const emailPayload = emails.map((email) => ({ email }));
  // API expects { "emails": ["..."] }
  const emailPayload = { emails };

  const url = `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch?callback=${webhookUrl}`;
  try {
    const response = await axios.post(
      url,
      emailPayload,
      {
        headers: {
          "Content-Type": "application/json",
          "api-key": process.env.API_KEY,
        },
      }
    );

    if (response?.status === 201 || response?.status === 200) {
      console.log("Batch created successfully:", response.data);
      return response.data;
    } else {
      console.error("Unexpected response:", response.status, response.statusText);
      return null;
    }
  } catch (error) {
    console.error("Error creating batch:", error.response?.data || error.message);
    return null;
  }
}

export const rotateRateLimitedKeys = async (workerID, leadId, retries = 10) => {
  const {
    success,
    key: apolloApiKey,
    error: keyError,
    waitTimeInMs = 0,
    returnKey,
  } = getWorkerKey(workerID);
  if (!success) {
    logger.error(`Error: ${keyError}`);
    throw new Error(keyError);
  }
  try {
    const response = await fetchLeadDataFromApollo(apolloApiKey, leadId);
    const personData = response.data.person;
    const existingPerson = await Person.exists({ _id: personData.id });
    if (existingPerson) {
      await Person.updateOne({ _id: personData.id }, personData);
    } else if (personData?.email != null) {
      const person = new Person(personData);
      await person.save();
    }
    returnKey();
    return response;
  } catch (error) {
    if (error.response.status == 429) {
      const retryAfter = error.response.headers["retry-after"];
      returnKey(Date.now() + retryAfter * 1000);
    } else {
      await disableApolloKeyfor30min(error.response.status, apolloApiKey, workerID);
    }
    if (retries - 1) {
      return rotateRateLimitedKeys(workerID, leadId, retries - 1);
    }
  }
};

export async function fetchLeadDataFromApollo(apolloApiKey, leadId) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const testEmail = emailRegex.test(leadId);
  const apiKey = apolloApiKey;
  const url = "https://api.apollo.io/v1/people/match";
  const proxyAgent = getRandomProxy();
  const config = {
    method: "post",
    maxBodyLength: Infinity,
    url,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      reveal_personal_emails: true,
      api_key: apiKey,
    },
    proxy: proxyAgent,
    data: {
      api_key: apiKey,
      reveal_personal_emails: true,
      [testEmail ? "email" : "id"]: leadId,
    },
  };
  try {
    const result = await axios(config);
    return result;
  } catch (error) {
    throw error;
  }
}

export async function suggestions(category, name, user) {
  const url = `https://rocketreach.co/v2/services/search/suggestions?limit=5&${category}=${name}`;

  const apiKey = process.env.ROCKET_REACH_API_KEY;
  const headers = { "x-api-key": apiKey };
  try {
    const { data: result } = await axios.get(url, { headers });
    await RocketReachApiUsage.findOneAndUpdate(
      { user: user._id },
      { $inc: { searchSuggestions: 1 } },
      { upsert: true }
    );
    return result;
  } catch (err) {
    throw new HttpErrors.BadRequest(err.response.data.detail);
  }
}

export async function getSuggestions(data) {
  try {
    const { query, type, limit = 10, parentCountry, alignment } = data;

    if (type !== 'dependent-location' && (!query || query.trim().length < 2)) {
      throw 400;
    }

    if (type === 'dependent-location' && !parentCountry) {
      throw 400;
    }

    if (!['location', 'industry', 'dependent-location'].includes(type)) {
      throw 400;
    }

    const suggestions = await fetchSuggestions({
      query: query ? query.trim() : '',
      type,
      limit: Math.min(limit, 50),
      parentCountry,
      alignment
    });

    return {
      success: true,
      data: {
        suggestions,
        query: query || '',
        type,
        parentCountry,
        count: suggestions.length
      }
    };

  } catch (error) {
    throw error;
  }
}

export async function createRecentSearch(query, user, category, workspaceId) {
  const search = await LeadsSearch.create({
    name: createNameFromQuery(query),
    query,
    type: SearchType.Recent,
    user,
    category,
    workspaceId
  });

  const searchesToDelete = await LeadsSearch.find({
    type: SearchType.Recent,
    user,
    category,
    workspaceId
  })
    .select("_id")
    .sort("-createdAt")
    .skip(3)

  await LeadsSearch.deleteMany({ _id: { $in: searchesToDelete } });

  return search;
}

export function createSavedSearch(data, user, workspaceId) {
  return LeadsSearch.create({ ...data, type: SearchType.Saved, user, workspaceId });
}

export function getSearch(filter) {
  return LeadsSearch.find(filter);
}

// export function getSearches(filter) {
//   return LeadsSearch.find(filter).sort("-createdAt");
// }

export function getSearches(filter, options = {}) {
  const { skip = 0, limit = 0 } = options;

  return LeadsSearch.find(filter)
    .sort("-createdAt")
    .skip(skip)
    .limit(limit);
}

export function countSearches(filter) {
  return LeadsSearch.countDocuments(filter);
}

export async function clearWorkspaceSearches({
  user,
  type,
  alignment,
}) {
  const filter = {
    user,
    type,
    
  };
  if (alignment) {
    filter.category = alignment;
  }
  await LeadsSearch.deleteMany(filter);

}


export async function editLead(id, data, loginUser) {
  if (data.linkedInUrl) {
    await LeadsCampaign.updateOne(
      {
        _id: id,
        errorMessage: "No LinkedIn URL"
      },
      { $set: { errorMessage: null } }
    );
  }

  try {
    const integration = await Integrations.findOne({ userEmail: loginUser.email, type: 'hubspot' });
    const isIntegrationActive = await WorkspacePlan.findOne({ user: loginUser._id });
    if (integration && (isIntegrationActive?.planUsage?.hubspotIntegration || isIntegrationActive?.planUsage?.enableAllIntegration)) {
      // Getting Access Token
      let result = await getUserDetailsByHubspotUserId(loginUser.email, "email");
      if (result.status === 200) {
        // fetching contact by email
        const contact = await getContactByEmail(data?.email, result.data.access_token);
        if (contact?.data?.id) {
          const updatedData = {
            properties: {
              firstname: data?.firstName,
              lastname: data?.lastName,
              jobtitle: data?.title,
              city: data?.city,
              state: data?.state,
              country: data?.country,
              industry: data?.industry,
              phone: data?.phone,
              company: data?.companyName,
              hs_linkedin_url: data?.linkedInUrl,
              website: data?.website,
            }
          };
          await updateContactById(contact.data.id, updatedData, result.data.access_token);
        }
      }
    }
  } catch (err) {
    logger.error("HubSpot sync failed during lead edit, continuing with local update", { error: err.message, leadId: id });
  }

  return await LeadsCampaign.findByIdAndUpdate(id, flatObject(data), { new: true });
}

export async function updateSearch(id, update) {
  const search = await LeadsSearch.findByIdAndUpdate(id, update, { new: true });
  if (!search) throw new HttpErrors.NotFound("Search not found");
  return search;
}

export async function deleteSearch(id) {
  const search = await LeadsSearch.findByIdAndDelete(id);
  if (!search) throw new HttpErrors.NotFound("Search not found");
  return search;
}

export async function getLeads(id) {
  return LeadsCampaign.find({
    campaign: id,
  });
}

export async function getLeadsIds(id) {
  const leadIds = await LeadsCampaign.aggregate([
    {
      $match: { campaign: new mongoose.Types.ObjectId(id), test: false },
    },
    {
      $group: {
        _id: null,
        leadIds: { $addToSet: { $toString: "$_id" } },
      },
    },
    {
      $project: {
        _id: 0,
        leadIds: 1,
      },
    },
  ]);
  if (leadIds.length > 0) {
    return leadIds[0].leadIds;
  }
  return [];
}

export async function getAllLeads() {
  try {
    const bounceLeads = await LeadsCampaign.find({ status: "bounced" });

    return bounceLeads;
  } catch (error) {
    throw error;
  }
}

export async function getBouncedEmails() {
  try {
    const bounceLeads = await LeadsCampaign.aggregate([
      {
        $match: { status: "bounced" },
      },
      {
        $group: {
          _id: null,
          emails: { $push: "$email" },
        },
      },
      {
        $project: {
          _id: 0,
          emails: 1,
        },
      },
    ]);

    return bounceLeads.length > 0 ? bounceLeads[0].emails : [];
  } catch (error) {
    console.error("Error retrieving bounced emails:", error);
    rollbar.error("Error retrieving bounced emails:", error);
  }
}

export async function getLeadsStatus(id) {
  const leads = await LeadsCampaign.find({
    campaign: id,
  }).select(["status", "bounced"]).lean();

  return leads.map((lead) => ({
    ...lead,
    status:
      lead?.bounced === true && lead?.status !== LeadStatus.Bounced
        ? LeadStatus.Bounced
        : lead?.status,
  }));
}

export async function getLeadsData(id) {
  return campaignService.leadCampaignStatus(id);
}

export async function findLeadById(id) {
  return fetchLeadByIdAndEmail(id);
}

export async function getLead(id) {
  return LeadsCampaign.findById(id).lean();
}

export async function deleteLead(data) {
  const { leads } = data;
  return LeadsCampaign.deleteMany({ _id: { $in: leads } });
}

export async function deleteLeadById(id) {
  try {
    const result = await LeadsCampaign.deleteOne({ _id: id });

    return result;
  } catch (error) {
    throw error;
  }
}
// #region saveLeadsToCampaign
export async function saveLeadsToCampaign(
  apolloData,
  user,
  campaignId,
  bounceStatus,
  workspaceId,
  checkDuplicates,
  phoneNumber,
  leadSavedId
) {
  const leadCampaign = await Campaign.findById(campaignId);
  let saved = 0;
  const creditCounts = 0;

  const lead = Array.isArray(apolloData) ? apolloData[0] : apolloData;
  if (!lead?.email) return;

  const email = lead.email.toLowerCase();

  const userId = new Types.ObjectId(user._id);
  const { isBlocked } = await isLeadBlocked(email, userId, workspaceId);
  if (isBlocked) return;

  const existingLead = await LeadsCampaign.exists({
    campaign: leadCampaign._id,
    email: apolloData.email,
  });

  if (existingLead && checkDuplicates) {
    return;
  }

  try {
    if (apolloData[0]?.email !== null) {
      let fetchLeads = [];
      if (phoneNumber) {
        fetchLeads = await fetchLeadDataPhone(apolloData);
      } else {
        fetchLeads = await fetchLeadData(apolloData);
      }

      const leadCampaignSaved = await LeadCampaignSaved.findOneAndUpdate(
        {
          _id: leadSavedId,
          processedEmails: { $ne: email }
        },
        {
          $addToSet: { processedEmails: email },
          $inc: {
            totalLeadsAdded: 1,
            ...(bounceStatus === "deliverable" &&
              { totalVerifyLeadsAdded: 1 })
          }
        },
        { new: true }
      );

      if (!leadCampaignSaved) {
        console.log("Lead already processed:", email);
        return;
      }

      if (leadCampaignSaved.list) {
        await saveLeadsInList(
          [{
            ...fetchLeads,
            validation_status: bounceStatus.toUpperCase()
          }],
          workspaceId,
          leadCampaignSaved.batchId,
          leadCampaignSaved,
          leadCampaignSaved.list,
          null,
          leadCampaignSaved.useBounce == true
        );
      }

      if (bounceStatus === "deliverable") {
        await saveToCampaign(leadCampaign, user, fetchLeads, workspaceId);
        await checkActiveLeadsCount(user, workspaceId);
        const leadsCount = 1;
        if (phoneNumber) {
          const leadCount = await billingService.findUserPlanUsage(workspaceId);
          const leadsCredits = leadCount?.leadsCredits;
          const deductLeadsCreditPhone = leadsCount
          if (leadsCredits > 0) {
            await deductLeadCredit(user, workspaceId, leadsCount);
            await deductVerifiedLeadCredit(user, workspaceId, leadsCount);
          }
        } else {
          await deductLeadCredit(user, workspaceId, leadsCount);
          await deductVerifiedLeadCredit(user, workspaceId, leadsCount);
        }
      }
      const updatedDoc = await LeadCampaignSaved.findById(leadSavedId);

      if (
        updatedDoc.totalLeads === updatedDoc.totalLeadsAdded &&
        updatedDoc.pendingEmails.length === 0
      ) {
        await LeadCampaignSaved.findByIdAndUpdate(
          leadSavedId,
          { status: "done" }
        );
      }
    }
  } catch (error) {
    console.error("Error processing lead:", error);
    rollbar.error("Error processing lead:", error);
  }
}

export async function storeData(
  apolloData,
  user,
  requestId,
  leadSavedId,
  bounceStatus,
  useBounce,
  leadType,
  workspaceId,
  phoneNumber
) {
  let deductCredits = 0;
  let savedDoc = await LeadSaved.findById(leadSavedId);
  const { sortedLeads, skipLeads } = await dataSorting(
    apolloData,
    user,
    workspaceId,
    phoneNumber,
    bounceStatus
  );

  if (sortedLeads.length === 0) {
    await LeadSaved.findByIdAndUpdate(savedDoc._id, { $inc: { emptyLead: 1 } });
    return;
  }

  // Separate leads into new and existing (by email)
  const existingEmails = new Set(savedDoc.data?.map(lead => lead.email).filter(Boolean));
  const newLeads = [];
  const updatePromises = [];

  for (const lead of sortedLeads) {
    if (lead.email && existingEmails.has(lead.email)) {
      // Update only validation_status for existing leads
      updatePromises.push(
        LeadSaved.updateOne(
          { _id: savedDoc._id, 'data.email': lead.email },
          { $set: { 'data.$.validation_status': lead.validation_status } }
        )
      );
    } else {
      // Add as new lead
      newLeads.push({
        ...lead,
        leadCreditDeducted: false,
        verifiedCreditDeducted: false,
      });
    }
  }

  // Execute validation_status updates
  if (updatePromises.length > 0) {
    await Promise.all(updatePromises);
  }

  // Add new leads
  if (newLeads.length > 0) {
    await LeadSaved.findByIdAndUpdate(savedDoc._id, {
      $push: { data: { $each: newLeads, $position: 0 } },
      skipLeads: (savedDoc.skipLeads || 0) + skipLeads,
      $inc: { totalLeadsAdded: newLeads.length }
    });
  } else {
    // Update skipLeads even if no new leads added
    await LeadSaved.findByIdAndUpdate(savedDoc._id, {
      skipLeads: (savedDoc.skipLeads || 0) + skipLeads
    });
  }
  await saveLeadsInList(sortedLeads, workspaceId, leadSavedId, savedDoc, savedDoc?.list, null, useBounce);

  if (useBounce) {
    const leadCount = await billingService.findUserPlanUsage(workspaceId);
    const leadsCredits = leadCount?.leadsCredits;
    const emails = sortedLeads
      .map(lead => lead?.email)
      .filter(Boolean);

    if (emails.length === 0) return;

    const updateResult = await LeadSaved.updateOne(
      { _id: savedDoc._id },
      {
        $set: {
          'data.$[lead].leadCreditDeducted': true,
          'data.$[lead].verifiedCreditDeducted': true
        }
      },
      {
        arrayFilters: [
          {
            'lead.email': { $in: emails },
            'lead.leadCreditDeducted': { $ne: true },
            'lead.verifiedCreditDeducted': { $ne: true }
          }
        ]
      }
    );

    const deductedCount = updateResult.modifiedCount || 0;

    if (deductedCount > 0 && leadsCredits > 0) {
      await deductLeadCredit(user, workspaceId, deductedCount);
      await deductVerifiedLeadCredit(user, workspaceId, deductedCount);
    }
  } else {
    const leadsCount = newLeads.length;
    await deductLeadCredit(user, workspaceId, leadsCount);
  }
  deductCredits++;

  savedDoc = await LeadSaved.findById(leadSavedId);
  if (savedDoc.totalLeads == savedDoc.totalLeadsAdded && savedDoc.pendingEmails.length === 0) {
    await LeadSaved.findByIdAndUpdate(leadSavedId, { status: "done" });
  }
  //updateRequest(requestId, { usedCredits: deductCredits }, true);
}


export async function updateMany(filter, data) {
  return LeadsCampaign.updateMany(filter, flatObject(data), {
    new: true,
  });
}

export async function updateLead(id, data) {
  return LeadsCampaign.findByIdAndUpdate(id, flatObject(data), {
    new: true,
  });
}

export async function updateLeadLinkedinStatus(leadId, action, accountInfo) {
  let statusEntry;

  if (action === LeadStatus.linkedinInvitationSent || action === LeadStatus.linkedinMessageSent || action === LeadStatus.linkedinInMailSent) {
    statusEntry = [action, ...accountInfo];
  } else if (action === LeadStatus.linkedinInvitationAccepted) {
    statusEntry = [action];
  } else {
    throw new Error("Invalid action type");
  }
  await LeadsCampaign.findByIdAndUpdate(
    leadId,
    { $push: { linkedinStatus: statusEntry } },
    { new: true }
  );
}

export async function moveToCampaign(campaign, data) {
  const { leads, fromCampaign } = data;

  const [toCampaignName, fromCampaignName] = await Promise.all([
    Campaign.findById(campaign).select('name').exec(),
    Campaign.findById(fromCampaign).select('name').exec(),
  ]);

  const updatedLeads = await updateMany(
    { _id: { $in: leads } },
    { campaign, status: LeadStatus.NotContacted }
  );

  const fromCampaignLogMessage = `(${leads.length}) leads transferred to "${toCampaignName.name}"`;
  const toCampaignLogMessage = `(${leads.length}) leads transferred from "${fromCampaignName.name}"`;

  await Promise.all([
    campaignService.createCampaignLog({
      campaignId: campaign,
      logMessage: toCampaignLogMessage,
    }),
    campaignService.createCampaignLog({
      campaignId: fromCampaign,
      logMessage: fromCampaignLogMessage,
    }),
  ]);

  return updatedLeads;
}

const waitimeCalculator = async (dataSize) => {
  let waitTime
  if (dataSize < 5) {
    waitTime = 50000
  } else if (dataSize < 50) {
    waitTime = 90000
  }
  else {
    const baseDataSize = 2000;  // Base data size (2000 items)
    const baseTime = 1400000;    // Base time for 2000 items (20 minutes in ms)
    const minWaitTime = 300000;  // Minimum wait time (5 minutes in ms)

    // Calculate the waiting time based on the data size
    waitTime = (dataSize / baseDataSize) * baseTime;

    // Ensure that the waiting time is at least the minimum wait time
    waitTime = Math.max(waitTime, minWaitTime);


  }

  return waitTime;

}

// #region Add to Campaign
export async function addToCampaign(data, usersId) {
  const {
    campaignId,
    name,
    leads,
    checkDuplicates,
    workspaceId,
    useBounce,
    dataSelected,
    batchId,
    all_results,
    page_size = 25,
    start,
    end,
    totalSelected,
    query,
    phoneNumber
  } = data;
  const requiredCredits = all_results ? totalSelected : leads?.length;
  const hasEnoughCredits = await checkIfUserHasEnoughLeadCredits(workspaceId, requiredCredits);
  if (!hasEnoughCredits) {
    throw new HttpErrors.BadRequest("Insufficient lead credits in your plan. Please upgrade your plan.");
  }

  const campaign = await Campaign.findById(campaignId);
  const user = await User.findById({ _id: usersId })
  const queryString = typeof query === "string" ? query : JSON.stringify(query);
  const queryHash = crypto.createHash("md5").update(queryString).digest("hex");

  if (all_results) {
    const listId = await getOrCreateList(user, workspaceId);
    const newData = await extractQueryData(query, all_results, page_size, totalSelected, start, end);
    const deductLeadCreditPhone = totalSelected;
    await LeadCampaignSaved.create({
      name: `Campaign [${name}]`,
      user,
      workspaceId,
      campaign: campaignId,
      status: "pending",
       batchId,
      totalLeads: totalSelected + 1,
       query,
      queryHash,
      campaignDetails: JSON.stringify(campaign),
      useBounce,
      phoneNumber,
      checkDuplicates,
      list: listId
    });

    const userObj = user.toObject();
    const jobsData = [];
    const currentPage = start;
    const currentBatchSize = 100;
    const jobData = {
      data: {
        user: userObj,
        batchId,
        workspaceId,
        useBounce,
        campaignId,
        checkDuplicates,
        campagin: campaign,
        phoneNumber,
        listId,
        queryHash,
        data: {
          ...query,
          start,
          end,
          totalSelected,
          listId,
        },
        newData: {
          ...newData,
          startFrom: currentPage,
          per_page: currentBatchSize,
        },
      },
    };
    jobsData.push(jobData);

    const saveCSV = true;
    console.log('its running from 2nd')
  await processRequests(jobsData, saveCSV, workspaceId, batchId, user, useBounce, campaignId, campaign, phoneNumber, query, queryHash, listId);
    const message = " Leads Importing in Process...";
    return message;
  }

  const listId = await getOrCreateList(user, workspaceId);

  if (!useBounce) {
    if (!dataSelected || dataSelected.length === 0) {
      throw new HttpErrors.NotFound("No leads selected for import");
    }
    const leadsArray = Array.isArray(leads) ? leads : [leads];
    const fetchedLeads = await fetchMultipleLeadsByIdAndEmail(leadsArray);

    if (!fetchedLeads || fetchedLeads.length === 0) {
      throw new HttpErrors.NotFound("No leads found in database for import");
    }
    let filteredDataSelected = [];
    if (phoneNumber) {
      filteredDataSelected = fetchedLeads
        .filter((lead) => lead?.email)
        .map(filterLeadDataCampaignPhone);
    } else {
      filteredDataSelected = fetchedLeads
        .filter((lead) => lead?.email)
        .map(filterLeadDataCampaign);
    }
    const uniqueLeadsArray = Array.from(
      new Map(filteredDataSelected.map(item => [item?.email, item])).values()
    );

    let leadsToSave = uniqueLeadsArray;
    if (checkDuplicates) {
      leadsToSave = await duplicateCheck(campaignId, uniqueLeadsArray, workspaceId);
      if (leadsToSave.length === 0) {
        return { message: "No new leads to import. All leads already exist in the campaign." };
      }
    }
    const leadCampaignSaved = await LeadCampaignSaved.create({
      name: `Campaign [${name}]`,
      user,
      workspaceId,
      campaign: campaignId,
      status: "pending",
      batchId,
      totalLeads: leadsToSave.length,
      campaignDetails: JSON.stringify(campaign),
      useBounce,
      queryHash,
      list: listId
    });
    const leadsResponse = await saveToCampaignData(
      leadsToSave,
      campaign,
      user,
      workspaceId,
      phoneNumber,
      batchId,
      listId
    );

    // Update LeadCampaignSaved status to "done" for individual leads without bounce
    await LeadCampaignSaved.findOneAndUpdate(
      { batchId },
      { status: "done" },
      { new: true }
    );

    await deductLeadCreditAdvance(workspaceId, leadsToSave.length);
    return leadsResponse;
  }
  const campaignObj = await campaignService.getCampaign({
    _id: campaignId,
    workspaceId,
  });
  if (!campaignObj) throw new HttpErrors.NotFound("Campaign not found");

  const saveLeads = await checkAlreadyExist(
    campaignObj,
    workspaceId,
    leads,
    checkDuplicates
  );

  if (!saveLeads.length) {
    return { message: "No new leads to import. All leads already exist in the campaign." };
  }

  const leadCampaignSaved = await LeadCampaignSaved.create({
    name: `Campaign [${name}]`,
    user,
    workspaceId,
    campaign: campaignId,
    status: "pending",
    batchId,
    totalLeads: saveLeads.length,
    campaignDetails: JSON.stringify(campaign),
    useBounce,
    queryHash,
    list: listId
  });

  await LeadCampaignSaved.findOneAndUpdate(
    { batchId },
    {
      leadIds: saveLeads,
    },
    { new: true }
  );

  const userObj = user.toObject();
  const monitorRequest = await createRequest({
    user,
    requestType: "Add to Campaign",
    status: "In Progress",
    leadsCount: saveLeads?.length,
    totalRequest: Math.ceil(saveLeads?.length / 1),
  });
  const jobsData = saveLeads.map((id) => ({
    name: "apolloLookUpJob",
    data: {
      id,
      user: { ...userObj },
      requestId: monitorRequest?._id,
      leadsCount: saveLeads,
      campaignId,
      workspaceId,
      useBounceSelect: useBounce,
      checkDuplicates,
      phoneNumber,
      leadSavedId: leadCampaignSaved._id
    },
    opts: {
      attempts: 1,
      removeOnComplete: {
        age: 3600,
        count: 10,
      },
      removeOnFail: {
        age: 24 * 3600,
      },
    },
  }));

  await cacheLeadLookupQueue.addBulk(jobsData, { attempts: 1 });
  const ETC = await waitimeCalculator(leads?.length);
  const message = "Leads Importing in Process...";
  return { message, ETC: ETC * 2.2 };
}

export async function checkActiveLeadsCount(user, workspaceId) {
  const workspace = await WorkSpace.findById({ _id: workspaceId });
  const { activeLeads } = await billingService.findUserPlanUsage(workspace);
  const usedActiveLeads = await uniboxService.getUserLeadsCount({ workspace });

  if (usedActiveLeads >= activeLeads) {
    throw new HttpErrors.BadRequest("Insufficient active leads credit balance");
  }
}

export function verifyLeads(array, key, value) {
  if (array.length <= 0) return false;

  return array.some((item) => item[key] === value);
}

export async function saveToCampaign(
  campaign,
  createdBy,
  fetchLeads,
  workspaceId
) {
  return LeadsCampaign.create({
    ...resetLeadForFreshCampaignInsert(fetchLeads, {
      campaign,
      createdBy,
      workspaceId,
    }),
  });
}

export async function checkActiveLeadsCountLead(user, addedLeads, workspaceId) {
  const workspace = await WorkSpace.findById({ _id: workspaceId });
  const { activeLeads } = await billingService.findUserPlanUsage(workspace);
  //const usedActiveLeads = await uniboxService.getUserLeadsCount({ workspace });
  //const totalLeads = usedActiveLeads + addedLeads;
  if (addedLeads > activeLeads) {
    throw new HttpErrors.BadRequest("Insufficient active leads credit balance");
  }
}

export async function duplicateCheck(campaignId, filteredDataSelected, workspaceId) {
  const leadsData = filteredDataSelected;
  const emailRegex = /^[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,4}$/;
  const leads = [];
  for (const lead of leadsData) {
    if (lead.email && emailRegex.test(lead.email)) {
      const existingLead = await LeadsCampaign.exists({
        workspaceId: workspaceId,
        email: lead.email,
      });
      if (!existingLead) {
        leads.push({
          ...lead,
        });
      }
    }
  }
  return leads;
}

export async function saveToCampaignData(
  leads,
  campaign,
  user,
  workspaceId,
  // checkDuplicates,
  phoneNumber,
  batchId,
  listId
) {
  const value = false;
  let blockedLeads = 0;
  let bounceLeads = 0;
  let globalBlockedleads = 0;
  const findSavedObj = await LeadCampaignSaved.findOne({ batchId });
  const campaignData = await Campaign.findById(campaign);
  const campaignSchedule =
    campaignData.activeSchedule[campaignData.activeSchedule.length - 1];
  const currentDate = moment().toDate();
  if (
    currentDate <= campaignSchedule.To &&
    campaignData.status === "completed"
  ) {
    try {
      await campaignService.updateCampaign(campaignData._id, {
        status: CampaignStatus.Active,
      });
    } catch (error) {
    }
  }
  const originalEmails = leads.map((data) => data?.email);
  const originalDomains = leads.map((data) => data?.email?.split("@")[1]);
  const results = await Promise.allSettled([
    warmupService.getBlockedEmails(workspaceId, originalEmails),
    warmupService.getBlockedGlobalEmails(originalEmails),
    warmupService.getBlockedDomains(workspaceId, originalDomains),
    warmupService.getBlockedGlobalDomains(originalDomains),
  ]);

  const [blockedEmailsResult, globalBlockedEmailsResult, blockedDomainsResult, globalBlockedDomainsResult] = results;
  const blockedEmailSet = blockedEmailsResult?.status === 'fulfilled' ? new Set(blockedEmailsResult?.value) : new Set();
  const globalBlockedEmailSet = globalBlockedEmailsResult?.status === 'fulfilled' ? new Set(globalBlockedEmailsResult?.value) : new Set();
  const blockedDomainSet = blockedDomainsResult?.status === 'fulfilled' ? new Set(blockedDomainsResult?.value) : new Set();
  const globalBlockedDomainSet = globalBlockedDomainsResult?.status === 'fulfilled' ? new Set(globalBlockedDomainsResult?.value) : new Set();

  const filterLeads = _.compact(
    leads.map((data) => {
      const leadEmail = data?.email;
      const leadEmailDomain = leadEmail?.split("@")[1];

      if (
        blockedDomainSet?.has(leadEmailDomain) ||
        globalBlockedDomainSet?.has(leadEmailDomain)
      ) {
        globalBlockedDomainSet?.has(leadEmailDomain)
          ? globalBlockedleads++
          : blockedLeads++;
        return null;
      }
      if (
        blockedEmailSet?.has(leadEmail) ||
        globalBlockedEmailSet?.has(leadEmail)
      ) {
        globalBlockedEmailSet?.has(leadEmail)
          ? globalBlockedleads++
          : blockedLeads++;
        return null;
      }

      const leadData = {
        ...data,
        campaign: campaign,
        createdBy: user,
        workspaceId: workspaceId,
      };
      if (value === true) {
        leadData.test = true;
      }

      if (data?.remainingData) {
        const remainingDataVariables = data?.remainingData?.map(
          ({ variableTitle, variableValue, type, textType, textValue }) => ({
            variableTitle,
            variableValue,
            type,
            textType,
            textValue,
          })
        );

        leadData.variables = leadData?.variables
          ? leadData.variables.concat(remainingDataVariables)
          : remainingDataVariables;
      }

      return leadData;
    })
  );
  const currentTotalLeadsAdded = findSavedObj?.useBounce == true ? findSavedObj?.totalVerifyLeadsAdded : findSavedObj?.totalLeadsAdded || 0;
  const totalLeads = findSavedObj?.totalLeads || 0;
  const remainingLeads = totalLeads - currentTotalLeadsAdded;
  const leadsToInsert = filterLeads.slice(0, remainingLeads);
  const checkEmailVerify = findSavedObj?.useBounce == true ? leadsToInsert : leadsToInsert;

  const totalLeadsToAdded = checkEmailVerify.length;
  await checkActiveLeadsCountLead(user, totalLeadsToAdded, workspaceId);
  await deductLeadCredit(user, workspaceId, totalLeadsToAdded);

  if (findSavedObj?.useBounce == true) {
    await LeadCampaignSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: { totalVerifyLeadsAdded: leadsToInsert?.length }
      },
      { new: true, upsert: true }
    );
    const leadsResponse = await LeadsCampaign.insertMany(
      checkEmailVerify.map(({ id, ...rest }) => resetLeadForFreshCampaignInsert(rest))
    );
    if (listId) {
      const filteredDataSelected = checkEmailVerify.map(({ campaign, createdBy, workspaceId, ...rest }) => rest);
      await saveLeadsInList(filteredDataSelected, workspaceId, batchId, findSavedObj, listId, null, true);
    }
    return leadsResponse;
  } else {
    await LeadCampaignSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: { totalLeadsAdded: leadsToInsert?.length }
      },
      { new: true, upsert: true }
    );
    const leadsResponse = await LeadsCampaign.insertMany(
      checkEmailVerify.map(({ id, ...rest }) => resetLeadForFreshCampaignInsert(rest))
    );
    if (listId) {
      const filteredDataSelected = checkEmailVerify.map(({ campaign, createdBy, workspaceId, ...rest }) => rest);
      await saveLeadsInList(filteredDataSelected, workspaceId, batchId, findSavedObj, listId);
    }
    return leadsResponse;
  }
}



export async function saveLeadsInList(filteredDataSelected, workspaceId, batchId, findSavedObj, listId, validationResults = null, useBounce = false) {
  const filteredEmails = filteredDataSelected.map(item => item.email).filter(Boolean);

  if (filteredEmails.length === 0) return;
  let targetLists = [listId];
  if (findSavedObj?.targetListIds && findSavedObj.targetListIds.length > 0) {
    targetLists = findSavedObj.targetListIds;
  }
  for (const currentListId of targetLists) {
    const existingData = await BatchCsvData.find(
      { batchId, "data.email": { $in: filteredEmails }, list: currentListId },
      { "data.email": 1 }
    ).lean();

    const existingEmails = new Set(existingData.map(item => item.data.email));
    const uniqueData = filteredDataSelected.filter(item => item.email && !existingEmails.has(item.email));

    if (uniqueData.length === 0) continue;

    const validatedMap = new Map();
    const pendingSet = new Set();

    if (validationResults) {
      if (Array.isArray(validationResults.validated)) {
        for (const v of validationResults.validated) {
          if (v && v.email) {
            validatedMap.set(v.email.toLowerCase(), (v.status || '').toUpperCase());
          }
        }
      }

      if (Array.isArray(validationResults.pending)) {
        for (const p of validationResults.pending) {
          if (typeof p === 'string') pendingSet.add(p.toLowerCase());
          else if (p && p.email) pendingSet.add(p.email.toLowerCase());
        }
      }
    }

    const bulkData = uniqueData.map(item => {
      // Determine validation status
      let validationStatus;
      const emailLower = (item.email || '').toLowerCase();

      if (validatedMap.has(emailLower)) {
        validationStatus = validatedMap.get(emailLower);
      } else if (pendingSet.has(emailLower)) {
        validationStatus = 'PENDING';
      } else {
        if (!useBounce) {
          validationStatus = 'NOT_VALIDATED'; // No validation requested
        } else {
          validationStatus = item.validation_status || 'PENDING'; // Use provided status or default to PENDING
        }
      }

      return {
        updateOne: {
          filter: { batchId, "data.email": item.email },
          update: {
            $set: {
              workspaceId,
              batchId,
              createdAt: new Date(),
              updatedAt: new Date(),
              csvId: new mongoose.Types.ObjectId(findSavedObj._id),
              queryHash: findSavedObj.queryHash,
              list: listId,
              ...(findSavedObj?.source ? {source: findSavedObj.source}:{}),
              data: {
                ...item,
                validation_status: validationStatus
              },
            },
          },
          upsert: true,
        },
      };
    });

    await performBulkWriteWithRetry(bulkData);
  }
}

export async function addToList({ listId, leads, dataSelected, workspaceId }, user) {
  try {
    if (!listId) throw new Error('List ID is required');
    if (!workspaceId) throw new Error('Workspace ID is required');
    if (!Array.isArray(leads)) throw new Error('Leads must be an array');
    if (!Array.isArray(dataSelected)) throw new Error('Data selected must be an array');

    const requiredCredits = leads.length;
    const hasEnoughCredits = await checkIfUserHasEnoughLeadCredits(workspaceId, requiredCredits);
    if (!hasEnoughCredits) {
      throw new HttpErrors.BadRequest("Insufficient lead credits in your plan. Please upgrade your plan.");
    }

    const list = await List.findOne({ _id: listId, workspaceId });
    const existingLeadsCount = await LeadsList.countDocuments({ list: listId });

    const existingLeads = await LeadsList.find({
      list: listId,
      leadId: { $in: leads }
    });
    const existingLeadIds = existingLeads.map(lead => lead.leadId);
    const newLeads = leads.filter(leadId => !existingLeadIds.includes(leadId));

    const leadsToInsert = newLeads.map(leadId => {
      const userData = dataSelected.find(data => data.id === leadId);

      if (!userData) {
        console.log(`No user data found for lead ID: ${leadId}`);
        return null;
      }

      const transformedEmploymentHistory = userData.employment_history?.map(emp => ({
        organizationName: emp.organization_name,
        title: emp.title,
        startDate: emp.start_date ? new Date(emp.start_date) : undefined,
        endDate: emp.end_date ? new Date(emp.end_date) : undefined,
        current: emp.current
      }));

      return {
        list: listId,
        leadId,
        createdBy: user._id,
        workspaceId,
        firstName: userData.first_name,
        lastName: userData.last_name,
        email: userData.email,
        title: userData.title,
        country: userData.country,
        linkedinUrl: userData.linkedin_url,
        photoUrl: userData.photo_url,
        organization: userData.organization ? {
          id: userData.organization.id,
          name: userData.organization.name,
          industry: userData.organization.industry,
          website: userData.organization.website_url,
          linkedinUrl: userData.organization.linkedin_url,
          employeeCount: userData.organization.estimated_num_employees,
        } : null,
        employmentHistory: transformedEmploymentHistory
      };
    }).filter(lead => lead !== null);

    if (leadsToInsert.length === 0) {
      return {
        leadsAdded: 0,
        duplicateLeads: leads.length,
        totalLeadsInList: existingLeadsCount
      };
    }

    const insertedLeads = await LeadsList.insertMany(leadsToInsert);
    await List.findByIdAndUpdate(listId, {
      leadCount: existingLeadsCount + insertedLeads.length
    });

    return {
      leadsAdded: insertedLeads.length,
      duplicateLeads: leads.length - insertedLeads.length,
      totalLeadsInList: existingLeadsCount + insertedLeads.length
    };

  } catch (error) {
    console.error('Error adding leads to list:', {
      error: error.message,
      stack: error.stack,
      listId,
      workspaceId,
      userId: user?._id
    });

    if (error.message.includes('List not found')) {
      throw new Error(`List not found. Please verify the list ID (${listId}) and workspace ID (${workspaceId}) are correct.`);
    }

    throw new Error(`Failed to add leads to list: ${error.message}`);
  }
}

export async function findPhone(array) {
  if (array.length <= 0) return "";

  const key = LeadFind.PhoneKey;
  const value = LeadFind.Verify;
  const foundItem = array.find((item) => item[key] === value);

  if (foundItem) return foundItem.number;
  else return array[0].number;
}

export async function saveToCampaignProcess({ workspaceId, batchId, user, response, useBounce, campaignId, campagin, checkDuplicates, phoneNumber, listId }) {
  let filteredDataSelected = [];
  if (phoneNumber) {
    filteredDataSelected = response
      ?.filter((lead) => lead?.email)
      .map(filterLeadDataCampaignPhone);
  } else {
    filteredDataSelected = response
      ?.filter((lead) => lead?.email)
      .map(filterLeadDataCampaign);
  }
  const uniqueLeadsArray = Array.from(
    new Map(filteredDataSelected.map(item => [item?.email, item])).values()
  );
  const parentJob = await LeadCampaignSaved.findOne({ batchId })
    .select('chunkModeEnabled totalLeadsProcessed totalLeads')
    .lean();
  const shouldTrackProcessedOnParent = !parentJob?.chunkModeEnabled;

  if (useBounce && parentJob) {
    const alreadyProcessed = parentJob.totalLeadsProcessed || 0;
    const requested = parentJob.totalLeads || 0;
    if (requested > 0 && alreadyProcessed >= requested) {
      return;
    }
    const remaining = requested - alreadyProcessed;
    if (remaining > 0 && remaining < filteredDataSelected.length) {
      filteredDataSelected = filteredDataSelected.slice(0, remaining);
    }
  }
  const incrementCampaignProcessedCount = async (count) => {
    if (!shouldTrackProcessedOnParent || !count || count <= 0) {
      return;
    }

    await LeadCampaignSaved.findOneAndUpdate(
      { batchId },
      {
        $inc: {
          totalLeadsProcessed: count
        }
      }
    );
  };
  let chunkSize = 10000;
  if (checkDuplicates && useBounce) {
    const leads = await duplicateCheck(campaignId, filteredDataSelected, workspaceId);
    if (leads?.length === 0) {
      return;
    }

    console.log(`🚀 Real-time campaign validation for batch ${batchId}: ${leads.length} leads`);

    // 🔧 FIX: Update totalLeadsAdded with FETCHED leads count for worker stopping logic
    if (shouldTrackProcessedOnParent) {
      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $inc: {
            totalLeadsProcessed: leads.length
          }
        }
      );
    }

    // Extract emails for validation
    const emails = leads.map(lead => lead.email).filter(Boolean);
    if (emails.length === 0) { return; }

    const deliverable = [];
    const pending = [];
    let reoonTaskId;

    const validationResult = await checkEmailStatusFromSuccessAIRust(emails);

    if (validationResult.validated && validationResult.validated.length > 0) {
      const validatedMap = new Map(
        validationResult.validated.map(v => [v.email.toLowerCase(), v.status.toLowerCase()])
      );

      const deliverableLeads = leads.filter(lead => {
        const status = validatedMap.get(lead.email.toLowerCase());
        return status === "deliverable";
      });

      deliverable.push(...deliverableLeads);
    }

    if (validationResult.pending && validationResult.pending.length >= 0) {
      const validationResultSuccessAi = await checkEmailStatusFromSuccessAI(validationResult.pending);

      if (validationResultSuccessAi.validated && validationResultSuccessAi.validated.length > 0) {
        const validatedMap = new Map(
          validationResultSuccessAi.validated.map(v => [v.email.toLowerCase(), v.status.toLowerCase()])
        );

        const deliverableLeads = leads.filter(lead => {
          const status = validatedMap.get(lead.email.toLowerCase());
          return status === "deliverable";
        });

        deliverable.push(...deliverableLeads);
      }

      pending.push(...validationResultSuccessAi.pending);
      reoonTaskId = validationResultSuccessAi?.reoonTaskId;
    }

    // 💾 Save ALL leads to BatchCsvData with validation status (if listId exists)
    if (listId) {
      const findSavedObj = await LeadCampaignSaved.findOne({ batchId });
      let filteredDataSelected = leads.map(({ campaign, createdBy, workspaceId, ...rest }) => rest);
      await saveLeadsInList(filteredDataSelected, workspaceId, batchId, findSavedObj, listId, validationResult, true);
      console.log(`💾 Saved ${leads.length} leads to BatchCsvData with validation status`);
    }


    if (deliverable.length > 0) {
      console.log(`✅ Saving ${deliverable.length} immediately deliverable leads to campaign`);
      await saveToCampaignData(
        deliverable,
        campagin,
        user,
        workspaceId,
        phoneNumber,
        batchId,
        null, // Don't save to BatchCsvData again - already done above
        false // Imported leads will be counted when they are actually saved
      );

      // Deduct credits for validated leads
      await deductVerifiedLeadCredit(user, workspaceId, deliverable.length);
    }

    // 2. Track pending emails for later processing
    if (pending.length > 0) {

      const pendingLeadsData = leads.filter(lead =>
        pending.includes(lead.email)
      );

      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $addToSet: {
            pendingEmails: {
              $each: pendingLeadsData.map(lead => ({
                email: normalizeEmail(lead.email),
                validationProvider: "reoon",
                reoonTaskId,
                leadData: lead
              }))
            }
          },
          $set: {
            phoneNumber
          }
        }
      );

      // 🔄 Check if batch polling already exists
      const existingBatchJob = await checkExistingBatchPolling(batchId);

      if (!existingBatchJob) {
        console.log(`🚀 Starting batch-level polling for batch ${batchId}`);
        // Start ONE batch-level polling job
        const pollingJobData = {
          campaignId,
          workspaceId,
          batchId,
          user,
          attemptCount: 1
        };
        await addValidatedPollingJob('campaignExportValidation', pollingJobData, {
          delay: getSuccessAIPollDelay(pending.length),
          attempts: 1,
          removeOnComplete: {
            age: 3600,
            count: 10,
          },
          removeOnFail: {
            age: 24 * 3600,
          },
        }, 'saveToCampaignProcess.pendingBatch.start');
      } else {
        console.log(`⏰ Batch polling already exists for batch ${batchId}`);
      }
    }

    return;
  } else if (checkDuplicates && !useBounce) {
    await incrementCampaignProcessedCount(uniqueLeadsArray.length);
    const leads = await duplicateCheck(campaignId, uniqueLeadsArray, workspaceId);
    if (leads.length === 0) {
      return;
    }
    const leadsResponse = await saveToCampaignData(
      leads,
      campagin,
      user,
      workspaceId,
      checkDuplicates,
      batchId,
      listId
    );
    return leadsResponse;
  } else if (!checkDuplicates && useBounce) {
    console.log(`🚀 Real-time campaign validation for batch ${batchId}: ${filteredDataSelected.length} leads (no duplicates check)`);

    // 🔧 FIX: Update totalLeadsAdded with FETCHED leads count for worker stopping logic
    if (shouldTrackProcessedOnParent) {
      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $inc: {
            totalLeadsProcessed: filteredDataSelected.length
          }
        }
      );
    }

    // Extract emails for validation
    const leads = filteredDataSelected;
    const emails = leads.map(lead => lead.email).filter(Boolean);
    if (emails.length === 0) { return; }

    const deliverable = [];
    const pending = [];
    let reoonTaskId;

    const validationResult = await checkEmailStatusFromSuccessAIRust(emails);

    if (validationResult.validated && validationResult.validated.length > 0) {
      const validatedMap = new Map(
        validationResult.validated.map(v => [v.email.toLowerCase(), v.status.toLowerCase()])
      );

      const deliverableLeads = leads.filter(lead => {
        const status = validatedMap.get(lead.email.toLowerCase());
        return status === "deliverable";
      });

      deliverable.push(...deliverableLeads);
    }

    if (validationResult.pending && validationResult.pending.length >= 0) {
      const validationResultSuccessAi = await checkEmailStatusFromSuccessAI(validationResult.pending);

      if (validationResultSuccessAi.validated && validationResultSuccessAi.validated.length > 0) {
        const validatedMap = new Map(
          validationResultSuccessAi.validated.map(v => [v.email.toLowerCase(), v.status.toLowerCase()])
        );

        const deliverableLeads = leads.filter(lead => {
          const status = validatedMap.get(lead.email.toLowerCase());
          return status === "deliverable";
        });

        deliverable.push(...deliverableLeads);
      }

      pending.push(...validationResultSuccessAi.pending);
      reoonTaskId = validationResultSuccessAi?.reoonTaskId;
    }

    // 💾 Save ALL leads to BatchCsvData with validation status (if listId exists)
    if (listId) {
      const findSavedObj = await LeadCampaignSaved.findOne({ batchId });
      const filteredDataSelected = leads.map(({ campaign, createdBy, workspaceId, ...rest }) => rest);
      await saveLeadsInList(filteredDataSelected, workspaceId, batchId, findSavedObj, listId, validationResult, true);
      console.log(`💾 Saved ${leads.length} leads to BatchCsvData with validation status`);
    }


    if (deliverable.length > 0) {
      console.log(`✅ Saving ${deliverable.length} immediately deliverable leads to campaign`);
      await saveToCampaignData(
        deliverable,
        campagin,
        user,
        workspaceId,
        phoneNumber,
        batchId,
        null, // Don't save to BatchCsvData again - already done above
        false // Imported leads will be counted when they are actually saved
      );

      // Deduct credits for validated leads
      await deductVerifiedLeadCredit(user, workspaceId, deliverable.length);
    }

    // 2. Track pending emails for later processing
    if (pending.length > 0) {

      const pendingLeadsData = leads.filter(lead =>
        pending.includes(lead.email)
      );

      await LeadCampaignSaved.findOneAndUpdate(
        { batchId },
        {
          $addToSet: {
            pendingEmails: {
              $each: pendingLeadsData.map(lead => ({
                email: lead.email,
                validationProvider: "reoon",
                reoonTaskId,
                leadData: lead
              }))
            }
          },
          $set: {
            phoneNumber
          }
        }
      );

      // 🔄 Check if batch polling already exists
      const existingBatchJob = await checkExistingBatchPolling(batchId);

      if (!existingBatchJob) {
        console.log(`🚀 Starting batch-level polling for batch ${batchId}`);
        // Start ONE batch-level polling job
        const pollingJobData = {
          campaignId,
          workspaceId,
          batchId,
          user,
          attemptCount: 1
        };
        await addValidatedPollingJob('campaignExportValidation', pollingJobData, {
          delay: getSuccessAIPollDelay(pending.length),
          attempts: 1,
          removeOnComplete: {
            age: 3600,
            count: 10,
          },
          removeOnFail: {
            age: 24 * 3600,
          },
        }, 'saveToCampaignProcess.noDuplicate.pendingBatch.start');
      } else {
        console.log(`⏰ Batch polling already exists for batch ${batchId}`);
      }
    }

    return;
  } else {
    const leads = uniqueLeadsArray;
    await incrementCampaignProcessedCount(leads.length);
    const leadsResponse = await saveToCampaignData(
      leads,
      campagin,
      user,
      workspaceId,
      checkDuplicates,
      batchId,
      listId
    );
    return leadsResponse;
  }

}

const MAX_RETRIES = 3;
const RETRY_DELAY = 100;

const performBulkWriteWithRetry = async (bulkData, retryCount = 0, Model) => {
  const ActiveModel = Model || BatchCsvData;
  try {
    // 6️⃣ Perform bulk write with timeout and retry logic
    await ActiveModel.bulkWrite(bulkData, {
      ordered: false,
      maxTimeMS: 60000, // 60 seconds timeout
      writeConcern: { w: 1, j: true, wtimeout: 25000 } // 25 seconds write timeout
    });
  } catch (error) {
    if ((error.name === 'MongoTimeoutError' || error.code === 50) && retryCount < MAX_RETRIES) {
      console.log(`⏰ Bulk write timeout, retrying... (${retryCount + 1}/${MAX_RETRIES})`);

      // Exponential backoff delay
      const delay = RETRY_DELAY * Math.pow(2, retryCount);
      await new Promise(resolve => setTimeout(resolve, delay));

      return performBulkWriteWithRetry(bulkData, retryCount + 1, ActiveModel);
    }
    throw error; // Re-throw if not a timeout error or max retries reached
  }
};


export async function saveToCsv({ workspaceId, batchId, user, response, useBounce, phoneNumber, csvId, listId, listStatus, queryHash, allListIds = [], skipQuickValidation = false }) {
  try {

    let filteredDataSelected = [];
    if (phoneNumber) {
      filteredDataSelected = response?.map(filterLeadDataPhone);
    } else {
      filteredDataSelected = response?.map(filterLeadData);
    }

    if (useBounce) {
      // Real-time validation approach
      return await validateAndSaveRealTime({
        workspaceId,
        batchId,
        user,
        response: filteredDataSelected,
        phoneNumber,
        csvId,
        listId,
        listStatus,
        queryHash
      });
    }

    // Non-bounce path (original logic)
    let findSavedObj = await LeadSaved.findOne({ batchId });

    if (findSavedObj) {
      await (async () => {

        try {
          // 1️⃣ Extract emails from filteredDataSelected
          const filteredEmails = filteredDataSelected.map(item => item.email).filter(Boolean);

          if (filteredEmails.length === 0) {
            return;
          }

          // 2️⃣ Query only the emails that exist in BatchCsvData (instead of fetching everything)
          const existingData = await BatchCsvData.find(
            { workspaceId, "data.email": { $in: filteredEmails } }, // Only match emails in filteredDataSelected
            { "data.email": 1 } // Only fetch the email field
          ).lean();

          // 3️⃣ Convert existing emails to a Set for quick lookup
          const existingEmails = new Set(existingData.map(item => item.data.email));

          // 4️⃣ Filter out duplicates from filteredDataSelected
          const uniqueData = filteredDataSelected.filter(item => item.email && !existingEmails.has(item.email));
          if (uniqueData.length === 0) {
            return;
          }

          // 1️⃣ Get current `totalLeadsAdded` count
          const currentTotalLeadsAdded = findSavedObj?.totalLeadsAdded || 0;
          const totalLeads = findSavedObj?.totalLeads || 0; // Defaulting to 0 if not set

          // 2️⃣ Calculate how many leads can be added without exceeding the limit
          const remainingLeads = totalLeads - currentTotalLeadsAdded;

          if (remainingLeads <= 0) {
            await LeadSaved.updateMany(
              { batchId },
              { $inc: { count: 1 }, $set: { status: "done" } }
            );
            return;
          }

          // 3️⃣ Trim `uniqueData` to fit within the limit
          const leadsToInsert = uniqueData.slice(0, remainingLeads);

          // Optional quick validation (when skipQuickValidation === false)
          let validationMap = new Map();

          if (!skipQuickValidation) {

            try {
              const emailsToValidate = leadsToInsert.map(i => i.email).filter(Boolean);
              if (emailsToValidate.length > 0) {
                const validationResult = await checkEmailStatusFromSuccessAIRust(emailsToValidate);

                if (validationResult.validated && validationResult.validated.length > 0) {
                  for (const r of validationResult.validated) {
                    const status = (r.status || '').toUpperCase();
                    validationMap.set(r.email, status);
                  }
                }

                if (validationResult.pending && validationResult.pending.length > 0) {
                  for (const e of validationResult.pending) {
                    validationMap.set(e, 'UNKNOWN');
                  }
                }
              }
            } catch (err) {
              console.error('Quick validation error (continuing with NOT_VALIDATED):', err);
              throw err;
            }
          }

          // 4️⃣ Update lead count
          await LeadSaved.findOneAndUpdate(
            { batchId },
            {
              $inc: {
                totalLeadsAdded: leadsToInsert.length
              }
            },
            { new: true, upsert: true }
          );
          await LeadSaved.updateMany(
            { batchId },
            {
              $set: { status: "inprogress" }
            }
          );

          const listsToSave = allListIds && allListIds.length > 0 ?
            allListIds :
            (findSavedObj.targetListIds && findSavedObj.targetListIds.length > 0 ?
              findSavedObj.targetListIds :
              [listId]
            );
          for (const currentListId of listsToSave) {
            const existingInList = await BatchCsvData.find(
              { workspaceId, "data.email": { $in: leadsToInsert.map(item => item.email) }, list: currentListId },
              { "data.email": 1 }
            ).lean();

            const existingEmailsInList = new Set(existingInList.map(item => item.data.email));
            const uniqueLeadsForList = leadsToInsert.filter(item => !existingEmailsInList.has(item.email));

            if (uniqueLeadsForList.length === 0) {
              continue;
            }

            const bulkData = uniqueLeadsForList.map(item => ({
              updateOne: {
                filter: { workspaceId, "data.email": item.email, list: currentListId },
                update: {
                  $set: {
                    workspaceId,
                    batchId: findSavedObj.batchId || batchId,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    csvId: new mongoose.Types.ObjectId(csvId || findSavedObj._id),
                    queryHash,
                    source: 'LEAD_FINDER',
                    list: currentListId,
                    data: {
                      ...item,
                      validation_status: skipQuickValidation ? 'NOT_VALIDATED' : validationMap.get(item.email)
                    }
                  },
                },
                upsert: true,
              },
            }));

            await performBulkWriteWithRetry(bulkData);
          }
          const updatedMainRecord = await LeadSaved.findOne({ batchId });
          if (updatedMainRecord.totalLeadsAdded >= updatedMainRecord.totalLeads) {
            await LeadSaved.updateMany(
              { batchId },
              { $set: { status: "done" } }
            );
          }

          const leadsCount = leadsToInsert?.length
          await deductLeadCreditAdvance(workspaceId, leadsCount);
          await deductLeadCredit(user, workspaceId, leadsCount);
        } catch (error) {
          console.error("❌ Error saving leads:", error);
          throw error;
        }

      })();
    }

    // Legacy UseBouncer path (will be deprecated)
    if (useBounce && false) { // Disable for now
      let chunkSize = 10000;
      if (filteredDataSelected.length > chunkSize) {
        const userObj = user.toObject();
        for (let i = 0; i < filteredDataSelected.length; i += chunkSize) {
          const chunk = filteredDataSelected.slice(i, i + chunkSize);
          const emails = chunk.map(({ email }) => email);
          const emailStatusResponses = await checkEmailStatusFromUseBouncerBulk(emails);
          await LeadSaved.findOneAndUpdate(
            { batchId },
            {
              $push: {
                emailBatches: { $each: chunk },
                batchIds: emailStatusResponses?.batchId,
              },
              $inc: {
                totalLeadsAdded: chunk?.length,
                totalBatchesCreated: 1
              },
              $set: { phoneNumber }
            },
            { new: true, upsert: true }
          );
        }
        return;
      }
      if (filteredDataSelected.length === 0) { return }
      const emails = filteredDataSelected.map(({ email }) => email);
      const emailStatusResponses = await checkEmailStatusFromUseBouncerBulk(emails);

      const dataset = await LeadSaved.findOneAndUpdate(
        { batchId },
        {
          $push: {
            emailBatches: { $each: filteredDataSelected },
            batchIds: emailStatusResponses?.batchId,
          },
          $inc: {
            totalLeadsAdded: filteredDataSelected?.length,
            totalBatchesCreated: 1
          },
          $set: { phoneNumber }
        },
        { new: true, upsert: true }
      );


      return;
    }

    findSavedObj = await LeadSaved.findOne({ batchId });

    if (findSavedObj) {
      await (async () => {

        try {
          // 1️⃣ Extract emails from filteredDataSelected
          const filteredEmails = filteredDataSelected.map(item => item.email).filter(Boolean);

          if (filteredEmails.length === 0) {
            return;
          }

          // 2️⃣ Query only the emails that exist in BatchCsvData (instead of fetching everything)
          const existingData = await BatchCsvData.find(
            { workspaceId, "data.email": { $in: filteredEmails } }, // Only match emails in filteredDataSelected
            { "data.email": 1 } // Only fetch the email field
          ).lean();

          // 3️⃣ Convert existing emails to a Set for quick lookup
          const existingEmails = new Set(existingData.map(item => item.data.email));

          // 4️⃣ Filter out duplicates from filteredDataSelected
          const uniqueData = filteredDataSelected.filter(item => item.email && !existingEmails.has(item.email));
          if (uniqueData.length === 0) {
            return;
          }

          if (!findSavedObj) {
            console.log("📌 findSavedObj document not found, creating a new one...");
          }

          const currentTotalLeadsAdded = findSavedObj?.totalLeadsAdded || 0;
          const totalLeads = findSavedObj?.totalLeads || 0; // Defaulting to 0 if not set

          // 2️⃣ Calculate how many leads can be added without exceeding the limit
          const remainingLeads = totalLeads - currentTotalLeadsAdded;

          if (remainingLeads <= 0) {
            console.log("🚫 Total leads limit reached. No more leads will be added.");
            await LeadSaved.findOneAndUpdate(
              { batchId },
              {
                $inc: { count: 1 },
              },
              { new: true, upsert: true }
            );
            return;
          }

          // 3️⃣ Trim `uniqueData` to fit within the limit
          const leadsToInsert = uniqueData.slice(0, remainingLeads);

          // Optional quick validation (when skipQuickValidation === false)
          let validationMap = new Map();

          if (!skipQuickValidation) {
            try {
              const emailsToValidate = leadsToInsert.map(i => i.email).filter(Boolean);
              if (emailsToValidate.length > 0) {
                const validationResult = await checkEmailStatusFromSuccessAIRust(emailsToValidate);

                if (validationResult.validated && validationResult.validated.length > 0) {
                  for (const r of validationResult.validated) {
                    const status = (r.status || '').toUpperCase();
                    validationMap.set(r.email, status);
                  }
                }

                if (validationResult.pending && validationResult.pending.length > 0) {
                  for (const e of validationResult.pending) {
                    validationMap.set(e, 'UNKNOWN');
                  }

                }
              }
            } catch (err) {
              console.error('Quick validation error (continuing with NOT_VALIDATED):', err);
              throw err;
            }
          }

          // 4️⃣ Perform update to ensure `totalLeadsAdded` does not exceed `totalLeads`
          const updatedLeadSaved = await LeadSaved.findOneAndUpdate(
            { batchId },
            {
              // $push: { data: { $each: filteredDataSelected } }, // Add only the allowed leads
              $inc: { totalLeadsAdded: leadsToInsert.length } // Increment safely

            },
            { new: true, upsert: true }
          );


          // 5️⃣ Prepare bulk operations for unique emails
          const bulkData = leadsToInsert.map(item => ({
            updateOne: {
              filter: { workspaceId, "data.email": item.email }, // Compare as string
              update: {
                $set: {
                  workspaceId, // Keep as string
                  batchId,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  csvId: new mongoose.Types.ObjectId(csvId), // Only convert csvId if it's an ObjectId
                  queryHash,
                  list: listId,
                  data: {
                    ...item,
                    validation_status: skipQuickValidation ? 'NOT_VALIDATED' : validationMap.get(item.email)
                  },
                },
              },
              upsert: true,
            },
          }));

          // 6️⃣ Perform bulk write operation
          // await BatchCsvData.bulkWrite(bulkData, { ordered: false });
          await performBulkWriteWithRetry(bulkData);

          const leadsCount = leadsToInsert?.length
          if (phoneNumber) {
            const leadCount = await billingService.findUserPlanUsage(workspaceId);
            const leadsCredits = leadCount?.leadsCredits;
            const phoneNumbersCount = leadsToInsert.filter(lead => lead.phone_numbers).length;
            const leadsCounts = phoneNumbersCount;
            const deductLeadsCreditPhone = leadsCount;
            await deductLeadCredit(user, workspaceId, leadsCount);
            return;
          } else {
            await deductLeadCredit(user, workspaceId, leadsCount);
          }

        } catch (error) {
          console.error("❌ Error saving leads:", error);
          throw error;
        }

      })();
    }
  } catch (e) {
    console.log('e', e)
    throw e
  }
}

export async function getOrCreateList(user, workspaceId, type = 'people') {
  const isCompanyList = type === "company";
  const name = isCompanyList ? "Companies_List" : "People_List"
  const query = {
    name,
    workspaceId,
    isCompanyList: isCompanyList ? true : { $ne: true },
  };
  let list = await List.findOne(query);
  if (!list) {
    list = await List.create({
      name,
      createdBy: user?._id,
      workspaceId,
      masterLists: true,
      isCompanyList,
    });
  }
  return list._id;
}

export async function leadsLookup(
  ids,
  name,
  usersId,
  useBounce,
  workspaceId,
  dataSelected,
  batchId,
  start,
  end,
  totalSelected,
  page_size,
  query,
  all_results,
  totalLeads,
  phoneNumber,
  list,
  skipQuickValidation,
  alignment = "people"
) {

  const requiredCredits = all_results ? totalLeads : (ids ? (Array.isArray(ids) ? ids.length : 1) : 0);
  const hasEnoughCredits = await checkIfUserHasEnoughLeadCredits(workspaceId, requiredCredits);
  if (!hasEnoughCredits) {
    throw new HttpErrors.BadRequest("Insufficient lead credits in your plan. Please upgrade your plan.");
  }

  const user = await User.findById({ _id: usersId });
  const queryString = query ? (typeof query === "string" ? query : JSON.stringify(query)) : "{}";
  const queryHash = crypto.createHash("md5").update(queryString).digest("hex");
  const listStatus = list && list.length > 0 ? true : false;
  
  let listIds = [];
  if (list && list.length > 0) {
    if (Array.isArray(list)) {
      listIds = list;
    } else {
      listIds = [list];
    }
  } else {
    const defaultListId = await getOrCreateList(user, workspaceId);
    listIds = [defaultListId];
  }
  if (all_results) {
    const deductLeadCreditPhone = totalLeads;
    await LeadSaved.create({
      user,
      name: listStatus ? `List [${name}]` : name || "query",
      status: "pending",
      useBounce,
      workspaceId,
      batchId,
      totalLeads: totalLeads + 1,
      query: query,
      queryHash: queryHash,
      list: listIds[0],
      listStatus,
      skipQuickValidation,
      targetListIds: listIds
    });

    const newData = await extractQueryData(query, all_results, page_size, totalSelected, start, end);
    const userObj = user.toObject();
    const currentPage = start;
    const currentBatchSize = 100;
    const jobData = {
      data: {
        user: userObj,
        batchId: batchId,
        workspaceId,
        useBounce,
        maxRange: false,
        phoneNumber,
        campaignId: null,
        campagin: null,
        query,
        queryHash,
        listId: listIds[0],
        listStatus,
        allListIds: listIds,
        data: {
          ...query,
          start,
          end,
          totalSelected,
          listId: listIds[0],
          listStatus
        },
        newData: {
          ...newData,
          startFrom: currentPage,
          per_page: currentBatchSize,
        },
      },
    };

    const saveCSV = true;
    const response = await processRequests([jobData], saveCSV, workspaceId, batchId, user, useBounce, skipQuickValidation);

    await saveToCsv({
      workspaceId,
      batchId: batchId,
      user,
      response,
      useBounce,
      phoneNumber,
      csvId: null,
      listId: listIds[0],
      listStatus,
      queryHash,
      allListIds: listIds,
      skipQuickValidation
    });
    return { message: "Downloading leads completed successfully..." };

  }

  const deductLeadCreditPhone = ids?.length;

  if (!useBounce && name != "Enriched") {
    const idsArray = Array.isArray(ids) ? ids : [ids];
    const fetchedLeads = await fetchMultipleLeadsByIdAndEmail(idsArray);
    const validFetchedLeads = fetchedLeads.filter(lead => lead !== null);

    let filteredDataSelected = [];
    if (phoneNumber) {
      filteredDataSelected = validFetchedLeads?.map(filterLeadDataPhone);
    } else {
      filteredDataSelected = validFetchedLeads?.map(filterLeadData);
    }
    const leadsCount = filteredDataSelected?.length;
    

    const findSavedObjs = await Promise.all(
      listIds.map((_, index) => LeadSaved.findOne({
        batchId: index === 0 ? batchId : `${batchId}_${index}`
      }))
    );

    if (findSavedObjs.some(obj => obj && !useBounce)) {
      for (let i = 0; i < listIds.length; i++) {
        if (findSavedObjs[i]) {
          findSavedObjs[i].data = findSavedObjs[i].data.concat(filteredDataSelected);
          findSavedObjs[i].totalLeadsAdded = (findSavedObjs[i].totalLeadsAdded || 0) + filteredDataSelected.length;
          findSavedObjs[i].totalLeads = (findSavedObjs[i].totalLeads || 0);
          findSavedObjs[i].targetListIds = listIds;
          await findSavedObjs[i].save();
        }
      }

      for (const listId of listIds) {
        if (list && list.length > 0) {
          await saveLeadsToList(filteredDataSelected, workspaceId, listId, false, usersId, { queryHash, source: 'LEAD_FINDER' }, alignment);
        }
      }

      await deductLeadCreditAdvance(workspaceId, deductLeadCreditPhone);
      await deductLeadCredit(user, workspaceId, leadsCount);
      return { message: "Importing leads: In progress..." };
    } else {

      if (!skipQuickValidation) {
        // Extract unique emails for validation
        const emailsToValidate = [
          ...new Set(
            filteredDataSelected
              .map(lead => lead.email)
              .filter(Boolean)
          )
        ];

        let validationMap = new Map();

        if (emailsToValidate.length) {
          const validationResult = await checkEmailStatusFromSuccessAIRust(emailsToValidate);

          if (validationResult.validated && validationResult.validated.length > 0) {
            for (const r of validationResult.validated) {
              const status = (r.status || '').toUpperCase();
              validationMap.set(r.email, status);
            }
          }

          if (validationResult.pending && validationResult.pending.length > 0) {
            for (const e of validationResult.pending) {
              validationMap.set(e, 'UNKNOWN');
            }
          }
        }

        filteredDataSelected = filteredDataSelected.map(lead => ({
          ...lead,
          validation_status: lead.email
            ? validationMap.get(lead.email)
            : 'NOT_VALIDATED'
        }));
      }


      // const listStatus = list ? true : false;
      const leadSavedObject = await LeadSaved.create({
        user,
        name,
        status: "done",
        leadIds: ids,
        useBounce,
        workspaceId,
        data: filteredDataSelected,
        totalLeads: ids.length,
        totalLeadsAdded: filteredDataSelected.length,
        batchId,
        list: listIds[0],
        listStatus,
        queryHash: queryHash,
        targetListIds: listIds
      });

      // Save leads to BatchCsvData for each list
      for (const listId of listIds) {
        if (listStatus) {
          await saveLeadsToList(filteredDataSelected, workspaceId, listId, false, usersId, { queryHash, source: 'LEAD_FINDER' });
        }

        const bulkData = filteredDataSelected.map(item => ({
          updateOne: {
            filter: { workspaceId, "data.email": item.email, list: listId },
            update: {
              $set: {
                workspaceId,
                batchId: batchId,
                createdAt: new Date(),
                updatedAt: new Date(),
                csvId: new mongoose.Types.ObjectId(leadSavedObject._id),
                queryHash,
                source: 'LEAD_FINDER',
                list: listId,
                data: {
                  ...item,
                  validation_status: item.validation_status || 'NOT_VALIDATED'
                }
              },
            },
            upsert: true,
          },
        }));

        if (bulkData.length > 0) {
          await BatchCsvData.bulkWrite(bulkData, {
            ordered: false,
            writeConcern: { w: 'majority', wtimeout: 5000 }
          });
        }
      }

      await deductLeadCreditAdvance(workspaceId, deductLeadCreditPhone);

      if (phoneNumber) {
        const leadCount = await billingService.findUserPlanUsage(workspaceId);
        const leadsCredits = leadCount?.leadsCredits;
        const leadsCounts = filteredDataSelected.filter(lead => lead.phone_numbers).length;
        const deductLeadsCreditPhone = leadsCount;
        if (leadsCredits > 0) {
          await deductLeadCredit(user, workspaceId, leadsCount);
        }
      } else {
        await deductLeadCredit(user, workspaceId, leadsCount);
      }

      if (!useBounce) {
        return { message: "Lead saved without bounce usage." };
      }
    }
  } else {
    const leadSavedObject = await LeadSaved.create({
      user,
      name,
      status: "pending",
      leadIds: ids,
      useBounce,
      workspaceId,
      totalLeads: ids.length,
      batchId,
      list: listIds[0],
      listStatus,
      queryHash: queryHash,
      source: "Manual",
      targetListIds: listIds
    });
    const userObj = user.toObject();

    const jobsData = ids.map((id) => ({
      name: "apolloLookUpJob",
      data: {
        id,
        user: { ...userObj },
        leadSavedId: leadSavedObject._id,
        campaignId: null,
        useBounceSelect: useBounce,
        name,
        workspaceId,
        phoneNumber,
        allListIds: listIds
      },
      opts: {
        attempts: 1,
        removeOnComplete: {
          age: 3600,
          count: 10,
        },
        removeOnFail: {
          age: 24 * 3600,
        },
      },
    }));
    await cacheLeadLookupQueue.addBulk(jobsData, { attempts: 1 });

    return { message: "Importing leads: In progress..." };
  }
}

export async function leadsCsvStatusUpdate() {
  try {
    const THIRTY_MINUTES_IN_MS = 30 * 60 * 1000;
    const TWELVE_HOURS_IN_MS = 12 * 60 * 60 * 1000;
    const LEAD_THRESHOLD = 1;

    const thirtyMinutesAgo = new Date(Date.now() - THIRTY_MINUTES_IN_MS);
    const twelveHoursAgo = new Date(Date.now() - TWELVE_HOURS_IN_MS);

    const inprogressQuery = {
      status: "inprogress",
      updatedAt: { $lt: thirtyMinutesAgo },
      $expr: {
        $gte: [
          "$totalLeads",
          { $subtract: ["$totalLeadsAdded", LEAD_THRESHOLD] }
        ]
      }
    };

    const pendingQuery = {
      status: { $in: ["pending"] },
      updatedAt: { $lt: twelveHoursAgo },
      chunkModeEnabled: { $ne: true }
    };

    const inprogressResult = await LeadSaved.updateMany(inprogressQuery, {
      $set: { status: "done", leadIds: [] }
    });

    const pendingResult = await LeadSaved.updateMany(pendingQuery, {
      $set: { status: "No Leads found", leadIds: [] }
    });

    console.log(`Updated ${inprogressResult.modifiedCount} "inprogress" records to "done"`);
    console.log(`Updated ${pendingResult.modifiedCount} legacy "pending/waiting" records to "No Leads found"`);
  } catch (e) {
    console.error("An error occurred:", e);
  }
}

export async function leadsCampaignSavedStatusUpdate() {
  try {
    const STALE_CAMPAIGN_IMPORT_MS = 1 * 60 * 60 * 1000;
    const staleThreshold = new Date(Date.now() - STALE_CAMPAIGN_IMPORT_MS);

    const staleZeroProgressQuery = {
      status: { $in: ["inprogress", "waiting", "validating"] },
      updatedAt: { $lt: staleThreshold },
      totalLeads: { $gt: 0 },
      totalLeadsAdded: 0,
      $or: [
        { pendingEmails: { $exists: false } },
        { pendingEmails: { $size: 0 } },
      ],
    };

    const result = await LeadCampaignSaved.updateMany(staleZeroProgressQuery, {
      $set: {
        status: "error",
        workerFailure: true,
        errorMessage:
          "Campaign import timed out without progress. Marked as error by stale import watchdog.",
      },
    });

    console.log(
      `Updated ${result.modifiedCount} stale zero-progress campaign import record(s) to "error"`
    );
  } catch (e) {
    console.error("An error occurred:", e);
  }
}

const RECOVERY_MAX_RETRIES = 3;
const RECOVERY_LOOKBACK_DAYS = 5;

export async function recoverStuckPendingJobs() {
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - RECOVERY_LOOKBACK_DAYS);
    cutoff.setHours(0, 0, 0, 0);

    const baseQuery = {
      status: "pending",
      updatedAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) },
      createdAt: { $gte: cutoff },
      filteredParams: { $exists: true },
      $or: [
        { workerRetryAttempts: { $exists: false } },
        { workerRetryAttempts: { $lt: RECOVERY_MAX_RETRIES } },
      ],
    };

    const [stuckExports, stuckCampaigns, stuckCompanies] = await Promise.all([
      LeadSaved.find(baseQuery).select('_id batchId workspaceId queryHash search_after workerRetryAttempts').lean(),
      LeadCampaignSaved.find(baseQuery).select('_id batchId workspaceId queryHash search_after workerRetryAttempts').lean(),
      CompanySaved.find(baseQuery).select('_id batchId workspaceId queryHash search_after workerRetryAttempts').lean(),
    ]);

    let recovered = 0;

    for (const job of stuckExports) {
      try {
        await LeadSaved.findByIdAndUpdate(job._id, { $inc: { workerRetryAttempts: 1 } });
        await workerquery.add(LEAD_EXPORT_QUEUE, {
          batchId: job.batchId,
          workspaceId: job.workspaceId,
          queryHash: job.queryHash,
          search_after: job.search_after || [],
        }, { attempts: 3, removeOnComplete: { age: 3600, count: 10 }, removeOnFail: { age: 86400 } });
        recovered++;
      } catch (err) {
        console.error(`[RecoveryAgent] Failed to re-enqueue lead export ${job.batchId}:`, err.message);
      }
    }

    for (const job of stuckCampaigns) {
      try {
        await LeadCampaignSaved.findByIdAndUpdate(job._id, { $inc: { workerRetryAttempts: 1 } });
        await workerquerycampaign.add(CAMPAIGN_IMPORT_QUEUE, {
          batchId: job.batchId,
          workspaceId: job.workspaceId,
          queryHash: job.queryHash,
          search_after: job.search_after || [],
        }, { attempts: 3, removeOnComplete: { age: 3600, count: 10 }, removeOnFail: { age: 86400 } });
        recovered++;
      } catch (err) {
        console.error(`[RecoveryAgent] Failed to re-enqueue campaign import ${job.batchId}:`, err.message);
      }
    }

    for (const job of stuckCompanies) {
      try {
        await CompanySaved.findByIdAndUpdate(job._id, { $inc: { workerRetryAttempts: 1 } });
        await workercompanyquery.add(COMPANY_EXPORT_QUEUE, {
          batchId: job.batchId,
          workspaceId: job.workspaceId,
          queryHash: job.queryHash,
          search_after: job.search_after || [],
        }, { attempts: 3, removeOnComplete: { age: 3600, count: 10 }, removeOnFail: { age: 86400 } });
        recovered++;
      } catch (err) {
        console.error(`[RecoveryAgent] Failed to re-enqueue company export ${job.batchId}:`, err.message);
      }
    }

    if (recovered > 0) {
      console.log(`[RecoveryAgent] Re-enqueued ${recovered} stuck job(s) (exports: ${stuckExports.length}, campaigns: ${stuckCampaigns.length}, companies: ${stuckCompanies.length})`);
    }

    const failQuery = {
      status: "pending",
      updatedAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) },
      createdAt: { $gte: cutoff },
      workerRetryAttempts: { $gte: RECOVERY_MAX_RETRIES },
    };

    const [failedExports, failedCampaigns, failedCompanies] = await Promise.all([
      LeadSaved.updateMany(failQuery, {
        $set: { status: "error", workerFailure: true, errorMessage: "Job stuck after max recovery retries" },
      }),
      LeadCampaignSaved.updateMany(failQuery, {
        $set: { status: "error", workerFailure: true, errorMessage: "Job stuck after max recovery retries" },
      }),
      CompanySaved.updateMany(failQuery, {
        $set: { status: "error", workerFailure: true, errorMessage: "Job stuck after max recovery retries" },
      }),
    ]);

    const totalFailed = (failedExports.modifiedCount || 0) + (failedCampaigns.modifiedCount || 0) + (failedCompanies.modifiedCount || 0);
    if (totalFailed > 0) {
      console.log(`[RecoveryAgent] Marked ${totalFailed} job(s) as error after ${RECOVERY_MAX_RETRIES} recovery retries`);
    }
  } catch (e) {
    console.error("[RecoveryAgent] Error:", e);
  }
}

export async function getLeadUsage(workspace, startDate, endDate) {
  const matchStage = {
    workspaceId: workspace,
  };

  if (startDate) {
    const start = moment(startDate, 'MM-DD-YYYY').startOf('day').toDate();
    matchStage.createdAt = { $gte: start };

    if (endDate) {
      const end = moment(endDate, 'MM-DD-YYYY').endOf('day').toDate();
      matchStage.createdAt.$lte = end;
    }
  }

  const leads = await LeadsUsage.find(matchStage).sort("-createdAt");

  const leadsDate = _.compact(
    leads.map((data) => {
      if (data.amount !== "-0") {
        return {
          ...data._doc,
          amount: Number(String(data.amount).replace(/^-/, ""))
        };
      } else return null;
    })
  );

  return leadsDate;
}

export async function saveDownloadFile(user, data) {
  return LeadSaved.create({
    user,
    ...data,
  });
}

function normalizeBulkStatus(rawStatus) {
  if (!rawStatus) return "pending";

  switch (rawStatus) {
    case "No new leads found":
      return "done";
    case "waiting":
      return "pending";
    default:
      return rawStatus;
  }
}

function getBulkStage({
  jobType,
  normalizedStatus,
  pendingValidationCount,
  batchCreationComplete = false,
  totalBatchesCreated = 0,
  totalBatchesCompleted = 0,
  chunkModeEnabled = false,
}) {
  if (normalizedStatus === "done") return "completed";
  if (normalizedStatus === "error" || normalizedStatus === "stalled") return "failed";
  if (!chunkModeEnabled && normalizedStatus === "validating" && batchCreationComplete && totalBatchesCreated > totalBatchesCompleted) {
    return "finalizing";
  }
  if (normalizedStatus === "validating" || pendingValidationCount > 0) return "validating";
  if (normalizedStatus === "pending") return "queued";
  if (normalizedStatus === "inprogress") {
    return jobType === "campaign_import" || jobType === "list_import" ? "saving" : "searching";
  }

  return "queued";
}

function buildBulkJobMeta({
  doc,
  jobType,
  entityType = "people",
  requestedCount = 0,
  processedCount = 0,
  successfulCount = 0,
  skippedCount = 0,
  downloadableCount = 0,
  failedCount = 0,
  pendingValidationCount = 0,
  batchDataCount = 0,
  totalBatchesExpected = 0,
  totalBatchesCreated = 0,
  totalBatchesCompleted = 0,
  batchCreationComplete = false,
  chunkModeEnabled = false,
  statusOverride = null,
  stageOverride = null,
  errorMessageOverride = null,
}) {
  const rawStatus = statusOverride || doc?.status;
  const normalizedStatus = normalizeBulkStatus(rawStatus);
  const derivedStage = getBulkStage({
    jobType,
    normalizedStatus,
    pendingValidationCount,
    batchCreationComplete,
    totalBatchesCreated,
    totalBatchesCompleted,
    chunkModeEnabled,
  });
  const stage = stageOverride || derivedStage;

  const safeSkippedCount = Math.min(skippedCount, Math.max(0, processedCount - successfulCount - pendingValidationCount));

  return {
    ...doc,
    type: jobType,
    jobType,
    entityType,
    rawStatus: rawStatus || null,
    status: normalizedStatus,
    stage,
    requestedCount,
    processedCount,
    successfulCount,
    skippedCount: safeSkippedCount,
    failedCount,
    downloadableCount,
    pendingValidationCount,
    batchDataCount,
    totalBatchesExpected,
    totalBatchesCreated,
    totalBatchesCompleted,
    batchCreationComplete,
    chunkModeEnabled,
    errorMessage: errorMessageOverride || doc?.errorMessage || null,
    completedAt: normalizedStatus === "done" ? doc?.updatedAt || doc?.createdAt : null,
    isActive: ["pending", "inprogress", "validating"].includes(normalizedStatus),
    dataLength: downloadableCount,
    canDownload: Number(downloadableCount || 0) > 0,
  };
}

async function getChunkAwareBulkMeta({
  doc,
  parentModel,
  jobType,
  requestedCount,
  processedCount,
  successfulCount,
  skippedCount = 0,
  failedCount,
  pendingValidationCount = 0,
  batchDataCount = 0,
  totalBatchesExpected = 0,
  totalBatchesCreated = 0,
  totalBatchesCompleted = 0,
  batchCreationComplete = false,
}) {
  if (!doc?.chunkModeEnabled || !isChunkModeEnabledForJobType(jobType)) {
    return {
      processedCount,
      successfulCount,
      skippedCount,
      failedCount,
      pendingValidationCount,
      batchDataCount,
      totalBatchesExpected,
      totalBatchesCreated,
      totalBatchesCompleted,
      batchCreationComplete,
      statusOverride: null,
      stageOverride: null,
      errorMessageOverride: null,
    };
  }

  const summary = await summarizeParentChunks(parentModel, doc._id);
  if (!summary?.totalChunks) {
    return {
      processedCount,
      successfulCount,
      skippedCount,
      failedCount,
      pendingValidationCount,
      batchDataCount,
      totalBatchesExpected,
      totalBatchesCreated,
      totalBatchesCompleted,
      batchCreationComplete,
      statusOverride: null,
      stageOverride: null,
      errorMessageOverride: null,
    };
  }

  const nextProcessedCount = requestedCount > 0
    ? Math.min(requestedCount, Math.max(processedCount, summary.processedCount || 0))
    : Math.max(processedCount, summary.processedCount || 0);
  const nextSuccessfulCount = Math.max(successfulCount, summary.successfulCount || 0);
  const rawNextSkippedCount = Math.max(skippedCount, summary.skippedCount || 0);
  const nextSkippedCount = requestedCount > 0
    ? Math.min(rawNextSkippedCount, Math.max(0, requestedCount - nextSuccessfulCount))
    : rawNextSkippedCount;
  const nextFailedCount = Math.max(failedCount, summary.failedCount || 0);
  const nextTotalBatchesExpected = Math.max(totalBatchesExpected, summary.totalChunks || 0);
  const nextTotalBatchesCreated = Math.max(totalBatchesCreated, summary.totalChunks || 0);
  const nextTotalBatchesCompleted = Math.max(totalBatchesCompleted, summary.completedChunks || 0);
  const nextBatchCreationComplete =
    !!batchCreationComplete || !!summary.hasFinalizationChunk || (summary.completedFinalizationChunks || 0) > 0;

  const allLeadsCovered = requestedCount > 0 && nextSuccessfulCount >= requestedCount;

  let statusOverride = null;
  if (allLeadsCovered) {
    statusOverride = "done";
  } else if (!["done", "stalled", "validating"].includes(doc?.status)) {
    if (summary.hasActiveChunks) {
      statusOverride = "inprogress";
    } else if (summary.hasPendingChunks) {
      statusOverride = "pending";
    } else if (summary.erroredChunks > 0 && summary.completedChunks < summary.totalChunks && nextBatchCreationComplete) {
      statusOverride = "error";
    }
  }

  if (
    !statusOverride &&
    !["done", "stalled"].includes(doc?.status) &&
    nextBatchCreationComplete &&
    !summary.hasActiveChunks &&
    !summary.hasPendingChunks &&
    summary.totalChunks > 0 &&
    nextTotalBatchesCompleted >= nextTotalBatchesCreated
  ) {
    statusOverride = "done";
  }

  const rawStageOverride = summary.activeStage || summary.pendingStage || null;
  const stageOverride = rawStageOverride && !["searching", "saving"].includes(rawStageOverride)
    ? rawStageOverride
    : null;
  const errorMessageOverride = statusOverride === "error"
    ? (summary.latestErroredChunk?.errorMessage || null)
    : null;

  return {
    processedCount: nextProcessedCount,
    successfulCount: nextSuccessfulCount,
    skippedCount: nextSkippedCount,
    failedCount: nextFailedCount,
    pendingValidationCount,
    batchDataCount,
    totalBatchesExpected: nextTotalBatchesExpected,
    totalBatchesCreated: nextTotalBatchesCreated,
    totalBatchesCompleted: nextTotalBatchesCompleted,
    batchCreationComplete: nextBatchCreationComplete,
    statusOverride,
    stageOverride,
    errorMessageOverride,
  };
}

function getUniqueEmailCountFromInlineData(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const unique = new Set(
    rows
      .map((row) => (row?.email ? String(row.email).trim().toLowerCase() : ""))
      .filter(Boolean)
  );
  return unique.size;
}

async function getUniqueLeadDownloadableCount(doc) {
  if (!doc?._id) return 0;

  const csvId = String(doc._id);
  const batchId = doc?.batchId ? String(doc.batchId) : null;

  const [distinctEmails] = await Promise.all([
    BatchCsvData.distinct("data.email", {
      $or: [
        { csvId },
        ...(batchId ? [{ batchId }] : []),
      ],
    }),
  ]);

  const uniqueFromBatchCsv = Array.isArray(distinctEmails)
    ? distinctEmails.filter((email) => typeof email === "string" && email.trim()).length
    : 0;

  const uniqueFromInline = getUniqueEmailCountFromInlineData(doc?.data || []);
  const trackedSuccessful = (doc?.useBounce == true)
    ? Number(doc?.totalVerifyLeadsAdded || doc?.totalLeadsAdded || doc?.dataLength || 0)
    : Number(doc?.totalLeadsAdded || doc?.dataLength || 0);

  return Math.max(uniqueFromBatchCsv, uniqueFromInline, trackedSuccessful, 0);
}

function buildReasonSummary({ successfulCount, requestedCount, counts }) {
  const failedMsgs = [];
  if (counts.notFoundInDatabase > 0) failedMsgs.push(`${counts.notFoundInDatabase} not found in our database`);
  if (counts.invalidInput > 0) failedMsgs.push(`${counts.invalidInput} had invalid or blocked input`);
  if (counts.bounceRejected > 0) failedMsgs.push(`${counts.bounceRejected} rejected by email verification`);

  const skippedMsgs = [];
  if (counts.duplicateInTargetList > 0) skippedMsgs.push(`${counts.duplicateInTargetList} already present in your target list`);
  if (counts.duplicateEmailInBatch > 0) skippedMsgs.push(`${counts.duplicateEmailInBatch} duplicate email${counts.duplicateEmailInBatch === 1 ? "" : "s"} in the batch`);
  if (counts.alreadyInCampaign > 0) skippedMsgs.push(`${counts.alreadyInCampaign} already added to the campaign`);

  const failedText = failedMsgs.length ? `Failed: ${failedMsgs.join("; ")}.` : null;
  const skippedText = skippedMsgs.length ? `Skipped: ${skippedMsgs.join("; ")}.` : null;

  if (!failedText && !skippedText && successfulCount > 0) {
    return { headline: `Success: all ${successfulCount} lead${successfulCount === 1 ? "" : "s"} added.`, failed: null, skipped: null };
  }

  return { headline: [failedText, skippedText].filter(Boolean).join(" ") || null, failed: failedText, skipped: skippedText };
}

export async function getSaveDownloadFile(query, options = {}) {
  const sort = options.sort || { createdAt: -1 };
  const limit = Number(options.limit || 50);
  const offset = Number(options.offset || 0);

  const fetchSize = offset + limit; 

  const [leadSavedDocs, campaignSavedDocs, leadSavedCount, campaignSavedCount] =
    await Promise.all([
      LeadSaved.find(query).sort(sort).limit(fetchSize).lean().exec(),
      LeadCampaignSaved.find(query).sort(sort).limit(fetchSize).lean().exec(),
      LeadSaved.countDocuments(query),
      LeadCampaignSaved.countDocuments(query),
    ]);

  const leadRows = await Promise.all(leadSavedDocs.map(async (doc) => {
      const pendingValidationCount = doc?.pendingEmails?.length || 0;
      const requestedCount = doc?.totalLeads || doc?.leadIds?.length || doc?.dataLength || doc?.data?.length || 0;
      const successfulCount = doc?.totalLeadsAdded || doc?.dataLength || doc?.data?.length || 0;
      const totalLeadsProcessed = doc?.totalLeadsProcessed || 0;
      const batchDataCount = doc?.batchDataCount || 0;
      const isTerminal = ["done", "error", "stalled", "No new leads found", "No Leads found"].includes(doc?.status);
      const rawProcessedCount = doc?.status === "validating"
        ? Math.max(successfulCount, totalLeadsProcessed, batchDataCount, requestedCount - pendingValidationCount)
        : isTerminal
          ? Math.max(successfulCount, totalLeadsProcessed, batchDataCount, requestedCount - pendingValidationCount)
          : Math.max(successfulCount, totalLeadsProcessed, batchDataCount);
      const processedCount = requestedCount > 0
        ? Math.min(requestedCount, rawProcessedCount)
        : rawProcessedCount;
      const emptyLead = doc?.emptyLead || 0;
      const skipLeads = doc?.skipLeads || 0;
      const failedCount = skipLeads + emptyLead;
      const skippedCount = Math.max(0, processedCount - successfulCount - failedCount - pendingValidationCount);
      const jobType = doc?.listStatus ? "list_import" : "lead_export";
      const targetsList = !!doc?.listStatus || (Array.isArray(doc?.targetListIds) && doc.targetListIds.length > 0);
      const reasons = {
        failed: {
          notFoundInDatabase: emptyLead,
          invalidInput: skipLeads,
        },
        skipped: targetsList
          ? { duplicateInTargetList: skippedCount, duplicateEmailInBatch: 0 }
          : { duplicateInTargetList: 0, duplicateEmailInBatch: skippedCount },
        pending: { awaitingBounceValidation: pendingValidationCount },
      };
      const downloadableUniqueCount = await getUniqueLeadDownloadableCount(doc);
      const chunkMeta = await getChunkAwareBulkMeta({
        doc,
        parentModel: "LeadSaved",
        jobType,
        requestedCount,
        processedCount,
        successfulCount,
        skippedCount,
        failedCount,
        pendingValidationCount,
        batchDataCount,
        totalBatchesExpected: doc?.totalBatchesExpected || 0,
        totalBatchesCreated: doc?.totalBatchesCreated || 0,
        totalBatchesCompleted: doc?.totalBatchesCompleted || 0,
        batchCreationComplete: !!doc?.batchCreationComplete,
      });

      return {
        ...buildBulkJobMeta({
          doc,
          jobType,
          entityType: "people",
          requestedCount,
          processedCount: chunkMeta.processedCount,
          successfulCount: chunkMeta.successfulCount,
          skippedCount: chunkMeta.skippedCount,
          downloadableCount: downloadableUniqueCount,
          failedCount: chunkMeta.failedCount,
          pendingValidationCount: chunkMeta.pendingValidationCount,
          batchDataCount: chunkMeta.batchDataCount,
          totalBatchesExpected: chunkMeta.totalBatchesExpected,
          totalBatchesCreated: chunkMeta.totalBatchesCreated,
          totalBatchesCompleted: chunkMeta.totalBatchesCompleted,
          batchCreationComplete: chunkMeta.batchCreationComplete,
          chunkModeEnabled: !!doc?.chunkModeEnabled,
          statusOverride: chunkMeta.statusOverride,
          stageOverride: chunkMeta.stageOverride,
          errorMessageOverride: chunkMeta.errorMessageOverride,
        }),
        pendingEmailsCount: pendingValidationCount,
        reasons: {
          failed: reasons.failed,
          skipped: {
            duplicateInTargetList: targetsList ? chunkMeta.skippedCount : 0,
            duplicateEmailInBatch: targetsList ? 0 : chunkMeta.skippedCount,
          },
          pending: reasons.pending,
          summary: buildReasonSummary({
            jobType,
            successfulCount: chunkMeta.successfulCount,
            requestedCount,
            counts: {
              notFoundInDatabase: reasons.failed.notFoundInDatabase,
              invalidInput: reasons.failed.invalidInput,
              duplicateInTargetList: targetsList ? chunkMeta.skippedCount : 0,
              duplicateEmailInBatch: targetsList ? 0 : chunkMeta.skippedCount,
              awaitingBounceValidation: chunkMeta.pendingValidationCount,
              bounceRejected: 0,
              alreadyInCampaign: 0,
            },
          }),
        },
        data: undefined,
        pendingEmails: undefined,
      };
    }));
  const campaignRows = await Promise.all(campaignSavedDocs.map(async (doc) => {
      const pendingValidationCount = doc?.pendingEmails?.length || 0;
      const requestedCount = doc?.totalLeads || doc?.leadIds?.length || 0;
      const bounceEnabled = doc?.useBounce == true;
      const isDone = ["done", "error", "stalled", "No new leads found"].includes(doc?.status);
      const successfulCount = bounceEnabled
        ? Math.min(doc?.totalVerifyLeadsAdded || 0, requestedCount || Infinity)
        : (doc?.totalLeadsAdded || 0);
      const totalLeadsProcessed = doc?.totalLeadsProcessed || 0;
      const batchDataCount = doc?.batchDataCount || 0;
      let processedCount;
      let skippedCount;
      if (bounceEnabled) {
        processedCount = Math.min(totalLeadsProcessed, requestedCount);
        skippedCount = Math.max(0, processedCount - successfulCount - pendingValidationCount);
      } else {
        const rawProcessedCount = doc?.status === "validating"
          ? Math.max(successfulCount, totalLeadsProcessed, batchDataCount, requestedCount - pendingValidationCount)
          : Math.max(successfulCount, totalLeadsProcessed, batchDataCount);
        processedCount = requestedCount > 0
          ? Math.min(requestedCount, rawProcessedCount)
          : rawProcessedCount;
        skippedCount = Math.min(
            Math.max(0, processedCount - successfulCount - pendingValidationCount),
            Math.max(0, requestedCount - successfulCount - pendingValidationCount),
          );
      }
      const failedCount = 0;
      const adjustedProcessedCount = bounceEnabled && isDone ? requestedCount : processedCount;
      const downloadableUniqueCount = bounceEnabled
        ? adjustedProcessedCount
        : await getUniqueLeadDownloadableCount(doc);
      const chunkMeta = await getChunkAwareBulkMeta({
        doc,
        parentModel: "LeadCampaignSaved",
        jobType: "campaign_import",
        requestedCount,
        processedCount: bounceEnabled && isDone ? requestedCount : processedCount,
        successfulCount,
        skippedCount,
        failedCount,
        pendingValidationCount,
        batchDataCount,
        totalBatchesExpected: doc?.totalBatchesExpected || 0,
        totalBatchesCreated: doc?.totalBatchesCreated || 0,
        totalBatchesCompleted: doc?.totalBatchesCompleted || 0,
        batchCreationComplete: !!doc?.batchCreationComplete,
      });

      return {
        ...buildBulkJobMeta({
          doc,
          jobType: "campaign_import",
          entityType: "people",
          requestedCount,
          processedCount: chunkMeta.processedCount,
          successfulCount: chunkMeta.successfulCount,
          skippedCount: chunkMeta.skippedCount,
          downloadableCount: bounceEnabled ? adjustedProcessedCount : downloadableUniqueCount,
          failedCount: chunkMeta.failedCount,
          pendingValidationCount: chunkMeta.pendingValidationCount,
          batchDataCount: chunkMeta.batchDataCount,
          totalBatchesExpected: chunkMeta.totalBatchesExpected,
          totalBatchesCreated: chunkMeta.totalBatchesCreated,
          totalBatchesCompleted: chunkMeta.totalBatchesCompleted,
          batchCreationComplete: chunkMeta.batchCreationComplete,
          chunkModeEnabled: !!doc?.chunkModeEnabled,
          statusOverride: chunkMeta.statusOverride,
          stageOverride: chunkMeta.stageOverride,
          errorMessageOverride: chunkMeta.errorMessageOverride,
        }),
        pendingEmailsCount: pendingValidationCount,
        reasons: {
          failed: {
            bounceRejected: bounceEnabled ? chunkMeta.failedCount : 0,
            notApplicable: bounceEnabled ? 0 : chunkMeta.failedCount,
          },
          skipped: {
            alreadyInCampaign: chunkMeta.skippedCount,
          },
          pending: {
            awaitingBounceValidation: chunkMeta.pendingValidationCount,
          },
          summary: buildReasonSummary({
            jobType: "campaign_import",
            successfulCount: chunkMeta.successfulCount,
            requestedCount,
            counts: {
              notFoundInDatabase: 0,
              invalidInput: 0,
              duplicateInTargetList: 0,
              duplicateEmailInBatch: 0,
              awaitingBounceValidation: chunkMeta.pendingValidationCount,
              bounceRejected: bounceEnabled ? chunkMeta.failedCount : 0,
              alreadyInCampaign: chunkMeta.skippedCount,
            },
          }),
        },
        pendingEmails: undefined,
      };
    }));

  const combinedDocs = [
    ...leadRows,
    ...campaignRows,
  ];

  // same as your original behavior
  combinedDocs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const totalDocs = leadSavedCount + campaignSavedCount;
  const totalPages = Math.ceil(totalDocs / limit);

  const paginatedDocs = combinedDocs.slice(offset, offset + limit);

  const currentPage = Math.floor(offset / limit) + 1;
  const hasPrevPage = offset > 0;
  const hasNextPage = offset + limit < totalDocs;

  return {
    docs: paginatedDocs,
    total: totalDocs,
    limit,
    totalPages,
    page: currentPage,
    pagingCounter: offset + 1,
    hasPrevPage,
    hasNextPage,
    prevPage: hasPrevPage ? currentPage - 1 : null,
    nextPage: hasNextPage ? currentPage + 1 : null,
    offset,
  };
}

export async function getAllUniqueSavedFiles(query = {}) {
  const docs = await LeadSaved.find(query, {
    _id: 1,
    user: 1,
    workspaceId: 1,
    name: 1,
    status: 1,
    query: 1,
    queryHash: 1,
  }).sort({ createdAt: -1 }).lean();

  const uniqueByName = [];
  const seenNames = new Set();

  for (const doc of docs) {
    if (!seenNames.has(doc.name)) {
      uniqueByName.push(doc);
      seenNames.add(doc.name);
    }
  }

  return uniqueByName;
}

export async function deleteByQueryHash(queryHash) {
  if (!queryHash) throw new Error("queryHash is required");


  const leadSavedResult = await LeadSaved.deleteMany({ queryHash });
  const companyBatchResult = await ComapnyBatchCsvData.deleteMany({ queryHash });

  return {
    leadSavedResult,
    companyBatchResult,
  };
}

function formatLeadData(lead) {
  let phoneNumberString = 'N/A';

  if (lead.phone_numbers) {
    if (typeof lead.phone_numbers === 'string') {
      phoneNumberString = lead.phone_numbers;
    } else if (Array.isArray(lead.phone_numbers) && lead.phone_numbers.length > 0) {
      phoneNumberString = lead.phone_numbers
        .map(phone => {
          if (typeof phone === 'string') return phone;
          return phone?.raw_number || phone?.sanitized_number || '';
        })
        .filter(Boolean)
        .join(', ') || 'N/A';
    }
  }

  return {
    id: lead.id || '',
    name: lead.name || '',
    first_name: lead.first_name || lead.firstName || '',
    last_name: lead.last_name || lead.lastName || '',
    email: lead.email || '',
    email_status: lead.email_status || '',
    phone_numbers: phoneNumberString,
    title: lead.title || '',
    location: lead.location || '',
    country: lead.country || '',
    state: lead.state || '',
    city: lead.city || '',
    company: (lead.company || lead.companyName || '').replace('N/A', ''),
    industry: lead.industry || '',
    company_location: lead.company_location || '',
    profile_pic: lead.profile_pic || '',
    linkedin_url: lead.linkedin_url || '',
    validation_status: lead.validation_status || 'NOT_VALIDATED'
  };
}

export async function getLeadsDownload(id) {
  const record = await LeadSaved.findById(id, { data: 1, leadSavedUrl: 1, _id: 0 }).lean();

  if (record && record.data && record.data.length > 0) {
    return {
      data: record.data.map(lead => formatLeadData(lead)),
      ...(record.leadSavedUrl && { leadSavedUrl: record.leadSavedUrl })
    };
  }

  let leadSavedRecord = await LeadSaved.findById(id);
  if (!leadSavedRecord) {
    leadSavedRecord = await LeadCampaignSaved.findById(id);
  }
  const originalBatchId = leadSavedRecord?.batchId;

  if (originalBatchId) {
    const batchData = await BatchCsvData.find({
      $or: [
        { csvId: id },
        { batchId: originalBatchId }
      ]
    }, { data: 1, _id: 0 })
      .limit(35000)
      .skip(0)
      .lean();

    if (batchData && batchData.length > 0) {
      const uniqueLeads = new Map();
      batchData.forEach(record => {
        const email = record.data.email;
        if (email && !uniqueLeads.has(email)) {
          uniqueLeads.set(email, record.data);
        }
      });

      const formattedData = {
        data: Array.from(uniqueLeads.values()).map(lead => formatLeadData(lead))
      };
      return formattedData;
    }else{
      throw new HttpErrors.BadRequest("No content find to Download");
    }
  }
  throw new HttpErrors.BadRequest("No content find to Download");
}

export async function saveDownloadFileStatue(id) {
  try {
   await LeadSaved.updateMany(
      { user: id },
      { $set: { isOpen: true } }
    );
  } catch (error) {
    console.error("Error fetching or updating user leads:", error);
    rollbar.error("Error fetching or updating user leads:", error);
  }
}
export async function deleteEmailLead(data, user, workspace) {
  try {
    const {
      email,
      allCampaign = false,
      allDomain = false,
      blocklist = false,
    } = data;

    const ids = await LeadsCampaign.find({
      email,
    }).select("_id");

    const emailIds = [];

    ids.forEach((element) => {
      emailIds.push(element._id);
    });

    await uniboxService.deleteMultipleEmails(emailIds);

    if (allDomain) {
      const domain = await utils.getDomainFromEmail(email);
      await LeadsCampaign.deleteMany({
        email: { $regex: new RegExp(`@${domain}$`, "i") },
        workspaceId: workspace,
      });
    }

    if (allCampaign) {
      await LeadsCampaign.deleteMany({
        email,
        workspaceId: workspace,
      });
    }

    if (blocklist) {
      await warmupService.createBlocklist(email, user, workspace);
    }

    return true;
  } catch (err) {
    throw new HttpErrors.BadRequest("Something went wrong.");
  }
}

export async function deleteBulkEmailLead(data, user, workspace) {
  try {
    const {
      email,
      allCampaign = false,
      allDomain = false,
      blocklist = false,
    } = data;

    const ids = await LeadsCampaign.find({
      email: { $in: email },
    }).select("_id");

    const emailIds = ids.map((el) => el._id);
    if (emailIds.length > 0) {
      await uniboxService.deleteMultipleEmails(emailIds);
    }

    if (allDomain) {
      const domainRegexList = email.map((item) => {
        const domain = utils.getDomainFromEmail(item);
        return new RegExp(`@${domain}$`, "i");
      });

      await LeadsCampaign.deleteMany({
        $or: domainRegexList.map((regex) => ({ email: { $regex: regex } })),
        workspaceId: workspace,
      });
    }
    if (allCampaign) {
      await LeadsCampaign.deleteMany({
        email: { $in: email },
        workspaceId: workspace,
      });
    }
    if (blocklist) {
      for (const item of email) {
        await warmupService.createBlocklist(item, user, workspace);
      }
    }

    return true;
  } catch (err) {
    throw new HttpErrors.BadRequest("Something went wrong.");
  }
}

export async function leadEmails(emails) {
  const invalidEmailGrades = ["B", "C", "D", "E", "F"];
  const excEmailGradesPattern = new RegExp(
    `${invalidEmailGrades.join("|")}`,
    "i"
  );

  const defaultExcEmailDomsList = [
    "aol",
    "gmail",
    "hotmail",
    "icloud",
    "laposte",
    "live",
    "mac",
    "msn",
    "outlook",
    "sina",
    "yahoo",
    "zoho",
  ];
  const excEmailDomsPattern = new RegExp(
    `${defaultExcEmailDomsList.join("|")}`,
    "i"
  );

  emails = emails.filter(
    (emailObj) =>
      emailObj.smtp_valid !== "invalid" &&
      !excEmailGradesPattern.test(emailObj.grade) &&
      !excEmailDomsPattern.test(emailObj.email.split("@")[1])
  );
  emails.sort((a, b) => {
    if (a.grade === b.grade) {
      if (a.type === "professional") return -1;
      if (b.type === "professional") return 1;
      return 0;
    }
    if (a.grade > b.grade) return 1;
    if (a.grade < b.grade) return -1;
  });

  if (emails.length >= 1) {
    return emails[0]?.email;
  } else {
    return null;
  }
}

export async function dataSorting(leadData, user, workspaceId, phoneNumber, bounceStatus = null) {
  try {
    const sortedLeads = [];
    let skipLeads = 0;
    let filterLeads;

    if (leadData.email !== null) {
      if (phoneNumber) {
        filterLeads = filterLeadDataPhone(leadData);
      } else {
        filterLeads = filterLeadData(leadData);
      }

      // Add validation status to the lead data
      if (bounceStatus) {
        filterLeads.validation_status = bounceStatus.toUpperCase();
      }

      sortedLeads.push(filterLeads);
    } else {
      skipLeads = skipLeads + 1;
    }
    return { sortedLeads, skipLeads };
  } catch (error) {
    console.error("Error in dataSorting:", error);
    rollbar.error("Error in dataSorting:", error);
  }
}

async function isLeadBlocked(leadEmail, userId, workspaceId) {
  let blockedLeads = 0;
  let globalBlockedleads = 0;

  const blocklistEmails = await warmupService.getBlockListEmailByUser(
    workspaceId
  );
  const blocklistDomains = await warmupService.getBlockListDomainByUser(
    workspaceId
  );
  const globalBlockListData = await warmupService.getGlobalBlockListData();
  const globalBlockedEmails = globalBlockListData.emails;
  const globalBlockedDomains = globalBlockListData.domains;
  const leadEmailDomain = leadEmail.split("@")[1];
  // Normalize domain for comparison (www.example.com and example.com are treated the same)
  const normalizedLeadDomain = normalizeDomain(leadEmailDomain);

  // Normalize blocklist domains for comparison
  const normalizedBlocklistDomains = blocklistDomains.map(domain => normalizeDomain(domain));
  const normalizedGlobalBlockedDomains = globalBlockedDomains.map(domain => normalizeDomain(domain));

  if (normalizedBlocklistDomains.includes(normalizedLeadDomain)) {
    blockedLeads += 1;
    return { isBlocked: true, blockedLeads, globalBlockedleads };
  } else if (normalizedGlobalBlockedDomains.includes(normalizedLeadDomain)) {
    globalBlockedleads += 1;
    return { isBlocked: true, blockedLeads, globalBlockedleads };
  } else if (blocklistEmails.includes(leadEmail)) {
    blockedLeads += 1;
    return { isBlocked: true, blockedLeads, globalBlockedleads };
  } else if (globalBlockedEmails.includes(leadEmail)) {
    globalBlockedleads += 1;
    return { isBlocked: true, blockedLeads, globalBlockedleads };
  } else {
    return { isBlocked: false, blockedLeads, globalBlockedleads };
  }
}

export async function enrichedStatusUpdate() {
  try {
    const subUserIds = await billingService.getSuccessaiUserIds();
    await WorkspacePlan.updateMany(
      {
        user: { $in: subUserIds }
      },
      {
        $set: { 'planUsage.enrichedCredits': 500 }
      }
    );
  } catch (error) {
    console.error("Error updating Enrichment Leads Credits:", error);
    rollbar.error("Error updating Enrichment Leads Credits:", error);
  }
}

export const removeOldLeadsfromApolloCache = async () => {
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  try {
    const result = await Person.deleteMany({
      createdAt: { $lt: threeMonthsAgo },
    });
  } catch (err) {
    console.error("Error removing old leads:", err);
  }
};

export const countrySynonyms = [
  {
    key: "United States",
    synonyms: [
      "US",
      "USA",
      "United States",
      "United States of America",
      "America",
    ],
  },
  {
    key: "United Kingdom",
    synonyms: ["UK", "United Kingdom"],
  },
  {
    key: "United Arab Emirates",
    synonyms: ["UAE", "United Arab Emirates"],
  },
];

export const matchAgainstMap = {
  locations: ["city", "state", "country"],
  titles: ["title"],
  departments: ["departments", "subdepartments"],
  industries: ["industry"],
  technologies: [
    "technology_names",
    "current_technologies.name",
  ],
  company_domains: ["primary_domain"],
  employee_count: ["estimated_num_employees"],
  annual_revenue: ["annual_revenue"],
  total_funding: ["total_funding"],
  keywords: ["name", "functions", "education", "employment_history", "headline"],
};

export const matchAgainst = ["city", "state", "country"];
export const titles = ["title"];
export const departments = ["departments", "subdepartments"];
export const employee_count = ["estimated_num_employees"];
export const annual_revenue = ["annual_revenue"];
export const total_funding = ["total_funding"];

export async function leadsConfirmation(data) {
  const { leads, campaignId, checkDuplicates, workspaceId } = data;
  let leadsFromCampaign;
  leadsFromCampaign = await LeadsCampaign.find({
    workspaceId: workspaceId,
    email: { $in: leads },
  });
  const matchedEmails = [...new Set(leadsFromCampaign.map(lead => lead?.email))];
  return matchedEmails;
}

export async function handleBouncerWebhook(batchId, total) {
  const apiKey = process.env.USEBOUNCER_API_KEY;
  const url = `https://api.usebouncer.com/v1.1/email/verify/batch/${batchId}/download`;
  // const url = `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/${batchId}`;
  // const url = `http://localhost:8000/api/verify/email/${batchId}`;
  try {
    const response = await axios.get(url, {
      headers: {
        "x-api-key": apiKey,
      },
    });
    console.log("Batch results downloaded successfully:", response?.data?.length);
    await processData(batchId, total, response?.data)
    return response.data;
  } catch (error) {
    console.error("Error fetching batch results:", error.response?.data || error.message);
    return null;
  }
}

export async function handleValidationWebhook(batchId, total) {
  const url = `${process.env.LEAD_VALIDATION_BASE_URL}/verify/email/batch/${batchId}/results`;

  try {
    const response = await axios.get(url, {
      headers: {
        "api-key": process.env.API_KEY,
        "Content-Type": "application/json",
      },
    });

    await processData(
      batchId,
      total,
      response?.data?.results,
      response?.data?.completedAt
    );

    return response.data.results;
  } catch (error) {
    console.error("❌ Error fetching batch results:", error.response?.data || error.message);
    throw new Error(error.response?.data?.message || error.message);
  }
}

export async function processData(batchId, total, data, completion) {
  const savedDoc = await LeadSaved.findOne({ batchIds: { $in: [batchId] } });
  if (savedDoc) {
    await processCsvData(savedDoc, total, data, batchId);
    return;
  }
  const savedCampaignDoc = await LeadCampaignSaved.findOne({ batchIds: { $in: [batchId] } });
  if (savedCampaignDoc) {
    await processCampaignData(savedCampaignDoc, total, data, batchId);
    return;
  }
}

export async function processCsvData(savedDoc, total, data, batchId) {
  const deliverableEmails = data
    ?.filter(response => response?.status === 'deliverable')
    .map(response => response?.email) || [];

  const deliverableLeads = savedDoc?.emailBatches?.filter(lead =>
    deliverableEmails.includes(lead?.email)
  ) || [];

  if (savedDoc.data.length === savedDoc.totalLeads) {
    return
  }

  const leadsToAdd = deliverableLeads.slice(0, savedDoc.totalLeads);

  const updatedDoc = await LeadSaved.findOneAndUpdate(
    { _id: savedDoc?._id },
    {
      $push: { data: { $each: leadsToAdd } },
      $inc: {
        batchDataCount: total,
        totalBatchesCompleted: 1
      },
      $addToSet: { completedBatchIds: batchId }
    },
    { new: true, upsert: false }
  );

  await deductVerifiedLeadCredit(savedDoc?.user, savedDoc?.workspaceId, total);

  const filteredEmails = deliverableLeads.map(item => item.email).filter(Boolean);

  if (filteredEmails.length === 0) {
    return;
  }

  const existingData = await BatchCsvData.find(
    { workspaceId: savedDoc?.workspaceId, "data.email": { $in: filteredEmails } },
    { "data.email": 1 }
  ).lean();

  const existingEmails = new Set(existingData.map(item => item.data.email));
  const uniqueData = deliverableLeads.filter(item => item.email && !existingEmails.has(item.email));
  if (uniqueData.length === 0) {
    return;
  }
  const currentTotalLeadsAdded = savedDoc?.totalLeadsAdded || 0;
  const totalLeads = savedDoc?.totalLeads || 0;
  const remainingLeads = totalLeads - currentTotalLeadsAdded;
  const leadsToInsert = uniqueData.slice(0, remainingLeads);

  const bulkData = leadsToInsert.map(item => ({
    updateOne: {
      filter: { workspaceId: savedDoc?.workspaceId, "data.email": item.email },
      update: {
        $set: {
          workspaceId: savedDoc?.workspaceId,
          batchId: savedDoc?.list,
          createdAt: new Date(),
          updatedAt: new Date(),
          csvId: new mongoose.Types.ObjectId(savedDoc?._id),
          list: savedDoc?.list,
          data: item,
        },
      },
      upsert: true,
    },
  }));

  await performBulkWriteWithRetry(bulkData);

  if (savedDoc?.phoneNumber) {
    const leadCount = await billingService.findUserPlanUsage(savedDoc?.workspaceId);
    const leadsCredits = leadCount?.leadsCredits || 0;
    if (leadsCredits > 0) {
      await deductLeadCredit(savedDoc?.user, savedDoc?.workspaceId, total);
    }
  } else {
    await deductLeadCredit(savedDoc?.user, savedDoc?.workspaceId, total);
  }
  // Check if all batches are completed and batch creation is done
  if (updatedDoc?.batchCreationComplete &&
    updatedDoc?.totalBatchesCompleted >= updatedDoc?.totalBatchesCreated) {
    await LeadSaved.findOneAndUpdate(
      { _id: updatedDoc?._id },
      {
        $set: {
          status: "done",
          emailBatches: []
        }
      },
      { new: true }
    );
  } else if (updatedDoc?.batchDataCount >= updatedDoc?.totalLeads) {
    // Legacy fallback - clear batches if all leads processed
    await LeadSaved.findOneAndUpdate(
      { _id: updatedDoc?._id },
      { $set: { emailBatches: [] } },
      { new: true }
    );
  }
  return;
}

export async function processCampaignData(savedDoc, total, data, batchId) {
  const deliverableEmails = data
    ?.filter(response => response?.status === 'deliverable')
    .map(response => response?.email) || [];

  const deliverableLeads = savedDoc?.emailBatches?.filter(lead =>
    deliverableEmails.includes(lead?.email)
  ) || [];

  const updatedDoc = await LeadCampaignSaved.findOneAndUpdate(
    { _id: savedDoc?._id },
    {
      $inc: {
        batchDataCount: total,
        totalBatchesCompleted: 1
      },
      $addToSet: { completedBatchIds: batchId }
    },
    { new: true, upsert: false }
  );

  const leadsResponse = await saveToCampaignData(
    deliverableLeads,
    savedDoc?.campaign,
    savedDoc?.user,
    savedDoc?.workspaceId,
    savedDoc?.phoneNumber,
    savedDoc?.batchId,
    savedDoc?.list,
  );

  await deductVerifiedLeadCredit(savedDoc?.user, savedDoc?.workspaceId, total);

  // Check if all batches are completed and batch creation is done
  if (updatedDoc?.batchCreationComplete &&
    updatedDoc?.totalBatchesCompleted >= updatedDoc?.totalBatchesCreated) {
    await LeadCampaignSaved.findOneAndUpdate(
      { _id: updatedDoc?._id },
      {
        $set: {
          status: "done",
          emailBatches: []
        }
      },
      { new: true }
    );
  } else if (updatedDoc?.batchDataCount >= updatedDoc?.totalLeads) {
    // Legacy fallback - clear batches if all leads processed
    await LeadCampaignSaved.findOneAndUpdate(
      { _id: updatedDoc?._id },
      { $set: { emailBatches: [] } },
      { new: true }
    );
  }
  return leadsResponse;
}

async function processEmailValidationBulk(savedDoc) {
  savedDoc.processed = savedDoc.quantity;
  savedDoc.status = 'completed';
  savedDoc.completedAt = new Date();
  await deductVerifiedLeadCredit(savedDoc.user, savedDoc.workspace, savedDoc.quantity);
  await deductLeadCredit(savedDoc.user, savedDoc.workspace, savedDoc.quantity);

  await savedDoc.save();
}

export async function recoverStuckBatches() {
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);

  // Find stuck LeadSaved documents
  const stuckLeadDocs = await LeadSaved.find({
    status: { $in: ["inprogress", "validating"] },
    updatedAt: { $lt: thirtyMinutesAgo },
    useBounce: true,
    chunkModeEnabled: { $ne: true },
  });

  // Find stuck LeadCampaignSaved documents
  const stuckCampaignDocs = await LeadCampaignSaved.find({
    status: { $in: ["inprogress", "validating"] },
    updatedAt: { $lt: thirtyMinutesAgo },
    useBounce: "true",
    chunkModeEnabled: { $ne: true },
  });

  const recoveryResults = {
    leadSaved: [],
    campaignSaved: []
  };

  // Process stuck LeadSaved documents
  for (const doc of stuckLeadDocs) {
    const result = await recoverStuckDocument(doc, LeadSaved, 'LeadSaved');
    recoveryResults.leadSaved.push(result);
  }

  // Process stuck LeadCampaignSaved documents  
  for (const doc of stuckCampaignDocs) {
    const result = await recoverStuckDocument(doc, LeadCampaignSaved, 'LeadCampaignSaved');
    recoveryResults.campaignSaved.push(result);
  }

  return recoveryResults;
}

async function recoverStuckDocument(doc, Model, modelName) {
  const recovery = {
    id: doc._id,
    modelName,
    action: 'none',
    reason: ''
  };

  try {
    if (doc?.chunkModeEnabled) {
      recovery.action = 'skipped';
      recovery.reason = 'Skipped legacy stuck-batch recovery because chunk mode is enabled';
      return recovery;
    }

    // Check if we have batch tracking data
    if (typeof doc.totalBatchesExpected === 'number' &&
      typeof doc.totalBatchesCreated === 'number' &&
      typeof doc.totalBatchesCompleted === 'number') {

      // Case 1: All batches created and completed
      if (doc.batchCreationComplete &&
        doc.totalBatchesCompleted >= doc.totalBatchesCreated) {
        await Model.findOneAndUpdate(
          { _id: doc._id },
          { $set: { status: "done", emailBatches: [] } }
        );
        recovery.action = 'completed';
        recovery.reason = 'All batches created and completed';
      }

      // Case 2: Batch creation incomplete but no recent activity
      else if (!doc.batchCreationComplete && doc.totalBatchesCreated > 0) {
        await Model.findOneAndUpdate(
          { _id: doc._id },
          {
            $set: {
              batchCreationComplete: true,
              status: doc.totalBatchesCompleted >= doc.totalBatchesCreated ? "done" : "validating"
            }
          }
        );
        recovery.action = 'marked_creation_complete';
        recovery.reason = 'Forced batch creation complete due to timeout';
      }

      // Case 3: Waiting for webhook responses too long
      else if (doc.status === 'validating' && doc.batchCreationComplete) {
        // Check if we have all expected batches but some webhooks failed
        const missingBatches = doc.totalBatchesCreated - doc.totalBatchesCompleted;
        if (missingBatches > 0) {
          await Model.findOneAndUpdate(
            { _id: doc._id },
            {
              $set: {
                status: "done",
                emailBatches: [],
                totalBatchesCompleted: doc.totalBatchesCreated // Force complete
              }
            }
          );
          recovery.action = 'force_completed';
          recovery.reason = `Forced completion - ${missingBatches} webhooks may have failed`;
        }
      }
    }

    // Legacy recovery - use old logic if new tracking fields missing
    else if (doc.emailBatches && doc.emailBatches.length > 0 &&
      doc.batchDataCount >= doc.totalLeads) {
      await Model.findOneAndUpdate(
        { _id: doc._id },
        { $set: { status: "done", emailBatches: [] } }
      );
      recovery.action = 'legacy_completed';
      recovery.reason = 'Legacy recovery - batch data count >= total leads';
    }

  } catch (error) {
    recovery.action = 'error';
    recovery.reason = error.message;
  }

  return recovery;
}

export async function updateEmailBatches(batchId, filteredDataSelected) {
  return await LeadSaved.findOneAndUpdate(
    { batchId },
    {
      $push: { emailBatches: { $each: filteredDataSelected } },
    },
    { new: true, upsert: true }
  );
}

export async function processEmailBatches(savedDoc, phoneNumber) {
  const emails = savedDoc?.emailBatches.map(({ email }) => email);
  const emailStatusResponses = await checkEmailStatusFromUseBouncerBulk(emails);

  await LeadSaved.findOneAndUpdate(
    { batchId: savedDoc?.batchId },
    {
      $push: { batchIds: emailStatusResponses?.batchId },
      phoneNumber,
    },
    { new: true, upsert: true }
  );
}

export async function updateEmailBatchesCampaign(batchId, filteredDataSelected, batchAdjustment) {
  return await LeadCampaignSaved.findOneAndUpdate(
    { batchId },
    {
      $push: { emailBatches: { $each: filteredDataSelected } },
      ...(batchAdjustment && { $inc: { totalLeads: -batchAdjustment } }),
    },
    { new: true, upsert: true }
  );
}

export async function processEmailBatchesCampaign(savedDoc, phoneNumber) {
  const emails = savedDoc?.emailBatches.map(({ email }) => email);
  const emailStatusResponses = await checkEmailStatusFromUseBouncerBulk(emails);

  await LeadCampaignSaved.findOneAndUpdate(
    { batchId: savedDoc?.batchId },
    {
      $push: { batchIds: emailStatusResponses?.batchId },
      phoneNumber,
    },
    { new: true, upsert: true }
  );
}

export async function getLeadCampaignsUsers(leadIds) {
  try {
    let leads = await LeadsCampaign.find({ _id: { $in: leadIds } });

    const updatedLeads = await Promise.all(
      leads.map(async (lead) => {
        const additionalData = await fetchLeadDataByEmailIdFromCenteralDataBase(lead.email);
        return {
          ...lead.toObject(),
          additionalData,
        };
      })
    );

    return updatedLeads;
  } catch (error) {
    console.error("Error fetching leads:", error);
    return [];
  }
}

export async function getUserCampaigns(body) {
  const { email, workspaceId, loggedInUser } = body;
  try {
    const leads = await LeadsCampaign.find({ email, workspaceId, createdBy: loggedInUser }).populate({
      path: "campaign",
      model: Campaign,
      select: "name status startDate endDate options createdBy workspaceId",
    });

    if (!leads || leads.length === 0) {
      return {
        success: false,
        message: "No campaigns found for this email.",
        originalData: [],
        campaigns: [],
      };
    }
    const campaigns = leads
      .map((lead) => lead.campaign)
      .filter((campaign) => campaign !== null);

    const uniqueCampaigns = Array.from(
      new Map(campaigns.map((campaign) => [campaign._id.toString(), campaign])).values()
    );

    const leadIds = leads.map((lead) => lead._id);
    const campaignIds = uniqueCampaigns.map((campaign) => campaign._id);

    const campaignEmails = await CampaignEmail.find({
      campaign_id: { $in: campaignIds },
      lead_id: { $in: leadIds },
    });

    const emailMailboxes = campaignEmails.map((email) => email.from);
    const mailboxAccounts = await Account.find({ _id: { $in: emailMailboxes } });

    const emailGroups = campaignEmails.reduce((acc, email) => {
      const campaignId = email.campaign_id.toString();
      if (!acc[campaignId]) {
        acc[campaignId] = [];
      }
      acc[campaignId].push(email);
      return acc;
    }, {});

    const campaignsWithEmails = uniqueCampaigns.map((campaign) => ({
      ...campaign.toObject(),
      emails: emailGroups[campaign._id.toString()] || [],
    }));

    return {
      success: true,
      message: "Campaigns fetched successfully.",
      originalData: leads,
      campaigns: campaignsWithEmails,
      mailboxes: mailboxAccounts
    };
  } catch (error) {
    console.error("Error fetching campaigns by email:", error);
    return {
      success: false,
      message: "An error occurred while fetching campaigns.",
      error,
    };
  }
}

async function resolveDealPipelineStage(labelId) {
  let labelIdResult = null;
  let stageIdResult = null;

  const emailLabel = await CampaignEmailLabel.findOne({ _id: labelId });
  if (emailLabel) {
    labelIdResult = emailLabel._id;

    const matchedStage = await DealpipelineStage.findOne({ title: emailLabel.name });
    if (matchedStage) {
      stageIdResult = matchedStage._id;
    }

  } else {
    // If not found in CampaignEmailLabel, try looking directly in DealpipelineStage
    const stage = await DealpipelineStage.findOne({ _id: labelId });
    if (stage) {
      stageIdResult = stage._id;

      const matchedLabel = await CampaignEmailLabel.findOne({ name: stage.title });
      if (matchedLabel) {
        labelIdResult = matchedLabel._id;
      }
    }
  }

  return {
    labelId: labelIdResult,
    stageId: stageIdResult
  };
}

export async function changeLabel(leadCampaignId, newLabel, oldLabel, isDealPipelineUser) {
  try {
    if (isDealPipelineUser) {
      const leadCampaign = await LeadsCampaign.findOne({ _id: leadCampaignId });
      if (!leadCampaign) {
        throw new Error("Lead campaign not found");
      }

      const { labelId: oldLabelId, stageId: oldStageId } = await resolveDealPipelineStage(oldLabel);
      const { labelId: newLabelId, stageId: newStageId } = await resolveDealPipelineStage(newLabel);

      const isCustomPipelineLeadUser = leadCampaign?.addedFromDealPipeline && leadCampaign?.pipelineStageId !== null;

      const query = {
        _id: leadCampaignId,
        $or: [{ label: oldLabelId }, { pipelineStageId: oldStageId }],
      };

      const update = {
        $set: {
          label: newLabelId,
          pipelineStageId: newStageId,
        },
      };

      const updatedLeadCampaign = await LeadsCampaign.findOneAndUpdate(
        query,
        update,
        { new: true }
      );
      return !!updatedLeadCampaign;
    } else {
      const updatedCampaignEmail = await CampaignEmail.findOneAndUpdate(
        { lead_id: leadCampaignId, label: oldLabel },
        { $set: { label: newLabel } },
        { new: true }
      );

      if (updatedCampaignEmail) {
        return true;
      } else {
        return false;
      }
    }
  } catch (err) {
    throw new HttpErrors.BadRequest(err.response);
  }
}

export async function removeDeal(leadCampaignId, labelId) {
  try {
    const deletedCampaignEmail = await CampaignEmail.findOneAndDelete(
      { lead_id: leadCampaignId, label: labelId }
    );

    const deleteLeadCampaign = await LeadsCampaign.findOneAndDelete(
      { _id: leadCampaignId }
    );

    if (deletedCampaignEmail && deleteLeadCampaign) {
      return true;
    } else {
      return false;
    }
  } catch (error) {
    throw new HttpErrors.BadRequest(err.response.data);

  }
}

export async function migrateLeads() {
  try {
    console.log('🚀 Starting lead migration...');

    const batchSize = 10;

    while (true) {
      const leadSavedList = await LeadSaved.find({
        migrated: { $ne: true },
        workspaceId: { $exists: true, $ne: null },
        batchId: { $exists: true, $ne: null },
        "data": { $exists: true, $not: { $size: 0 } }
      }).limit(batchSize);

      if (leadSavedList.length === 0) {
        console.log('✅ No more leads to migrate. Process completed.');
        break;
      }

      console.log(`Processing batch of ${leadSavedList.length} LeadSaved records...`);

      let allLeadsProcessed = true;
      const bulkUpdateOps = [];
      const leadIdsToMarkMigrated = new Set();

      for (const leadSaved of leadSavedList) {
        const workspaceId = leadSaved.workspaceId;
        const batchId = leadSaved.batchId;
        const csvId = leadSaved.csvId || leadSaved._id;

        if (!Array.isArray(leadSaved.data)) {
          console.log(`⚠️ Skipping LeadSaved ID: ${leadSaved._id} because data is not an array.`);
          leadIdsToMarkMigrated.add(leadSaved._id.toString());
          continue;
        }

        const uniqueLeads = leadSaved.data.filter(lead => {
          if (!lead || !lead.email) {
            console.log(`⚠️ Skipping invalid lead: ${JSON.stringify(lead)}`);
            return false;
          }
          return true;
        });

        if (uniqueLeads.length === 0) {
          console.log(`⚠️ Skipping LeadSaved ID: ${leadSaved._id} as all emails are missing.`);
          leadIdsToMarkMigrated.add(leadSaved._id.toString());
          continue;
        }

        allLeadsProcessed = false;

        uniqueLeads.forEach(item => {
          bulkUpdateOps.push({
            updateOne: {
              filter: { workspaceId, "data.email": item.email },
              update: {
                $set: {
                  workspaceId,
                  batchId,
                  createdAt: leadSaved.createdAt || new Date(),
                  updatedAt: new Date(),
                  csvId: new mongoose.Types.ObjectId(csvId),
                  data: item,
                },
              },
              upsert: true,
            },
          });
        });

        leadIdsToMarkMigrated.add(leadSaved._id.toString());
      }

      if (bulkUpdateOps.length > 0) {
        const insertResult = await performBulkWriteWithRetry(bulkUpdateOps);
        console.log(`✅ Batch processed: ${insertResult.modifiedCount} updated, ${insertResult.upsertedCount} inserted.`);
      }

      if (leadIdsToMarkMigrated.size > 0) {
        await LeadSaved.updateMany(
          { _id: { $in: [...leadIdsToMarkMigrated] } },
          { $set: { migrated: true } }
        );
        console.log(`✅ ${leadIdsToMarkMigrated.size} LeadSaved records marked as migrated.`);
      }

      if (allLeadsProcessed) {
        console.log('✅ All remaining leads are invalid. Stopping migration.');
        break;
      }
    }

    console.log('🎉 Migration process completed successfully.');
  } catch (error) {
    console.error('❌ Error during migration:', error);
  }
}


export async function getLeadCampaignsByLabels(labels) {
  let { labels: labelId, workspaceId } = labels;

  try {
    const leads = await LeadsCampaign.find({ label: labelId, addedFromDealPipeline: true, workspaceId });
    return leads;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || "Failed to delete pipeline stage");
  }
}

export async function addDealValue(lead_id, dealValue, labelId) {
  try {
    const leadCampaign = await LeadsCampaign.findOne({ _id: lead_id });
    if (!leadCampaign) {
      throw new Error("Not found");
    }
    leadCampaign.valuePerDeal = dealValue;

    await leadCampaign.save({ validateBeforeSave: false });
    return leadCampaign;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || "failed to add deal value");
  }
}

export async function getLeadCampaignsByPipeline(request) {
  const { pipelineId, pipelineStageId } = request;
  try {
    const leads = await LeadsCampaign.find({ pipelineId, pipelineStageId });
    return leads;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || " Failed to get pipeline stage");
  }
}

export async function getLeadsCampaignByWorkspaceAndStage(request) {
  const { workspaceId, pipelineStageId } = request;
  try {
    const leads = await LeadsCampaign.find({ pipelineStageId, workspaceId });
    return leads;
  } catch (err) {
    const statusCode = err.statusCode || 500;
    let ErrorClass = HttpErrors.InternalServerError;

    if (statusCode !== 500 && HttpErrors[err.name]) {
      ErrorClass = HttpErrors[err.name];
    }

    throw new ErrorClass(err.message || "Failed to get pipeline stage");
  }
}

// Filter company data from the API response
export function filterCompanyData(company) {
  return {
    id: company?.id,
    name: company?.name,
    website: company?.website_url,
    domain: company?.primary_domain,
    phone: company?.phone_number,
    linkedin_url: company?.linkedin_url,
    industry: company?.industry,
    founded_year: company?.founded_year,
    location: company?.location,
    country: company?.country,
    state: company?.state,
    city: company?.city,
    employee_count: company?.estimated_num_employees,
    annual_revenue: company?.annual_revenue,
    technologies: company?.technologies,
    crunchbase_url: company?.crunchbase_url,
    description: company?.description,
    logo_url: company?.logo_url
  };
}

// Save companies to list
export async function saveCompaniesToList(companies, workspaceId, listId, options = {}) {
  const filteredDomains = companies.map(item => item.domain).filter(Boolean);

  if (filteredDomains.length === 0) return;

  // Don't check for existing data here since we want companies in multiple lists
  const bulkData = companies.map(item => ({
    updateOne: {
      filter: { workspaceId, "data.domain": item.domain, list: listId },
      update: {
        $set: {
          workspaceId,
          createdAt: new Date(),
          updatedAt: new Date(),
          list: listId,
          ...(options?.queryHash ? { queryHash: options.queryHash } : {}),
          ...(options?.source ? { source: options.source } : {}),
          data: item,
        },
      },
      upsert: true,
    },
  }));

  await performBulkWriteWithRetry(bulkData, 0, ComapnyBatchCsvData);
}

// Process company requests
export async function processCompanyRequests(jobData, saveCSV, workspaceId, batchId, user) {
  const { listId, listStatus, queryHash, allListIds } = jobData[0].data;
  const concurrency = 25;
  const results = [];

  const { results: fetchedData, errors } = await PromisePool.for(jobData)
    .withConcurrency(concurrency)
    .process(async (job, index) => {
      const {
        name,
        locations,
        states,
        cities,
        industries,
        technologies,
        domains,
        exclude_domains,
        keywords,
        company_keywords,
        exclude_keywords,
        employee_count,
        annual_revenue,
        founded_year,
        startFrom,
        per_page,
      } = job.data.newData;

      const searchParams = {
        name,
        locations,
        states,
        cities,
        industries,
        technologies,
        domains,
        exclude_domains,
        keywords,
        company_keywords,
        exclude_keywords,
        employee_count,
        annual_revenue,
        founded_year,
        startFrom,
        per_page,
      };

      const filteredParams = Object.fromEntries(
        Object.entries(searchParams).filter(([_, value]) => {
          if (value == null) return false;
          if (Array.isArray(value)) {
            return value.filter(v => v != null).length > 0;
          }
          return true;
        })
      );

      if (saveCSV) {
        const existingJob = await CompanySaved.exists({
          workspaceId,
          status: 'inprogress'
        });

        if (!existingJob) {
          const parentJob = await CompanySaved.findOneAndUpdate(
            { batchId },
            {
              $set: {
                filteredParams: JSON.stringify(filteredParams),
                user: JSON.stringify(user)
              }
            },
            { new: true }
          );

          const initialChunk = await bootstrapInitialBulkChunk({
            parentDoc: parentJob,
            parentModel: "CompanySaved",
            jobType: "company_export",
            queueName: COMPANY_EXPORT_QUEUE,
            requestedCount: parentJob?.totalCompanies || 0,
            workspaceId,
            batchId,
            queryHash,
          });

          const jobData = [{
            name: "companyLookUpJob",
            data: buildChunkQueuePayload({
              queueName: COMPANY_EXPORT_QUEUE,
              parentDoc: parentJob,
              queryHash,
              chunkId: initialChunk?._id || null,
            }),
            opts: {
              attempts: 1,
              removeOnComplete: { age: 3600, count: 1 },
              removeOnFail: { age: 6 * 3600 },
            },
          }];

          await enqueueInitialBulkJob({
            queue: workercompanyquery,
            queueName: COMPANY_EXPORT_QUEUE,
            jobData,
            requiredFields: ["workspaceId", "batchId"],
            source: "searchCompany.saveCsv.addBulk",
            parentDoc: parentJob,
            parentModel: "CompanySaved",
            initialChunk,
            workspaceId,
            batchId,
          });
        } else {
          await CompanySaved.findOneAndUpdate(
            { batchId },
            {
              $set: {
                status: "pending",
                filteredParams: JSON.stringify(filteredParams),
                user: JSON.stringify(user)
              }
            }
          );
        }
      } else {
        const result = await fetchCompanyDataFromCenteralDataBase({
          filteredParams,
        });
        results.push(result.records);
      }
    });

  if (errors.length) {
    console.error("Some company requests failed:", errors);
  }

  return results.flat();
}

// Save company to CSV
export async function saveCompanyToCsv({ workspaceId, batchId, user, response, csvId, listId, listStatus, queryHash, allListIds = [] }) {
  try {
    const filteredDataSelected = response?.map(filterCompanyData);
    // console.log("Filtered data selected:", filteredDataSelected);
    const findSavedObj = await CompanySaved.findOne({ batchId });
    if (findSavedObj) {
      const filteredDomains = filteredDataSelected.map(i => i.domain).filter(Boolean);
      if (filteredDomains.length === 0) return;

      const existingData = await ComapnyBatchCsvData.find(
        { workspaceId, "data.domain": { $in: filteredDomains } },
        { "data.domain": 1 }
      ).lean();

      const existingDomains = new Set(existingData.map(i => i.data.domain));
      const uniqueData = filteredDataSelected.filter(i => i.domain && !existingDomains.has(i.domain));
      if (uniqueData.length === 0) return;

      const current = findSavedObj?.totalCompaniesAdded || 0;
      const total = findSavedObj?.totalCompanies || 0;
      const remaining = total - current;
      if (remaining <= 0) {
        const p = batchId.split('_')[0];
        await CompanySaved.updateMany(
          { $or: [{ batchId }, { batchId: { $regex: `^${p}_\\d+$` } }] },
          { $inc: { count: 1 }, $set: { status: "done" } }
        );
        return;
      }

      const companiesToInsert = uniqueData.slice(0, remaining);
      await CompanySaved.findOneAndUpdate(
        { batchId },
        { $inc: { totalCompaniesAdded: companiesToInsert.length } },
        { new: true, upsert: true }
      );

      const p = batchId.split('_')[0];
      await CompanySaved.updateMany(
        { batchId: { $regex: `^${p}_\\d+$` } },
        { $inc: { totalCompaniesAdded: companiesToInsert.length }, $set: { status: "inprogress" } }
      );

      const listsToSave = allListIds && allListIds.length > 0
        ? allListIds
        : (findSavedObj.targetListIds && findSavedObj.targetListIds.length > 0
          ? findSavedObj.targetListIds
          : [listId]);

      for (const currentListId of listsToSave) {
        const bulkData = companiesToInsert.map(item => ({
          updateOne: {
            filter: { workspaceId, "data.domain": item.domain, list: currentListId },
            update: {
              $set: {
                workspaceId,
                batchId: findSavedObj.batchId || batchId,
                createdAt: new Date(),
                updatedAt: new Date(),
                csvId: new mongoose.Types.ObjectId(csvId || findSavedObj._id),
                queryHash,
                source: 'LEAD_FINDER',
                list: currentListId,
                data: item,
              },
            },
            upsert: true,
          },
        }));

        await performBulkWriteWithRetry(bulkData, 0, ComapnyBatchCsvData);
      }

      const updated = await CompanySaved.findOne({ batchId });
      if (updated.totalCompaniesAdded >= updated.totalCompanies) {
        await CompanySaved.updateMany(
          { $or: [{ batchId }, { batchId: { $regex: `^${p}_\\d+$` } }] },
          { $set: { status: "done" } }
        );
      }

      const count = companiesToInsert?.length;
      await deductLeadCreditAdvance(workspaceId, count);
      await deductLeadCredit(user, workspaceId, count);
    }
  } catch (e) {
    console.log('Error in saveCompanyToCsv:', e);
  }

}

// Fetch multiple companies by IDs
export async function fetchMultipleCompaniesByIds(ids) {
  const apiKey = process.env.ELASTIC_SEARCH_API_KEY;
  const url = process.env.ELASTIC_SEARCH_URL;
  try {
    const companies = await fetchCompanyDetails(ids, apiKey, url);
    return companies;
  } catch (error) {
    console.error("Error fetching companies by IDs:", error);
    return [];
  }
}

export async function companyLookup(
  ids,
  name,
  usersId,
  workspaceId,
  dataSelected,
  batchId,
  start,
  end,
  totalSelected,
  page_size,
  query,
  all_results,
  totalCompanies,
  list
) {
  const requiredCredits = all_results ? totalCompanies : (ids ? (Array.isArray(ids) ? ids.length : 1) : 0);
  const hasEnoughCredits = await checkIfUserHasEnoughLeadCredits(workspaceId, requiredCredits);
  if (!hasEnoughCredits) {
    throw new HttpErrors.BadRequest("Insufficient lead credits in your plan. Please upgrade your plan.");
  }

  const user = await User.findById({ _id: usersId });
  const queryString = typeof query === "string" ? query : JSON.stringify(query);
  const queryHash = crypto.createHash("md5").update(queryString).digest("hex");
  // Handle query-based lookup (all_results = true)
  if (all_results) {
    const deductLeadCreditCount = totalCompanies;
    const listStatus = list ? true : false;
    let listIds = [];
    if (list) {
      if (Array.isArray(list)) {
        listIds = list;
      } else {
        listIds = [list];
      }
    } else {
      const defaultListId = await getOrCreateList(user, workspaceId, "company");
      listIds = [defaultListId];
    }
    const companySavedPromises = listIds.map(async (listId, index) => {
      return CompanySaved.create({
        user,
        name: listStatus ? `List [${name}]` : name || "query",
        status: "pending",
        workspaceId,
        batchId: index === 0 ? batchId : `${batchId}_${index}`,
        totalCompanies: totalCompanies + 1,
        query: query,
        queryHash: queryHash,
        list: listId,
        listStatus,
        targetListIds: listIds
      });
    });

    await Promise.all(companySavedPromises);
    const isCompanyDownload = true;
    const newData = await extractQueryData(query, all_results, page_size, totalSelected, start, end, isCompanyDownload);
    const userObj = user.toObject();
    const currentPage = start;
    const currentBatchSize = 100;

    const jobData = {
      data: {
        user: userObj,
        batchId: batchId,
        workspaceId,
        query,
        queryHash,
        listId: listIds[0],
        listStatus,
        allListIds: listIds,
        data: {
          ...query,
          start,
          end,
          totalSelected,
          listId: listIds[0],
          listStatus
        },
        newData: {
          ...newData,
          startFrom: currentPage,
          per_page: currentBatchSize,
        },
      },
    };

    const saveCSV = true;
    const response = await processCompanyRequests([jobData], saveCSV, workspaceId, batchId, user);

    await saveCompanyToCsv({
      workspaceId,
      batchId: batchId,
      user,
      response,
      csvId: null,
      listId: listIds[0],
      listStatus,
      queryHash,
      allListIds: listIds
    });

    return { message: "Downloading companies completed successfully..." };
  }

  // Handle ID-based lookup
  const deductLeadCreditCount = ids?.length;
  await deductLeadCreditAdvance(workspaceId, deductLeadCreditCount);

  // Fetch companies by IDs
  const idsArray = Array.isArray(ids) ? ids : [ids];
  const fetchedCompanies = await fetchMultipleCompaniesByIds(idsArray);
  const validFetchedCompanies = Object.values(fetchedCompanies).filter(company => company !== null);

  // Filter company data
  const filteredDataSelected = validFetchedCompanies?.map(filterCompanyData);

  const companiesCount = filteredDataSelected?.length;

  let listIds = [];
  if (list && (Array.isArray(list) ? list.length > 0 : true)) {
    listIds = Array.isArray(list) ? list : [list];
  } else {
    const defaultListId = await getOrCreateList(user, workspaceId, "company");
    listIds = [defaultListId];
  }
  const findSavedObjs = await Promise.all(
    listIds.map((_, index) => CompanySaved.findOne({
      batchId: index === 0 ? batchId : `${batchId}_${index}`
    }))
  );

  if (findSavedObjs.some(obj => obj)) {
    for (let i = 0; i < listIds.length; i++) {
      if (findSavedObjs[i]) {
        findSavedObjs[i].data = findSavedObjs[i].data.concat(filteredDataSelected);
        findSavedObjs[i].totalCompaniesAdded = (findSavedObjs[i].totalCompaniesAdded || 0) + filteredDataSelected.length;
        findSavedObjs[i].totalCompanies = (findSavedObjs[i].totalCompanies || 0) + ids.length;
        findSavedObjs[i].targetListIds = listIds;
        await findSavedObjs[i].save();
      }
    }
    for (const listId of listIds) {
      if (list) {
        await saveCompaniesToList(filteredDataSelected, workspaceId, listId, { queryHash, source: 'LEAD_FINDER' });
      }
    }

    // Deduct credits and track usage
    await deductLeadCreditAdvance(workspaceId, deductLeadCreditCount);
    await deductLeadCredit(user, workspaceId, companiesCount);
    return { message: "Importing companies: In progress..." };
  } else {
    const listStatus = list ? true : false;
    const companySavedPromises = listIds.map(async (listId, index) => {
      return CompanySaved.create({
        user,
        name,
        status: "done",
        companyIds: ids,
        workspaceId,
        data: filteredDataSelected,
        totalCompanies: ids.length,
        totalCompaniesAdded: filteredDataSelected.length,
        batchId: index === 0 ? batchId : `${batchId}_${index}`,
        list: listId,
        listStatus,
        queryHash: queryHash,
        targetListIds: listIds
      });
    });

    const companySavedObjects = await Promise.all(companySavedPromises);

    // Save companies to ComapnyBatchCsvData for each list
    for (const listId of listIds) {
      if (listStatus) {
        await saveCompaniesToList(filteredDataSelected, workspaceId, listId, { queryHash, source: 'LEAD_FINDER' });
      }


      const bulkData = filteredDataSelected.map(item => ({
        updateOne: {
          filter: { workspaceId, "data.domain": item.domain, list: listId },
          update: {
            $set: {
              workspaceId,
              batchId: batchId,
              createdAt: new Date(),
              updatedAt: new Date(),
              csvId: new mongoose.Types.ObjectId(companySavedObjects[0]._id),
              queryHash,
              source: 'LEAD_FINDER',
              list: listId,
              data: item
            },
          },
          upsert: true,
        },
      }));

      if (bulkData.length > 0) {
        await ComapnyBatchCsvData.bulkWrite(bulkData, {
          ordered: false,
          writeConcern: { w: 'majority', wtimeout: 5000 }
        });
      }
    }

    await deductLeadCreditAdvance(workspaceId, deductLeadCreditCount);
    await deductLeadCredit(user, workspaceId, companiesCount);

    return { message: "Companies saved successfully." };
  }
}

/**
 * Get paginated saved company download files
 * @param {Object} query - Query parameters for filtering
 * @param {Object} options - Pagination and sorting options
 * @returns {Promise<Object>} - Paginated company download records
 */
export async function getSaveCompanyDownloadFile(query, options) {
  try {
    const paginatedResults = await CompanySaved.paginate(query, {
      select: "_id user workspaceId name status createdAt updatedAt data totalCompanies isOpen companyIds dataLength totalCompaniesAdded totalCompaniesProcessed companySavedUrl queryHash listStatus errorMessage totalBatchesExpected totalBatchesCreated totalBatchesCompleted batchCreationComplete chunkModeEnabled",
      ...options,
      lean: true,
    });

    // Transform results to exclude actual data for better performance
    paginatedResults.docs = await Promise.all(paginatedResults.docs.map(async (doc) => {
      const requestedCount = doc?.totalCompanies || doc?.companyIds?.length || doc?.dataLength || doc?.data?.length || 0;
      const successfulCount = doc?.totalCompaniesAdded || doc?.dataLength || doc?.data?.length || 0;
      const totalCompaniesProcessed = doc?.totalCompaniesProcessed || 0;
      const rawProcessedCount = Math.max(successfulCount, totalCompaniesProcessed);
      const processedCount = requestedCount > 0
        ? Math.min(requestedCount, rawProcessedCount)
        : rawProcessedCount;
      const chunkMeta = await getChunkAwareBulkMeta({
        doc,
        parentModel: "CompanySaved",
        jobType: doc?.listStatus ? "list_import" : "company_export",
        requestedCount,
        processedCount,
        successfulCount,
        failedCount: Math.max(0, processedCount - successfulCount),
        pendingValidationCount: 0,
        totalBatchesExpected: doc?.totalBatchesExpected || 0,
        totalBatchesCreated: doc?.totalBatchesCreated || 0,
        totalBatchesCompleted: doc?.totalBatchesCompleted || 0,
        batchCreationComplete: !!doc?.batchCreationComplete,
      });

      return {
        ...buildBulkJobMeta({
          doc,
          jobType: doc?.listStatus ? "list_import" : "company_export",
          entityType: "companies",
          requestedCount,
          processedCount: chunkMeta.processedCount,
          successfulCount: chunkMeta.successfulCount,
          downloadableCount: doc?.listStatus ? 0 : chunkMeta.successfulCount,
          failedCount: chunkMeta.failedCount,
          pendingValidationCount: chunkMeta.pendingValidationCount,
        totalBatchesExpected: chunkMeta.totalBatchesExpected,
        totalBatchesCreated: chunkMeta.totalBatchesCreated,
        totalBatchesCompleted: chunkMeta.totalBatchesCompleted,
        batchCreationComplete: chunkMeta.batchCreationComplete,
        chunkModeEnabled: !!doc?.chunkModeEnabled,
        statusOverride: chunkMeta.statusOverride,
        stageOverride: chunkMeta.stageOverride,
        errorMessageOverride: chunkMeta.errorMessageOverride,
        }),
        data: undefined, // Remove the actual data from the response
      };
    }));

    return paginatedResults;
  } catch (error) {
    console.error("Error fetching company download files:", error);
    throw error;
  }
}

/**
 * Get actual company data for a specific download file
 * @param {String} id - ID of the saved company file
 * @returns {Promise<Object>} - The company data
 */
export async function getCompaniesDownload(id) {
  try {
    const saved = await CompanySaved.findById(id, { data: 1, companySavedUrl: 1, batchId: 1, list: 1, totalCompanies: 1, totalCompaniesAdded: 1, _id: 0 });
    if (saved && Array.isArray(saved.data) && saved.data.length > 0) {
      const uniq = new Map();
      for (const c of saved.data) {
        const k = c?.domain || c?.website || c?.name;
        if (k && !uniq.has(k)) uniq.set(k, c);
        if (!k) uniq.set(`${uniq.size}_${Date.now()}`, c);
      }
      const limit = Math.min(saved.totalCompaniesAdded || saved.totalCompanies || uniq.size, uniq.size);
      return { data: Array.from(uniq.values()).slice(0, limit) };
    }

    const meta = await CompanySaved.findById(id, { batchId: 1, list: 1, totalCompanies: 1, totalCompaniesAdded: 1 });
    if (!meta) throw new HttpErrors.BadRequest("No content find to Download")

    const base = (meta.batchId || '').split('_')[0];
    const listId = meta.list;

    let docs = await ComapnyBatchCsvData.find(
      { list: listId, batchId: { $regex: `^${base}` } },
      { data: 1, _id: 0 }
    ).limit(35000);

    if (!docs || docs.length === 0) {
      docs = await ComapnyBatchCsvData.find(
        { list: listId, csvId: id },
        { data: 1, _id: 0 }
      ).limit(35000);
    }

    if (!docs || docs.length === 0) throw new HttpErrors.BadRequest("No content find to Download")

    const uniq = new Map();
    for (const r of docs) {
      const d = r?.data || {};
      const k = d?.domain || d?.website || d?.name;
      if (k && !uniq.has(k)) uniq.set(k, d);
      if (!k) uniq.set(`${uniq.size}_${Date.now()}`, d);
    }

    const limit = Math.min(meta.totalCompaniesAdded || meta.totalCompanies || uniq.size, uniq.size);
    return { data: Array.from(uniq.values()).slice(0, limit) };
  } catch (error) {
    console.error(`Error retrieving company data for ID ${id}:`, error);
    throw error;
    return { data: [] };
  }
}

/**
 * Get paginated saved company download files
 * @param {Object} query - Query parameters for filtering
 * @param {Object} options - Pagination and sorting options
 * @returns {Promise<Object>} - Paginated company download records
 */


/**
 * Get actual company data for a specific download file
 * @param {String} id - ID of the saved company file
 * @returns {Promise<Object>} - The company data
 */

export async function leadsCampaignStatusUpdate() {
  await pingSite24x7("leadsCampaignStatusUpdate", Constants.CRON_START);
  try {
    const campaignList = await Campaign.find({ status: "active" });
    for (const campaign of campaignList) {
      const allLeads = await LeadsCampaign.find({
        campaign: campaign._id,
        status: {
          $in: [
            LeadStatus.Contacted,
            LeadStatus.NotContacted,
            LeadStatus.Completed,
            LeadStatus.Bounced,
            LeadStatus.Unsubscribe,
          ],
        },
      });
      let isCampaignSequenceCompleted = true;
      for (const lead of allLeads) {
        // Skip leads that are already in terminal states
        if ([LeadStatus.Completed, LeadStatus.Bounced, LeadStatus.Unsubscribe].includes(lead.status)) continue;
        let isLeadSequenceCompleted = true;
        const campaignSequence = await campaignService.getLastSequence({
          campaign: lead.campaign,
        });
        const leadSequence = await campaignService.getLeadLastSequence(
          lead._id,
          lead.campaign
        );
        if (
          campaignSequence &&
          leadSequence &&
          campaignSequence?.step === leadSequence?.sequence_step
        ) {
          const leadsResult = await LeadsCampaign.findByIdAndUpdate(
            lead._id,
            {
              status: LeadStatus.Completed,
            },
            { new: true }
          );
        } else {
          isLeadSequenceCompleted = false;
          isCampaignSequenceCompleted = false;
        }
      }
      if (allLeads.length > 0 && isCampaignSequenceCompleted) {
        const campaignResult = await campaignService.updateCampaignforStatus(
          campaign._id,
          {
            status: CampaignStatus.Completed,
          }
        );
        const campaignCompleted = await CampaignEmail.findOne({
          campaign_id: campaign?._id,
        });

        const campaignEventObj = await campaignService.getCampaignEvent(campaignCompleted?.campaign_id, EventOptions?.Completed);
        if (campaignEventObj?.event && campaignEventObj?.campaign) {
          await handleIncomingWebhook(campaignEventObj.campaign, campaignEventObj.event, campaignCompleted);
        }
      } else {
        // rollbar.log("Campaign not completed");
      }
    }
  } catch (error) {
    // logger.log(error);
  }
  await pingSite24x7("leadsCampaignStatusUpdate", Constants.CRON_END);
}
