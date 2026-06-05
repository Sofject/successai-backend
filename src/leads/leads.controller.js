import rollbar from '../common/utils/rollbar.js';
import SearchType from './enum/search-type.enum.js';
import * as leadService from './leads.service.js';
import * as campaignsService from "../campaigns/campaign.service.js";
import { dispatchApolloKey } from "./apolloKeyManager.js";
import { dispatchFilterApolloKey } from "./filterApolloKeyManager.js";
import { v4 as uuidv4 } from "uuid";
import CategoryType from "./enum/category-type.enum.js";
import {
  parseSuperSearchWithFallback,
  mapSuperSearchToFilters
} from "./services/superSearchParser.service.js";
import HttpErrors from "http-errors";
import * as billingService from "../billing/billing.service.js";
import * as workspaceService from "../workSpaces/workSpace.service.js";
import Sentry, { setTag, logger } from "../common/utils/sentry.js";

export async function find(req, res) {
  const { body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.find",
      name: "Find Leads",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "find");
      span.setAttribute("userId", user?._id || user?.id);
      span.setAttribute("workspaceId", workspace?._id || workspace);

      const sampleReqId = uuidv4();
      const result = await leadService.find(
        {
          order_by: "popularity",
          ...body,
        },
        user,
        workspace,
        sampleReqId,
      );


      await leadService.createRecentSearch(
        body.query,
        user,
        CategoryType.People,
        user.currentWorkspace,
      );

      if (workspace && workspace._id) {
        await workspaceService.incrementFindApiCount(req.workspace._id);
      }

      logger.info("Leads finds successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function getCount(req, res) {
  const { body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.getCount",
      name: "Get Leads Count",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-count");
      span.setAttribute("userId", user?._id || user?.id);
      const result = await leadService.getCount(body);
      logger.info("Leads intent count fetched successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function storedKeys(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.storedKeys",
      name: "Stored Apollo Keys",
      attributes: { params: req.params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "stored-keys");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const key = process.env.PEEK_KEYS_ACCESS_KEY;
      if (key !== req?.params?.key) {
        return res
          .status(500)
          .send({ error: "Unauthorized Invalid access credentials" });
      }
      const result = await dispatchApolloKey(req.params);
      res.send(result);
    },
  );
}

export async function storedFilterKeys(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.storedFilterKeys",
      name: "Stored Filter Apollo Keys",
      attributes: { params: req.params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "stored-filter-keys");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const key = process.env.PEEK_KEYS_ACCESS_KEY;
      if (key !== req?.params?.key) {
        return res
          .status(500)
          .send({ error: "Unauthorized Invalid access credentials" });
      }
      const result = await dispatchFilterApolloKey(req.params);
      res.send(result);
    },
  );
}

export async function searchCompany(req, res) {
  const { body, user, workspace } = req;

  return Sentry.startSpan(
    {
      op: "leads.controller.searchCompany",
      name: "Search Company",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "search-company");
      span.setAttribute("userId", user?._id || user?.id);
      const searchParams = { ...body, order_by: "popularity" };

      const result = await leadService.searchCompany(searchParams);

      await leadService.createRecentSearch(
        body?.query,
        user,
        CategoryType.Company,
        user.currentWorkspace,
      );

      logger.info("Company search completed successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });

      res.send(result);
    },
  );
}


export async function getCompanyById(req, res) {
  const { params, user, workspace } = req
  const { companyId } = params;
  return Sentry.startSpan(
    {
      op: "leads.controller.getCompanyById",
      name: "Get Company By Id",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-company-by-id");
      span.setAttribute("userId", user?._id || user?.id);

      const result = await leadService.getCompanyById(companyId);

      if (!result) {
        logger.info("Company not found", {
          companyId,
          workspaceId: workspace?._id,
          userId: user?._id,
        });
        return res.status(404).send({ message: "Company not found" });
      }
      logger.info("Get company details by id successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
        companyId,
      });
      res.send(result);
    },
  );
}
export const suggestions = async (req, res) => {

  const { body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.suggestions",
      name: "Get Suggestions",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "suggestions");
      span.setAttribute("userId", user?._id || user?.id);

      const result = await leadService.getSuggestions(
        body,

      );
      logger.info("Suggestions given successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(result);
    },
  )
};

export async function superSearch(req, res) {
  const { body, user, workspace } = req
  const { query, alignment } = body;
  return Sentry.startSpan(
    {
      op: "leads.controller.superSearch",
      name: "Super Search",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "super-search");
      span.setAttribute("userId", user?._id || user?.id);
      const parseResult = await parseSuperSearchWithFallback(query, alignment);

      if (!parseResult.success) {
        const statusCode = parseResult.statusCode || 500;

        // Return specific error based on error type
        return res.status(statusCode).send({
          success: false,
          error: parseResult.error,
          errorType: parseResult.errorType,
          userFriendlyMessage:
            parseResult.userFriendlyMessage ||
            "Unable to process your search query. Please try again.",
          filters: null,
        });
      }

      const mappedFilters = mapSuperSearchToFilters(parseResult.filters, alignment);

      const hasValidFilters =
        mappedFilters.query && Object.keys(mappedFilters.query).length > 0;

      if (!hasValidFilters) {
        logger.warn("No valid filters extracted from super search", {
          userId: user?._id,
          workspaceId: workspace?._id,
          query,
          parsedFilters: parseResult.filters
        });

        return res.status(400).send({
          success: false,
          error: "No valid filters could be extracted from your search",
          userFriendlyMessage:
            'Could not understand your search. Please be more specific with job titles and locations (e.g., "store managers in Toronto, Canada" or "retail managers in Ontario")',
          parsed_filters: parseResult.filters,
          mapped_filters: {},
        });
      }

      try {
        if (req.workspace && req.workspace._id) {
          await workspaceService.incrementSuperSearchCount(req.workspace._id);
        }
      } catch (trackingError) {
        logger.error(
          `Getting issue in increment in super search credits: ${trackingError.message}`,
          {
            userId: user?._id,
            workspaceId: workspace?._id,
          },
        );
      }
      logger.info("Super Search initiated", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });

      res.send({
        success: true,
        original_query: query,
        parsed_filters: parseResult.filters,
        mapped_filters: mappedFilters.query,
      });
    },
  );
}

export async function leadsLookup(req, res) {
  const { body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.leadsLookup",
      name: "Leads Lookup",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "leads-lookup");
      span.setAttribute("userId", user?._id || user?.id);

      const result = await leadService.leadsLookup(
        body.leads,
        body.name,
        user._id,
        body.useBounce,
        body.workspaceId,
        body.dataSelected,
        body.batchId,
        body.start,
        body.end,
        body.totalSelected,
        body.page_size,
        body.query,
        body.all_results,
        body?.rangeValue,
        body?.phoneNumber,
        body?.list,
        body?.skipQuickValidation,
        body?.alignment,
      );
      logger.info("lead lookup", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(result);
    },
  );
}

export async function createSavedSearch(req, res) {
  const { body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.createSavedSearch",
      name: "Create Saved Search",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "create-saved-search");
      span.setAttribute("userId", user?._id || user?.id);

      const search = await leadService.createSavedSearch(
        body,
        user._id,
        user.currentWorkspace,
      );

      logger.info("Search saved", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });

      res.send({ message: "Search saved", search });
    },
  );
}

export async function getSavedSearches(req, res) {
  return Sentry.startSpan(
    { op: "leads.controller.getSavedSearches", name: "Get Saved Searches" },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-saved-searches");
      span.setAttribute("userId", req.user?._id);
      
      const { alignment, offset = 0, limit = 20 } = req.query;

      const baseFilter = alignment
        ? { category: alignment.toLowerCase() === "people" ? "people" : "company" }
        : {};

      const skip = Math.max(parseInt(offset, 10) || 0, 0);
      const pageSize = Math.max(parseInt(limit, 10) || 20, 1);

      const [saved, total] = await Promise.all([
        leadService.getSearches(
          { type: SearchType.Saved, ...baseFilter, user: req.user?._id, workspaceId: req.workspace?._id },
          { skip, limit: pageSize }
        ),
        leadService.countSearches({ type: SearchType.Saved, ...baseFilter, user: req.user?._id, workspaceId: req.workspace?._id })
      ]);

      res.send({
        data: saved,
        total,
        offset: skip,
        limit: pageSize,
      });
    }
  );
}

export async function getRecentSearches(req, res) {
  return Sentry.startSpan(
    { op: "leads.controller.getRecentSearches", name: "Get Recent Searches" },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-recent-searches");
      span.setAttribute("userId", req.user?._id);
      
      const { alignment } = req.query;

      const baseFilter = alignment
        ? { category: alignment.toLowerCase() === "people" ? "people" : "company" }
        : {};

      const recent = await leadService.getSearches(
        { type: SearchType.Recent, ...baseFilter, user: req.user?._id, workspaceId: req.workspace?._id },
        { limit: 3 }
      );

      res.send({ data: recent });
    }
  );
}

export async function clearSearches(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.clearSearches",
      name: "Clear Searches",
      attributes: { query: req.query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "clear-searches");
      span.setAttribute("userId", req.user?._id || req.user?.id);
      await leadService.clearWorkspaceSearches({
        user: req.user?._id || req.user?.id,
        type: req.query?.type.toLowerCase(),
        alignment: req.query.alignment,
      });

      logger.info("Searches cleared successfully", {
        user: req.user?._id,
        workspaceId: req.workspace?._id,
        type: req.query.type,
      });

      res.send({
        message: `${req.query.type} searches cleared successfully`,
      });
    },
  );
}

export async function editLead(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.editLead",
      name: "Edit Lead",
      attributes: { params: req.params, body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "edit-lead");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const leads = await leadService.editLead(
        req.params.id,
        req.body,
        req.user,
      );

      logger.info("Lead edit successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send({ message: "Lead edit successfully", leads });
    },
  );
}

export async function updateSearch(req, res) {
  const { params, body, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.updateSearch",
      name: "Update Search",
      attributes: { params, body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "update-search");
      span.setAttribute("userId", user?._id || user?.id);

      const search = await leadService.updateSearch(params.id, body);
      logger.info("Search updated", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send({ message: "Search updated", search });
    },
  );
}

export async function deleteSearch(req, res) {
  const { params, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.deleteSearch",
      name: "Delete Search",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "delete-search");
      span.setAttribute("userId", user?._id || user?.id);

      const search = await leadService.deleteSearch(params.id);
      logger.info("Search deleted", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send({ message: "Search deleted", search });
    },
  );
}

export async function addToCampaign(req, res) {
  const { user, body, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.addToCampaign",
      name: "Add To Campaign",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "add-to-campaign");
      span.setAttribute("userId", user?._id || user?.id);

      const leads = await leadService.addToCampaign(body, user._id);

      logger.info("Lead added to campaign", {
        userId: user?._id,
        workspaceId: workspace?._id,
        campaignId: body.campaignId,
      });

      res.send({ message: leads });
    },
  );
}

export async function moveToCampaign(req, res) {
  const { body, params, user, workspace } = req
  const id = params.id
  return Sentry.startSpan(
    {
      op: "leads.controller.moveToCampaign",
      name: "Move To Campaign",
      attributes: { params, body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "move-to-campaign");
      span.setAttribute("userId", user?._id || user?.id);

      const lead = await leadService.moveToCampaign(id, body, user);
      logger.info("Lead moved successfully", {
        userId: user?._id,
        workspaceId: workspace?._id,
        oldCampaignId: body.fromCampaign,
        newCampaignId: params.id,
      });
      res.send({ message: "Leads moved successfully", lead });
    },
  );
}

export async function getLeads(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeads",
      name: "Get Leads Data",
      attributes: { params: req.params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-leads");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const leads = await leadService.getLeadsData(req.params.id);

      logger.info("Get Leads Data", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send(leads);
    },
  );
}

export async function findLeadById(req, res) {
  const { params, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.findLeadById",
      name: "Find Lead By Id",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "find-lead-by-id");
      span.setAttribute("userId", user?._id || user?.id);

      const lead = await leadService.findLeadById(params.id);
      if (!lead) {
        throw new HttpErrors.NotFound("Lead not found");
      }

      // Format response to match the expected structure
      const formattedResponse = {
        pagination: {
          page: 0,
          per_page: 1,
          total_entries: 1,
          search_after: null,
        },
        people: [
          {
            id: lead.id,
            serial_id: lead.serial_id,
            organization: lead.organization,
            first_name: lead.first_name,
            last_name: lead.last_name,
            name: lead.name,
            linkedin_url: lead.linkedin_url,
            title: lead.title,
            photo_url: lead.photo_url,
            headline: lead.headline,
            email: lead.email,
            state: lead.state,
            city: lead.city,
            country: lead.country,
            phone_numbers: lead.phone_numbers || [],
            departments: lead.departments,
            subdepartments: lead.subdepartments,
            languages: lead.languages,
            functions: lead.functions,
            seniority: lead.seniority,
            education: lead.education,
            createdAt: lead.createdAt,
            updatedAt: lead.updatedAt,
          },
        ],
      };
      logger.info("Find lead by id", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(formattedResponse);
    },
  );
}

export async function deleteLead(req, res) {
  const { body, user, workspace } = req
  const { campaignId } = body;
  return Sentry.startSpan(
    {
      op: "leads.controller.deleteLead",
      name: "Delete Lead",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "delete-lead");
      span.setAttribute("userId", user?._id || user?.id);

      const lead = await leadService.deleteLead(body);
      if (campaignId) {
        await campaignsService.createCampaignLog({
          campaignId,
          logMessage: `${lead.deletedCount} leads has been deleted.`,
        });
      }
      logger.info("Lead deleted", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send({ message: "Lead deleted", lead });
    },
  );
}

export async function getLeadUsage(req, res) {
  const { query, user, workspace } = req
  const { startDate, endDate } = query;
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadUsage",
      name: "Get Lead Usage",
      attributes: { query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-lead-usage");
      span.setAttribute("userId", user?._id || user?.id);


      const leadUsage = await leadService.getLeadUsage(
        workspace,
        startDate,
        endDate,
      );
      logger.info("Get lead usage", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(leadUsage);
    },
  );
}

export async function saveDownloadFile(req, res) {
  const { query, user, workspace } = req
  const { startDate, endDate } = query;
  return Sentry.startSpan(
    {
      op: "leads.controller.saveDownloadFile",
      name: "Save Download File",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "save-download-file");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const leadSave = await leadService.saveDownloadFile(req.user, req.body);
      logger.info("Save download file", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send(leadSave);
    },
  );
}

export async function isOpenDownloadFile(req, res) {

  const { user, params, workspace } = req
  const workspaceId = workspace?._id
  return Sentry.startSpan(
    {
      op: "leads.controller.isOpenDownloadFile",
      name: "Is Open Download File",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "is-open-download-file");
      span.setAttribute("userId", user?._id || user?.id);

      await leadService.saveDownloadFileStatue(params.id);
      logger.info("Initiated download file", {
        userId: user?._id,
        workspaceId,
      });
      res.status(200).json({ message: "Initiated" });
    },
  );

}

export async function getSaveDownloadFile(req, res) {

  const { query, user, workspace } = req
  const { limit = 50, offset = 0 } = query;
  return Sentry.startSpan(
    {
      op: "leads.controller.getSaveDownloadFile",
      name: "Get Save Download File",
      attributes: { query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-save-download-file");
      span.setAttribute("userId", user?._id || user?.id);
      const query = {
        workspaceId: workspace,
      };
      const options = {
        offset,
        limit,
        sort: { createdAt: -1 },
      };
      const downloadFiles = await leadService.getSaveDownloadFile(
        query,
        options,
      );
      logger.info("Get save download file", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(downloadFiles);
    },
  );
}

export async function getAllUniqueSavedFiles(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getAllUniqueSavedFiles",
      name: "Get All Unique Saved Files",
      attributes: { query: req.query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-all-unique-saved-files");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const query = { workspaceId: req?.query?.workspaceId };
      const result = await leadService.getAllUniqueSavedFiles(query);
      logger.info("Get all unique saved files", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send(result);
    },
  );
}
export async function deleteByQueryHash(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.deleteByQueryHash",
      name: "Delete By Query Hash",
      attributes: { params: req.params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "delete-by-query-hash");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { queryHash } = req.params;
      if (!queryHash) {
        throw new HttpErrors.BadRequest("queryHash param is required");
      }
      const result = await leadService.deleteByQueryHash(queryHash);
      logger.info("Deleted successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.json({ message: "Deleted successfully", result });
    },
  );
}

export async function getLeadsDownload(req, res) {
  const { params, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadsDownload",
      name: "Get Leads Download",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-leads-download");
      span.setAttribute("userId", user?._id || user?.id);

      const downloadFile = await leadService.getLeadsDownload(params?.id);
      logger.info("Get leads download", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(downloadFile);
    },
  );
}

export async function deleteEmailLead(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.deleteEmailLead",
      name: "Delete Email Lead",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "delete-email-lead");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const deletelead = await leadService.deleteEmailLead(
        req?.body,
        req?.user,
        req?.body?.workspace,
      );
      logger.info("Lead deleted successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send({ message: "Lead deleted Successfully" });
    },
  );
}

export async function deleteBulkEmailLead(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.deleteBulkEmailLead",
      name: "Delete Bulk Email Lead",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "delete-bulk-email-lead");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const deletelead = await leadService.deleteBulkEmailLead(
        req?.body,
        req?.user,
        req?.body?.workspace,
      );
      logger.info("Delete Bulk Email Lead", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send({ message: "Lead deleted Successfully" });
    },
  );
}

function getHeaderValue(headers, key) {
  const keyIndex = headers.indexOf(key);
  return keyIndex !== -1 ? headers[keyIndex + 1] : null;
}

export async function bulk_people_lookup_webhook(req, res) {
  try {
    // console.log(`Complete`, req.complete);
    const rrRequestId = getHeaderValue(req.rawHeaders, "Rr-Request-Id");

    const leads = await leadService.processBulkLookupLeads(
      req.body,
      rrRequestId,
    );
    logger.info("processBulkLookupLeads webhook called", {
      workspaceId: req?.body?.workspaceId,
    });
    res.status(200).send("Successful");
  } catch (error) {
    // console.error("Error in webhook:", error);
    rollbar.error("Error in webhook:", error);
    res.status(500).send("Internal Server Error");
  }
}

export async function leadsConfirmation(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.leadsConfirmation",
      name: "Leads Confirmation",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "leads-confirmation");

      try {
        const leads = await leadService.leadsConfirmation(req.body);
        logger.info("Leads Confirmation", {
          workspaceId: req?.body?.workspaceId,
        });
        res.status(200).send(leads);
      } catch (error) {
        rollbar.error("Error in webhook:", error);
        logger.error("LeadsConfirmation Error", { message: error.message });
        res.status(500).send("Internal Server Error");
      }
    },
  );
}

export async function addToList(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.addToList",
      name: "Add To List",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "add-to-list");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const {
        listId,
        leads,
        dataSelected,
        workspaceId,
        checkDuplicates,
        batchId,
      } = req.body;

      // Validate required fields
      if (!listId) {
        throw new HttpErrors.BadRequest("Lead ID are required");
      }

      if (!leads || !Array.isArray(leads)) {
        throw new HttpErrors.BadRequest("Leads must be provided as an array");
      }

      if (!workspaceId) {
        throw new HttpErrors.BadRequest("Workspace ID is required");
      }

      const result = await leadService.addToList(
        {
          listId,
          leads,
          dataSelected,
          workspaceId,
          checkDuplicates,
          // useBounce,
          batchId,
        },
        req.user,
      );

      logger.info(`${result.leadsAdded} leads added to list`, {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.status(200).json({
        message: `${result.leadsAdded} leads added to list`,
        result,
      });
    },
  );
}
export const handleBouncerWebhook = async (req, res) => {
  return Sentry.startSpan(
    {
      op: "leads.controller.handleBouncerWebhook",
      name: "Handle Bouncer Webhook",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "handle-bouncer-webhook");

      try {
        const { batchId, quantity } = req.body;
        await leadService.handleBouncerWebhook(batchId, quantity);
        logger.info("handleBouncerWebhook processed successfully");
        res.status(200).json({ message: "Webhook processed successfully" });
      } catch (error) {
        logger.error("HandleBouncerWebhook Error", { message: error.message });
        res.status(500).json({ error: "Internal Server Error" });
      }
    },
  );
};

/* 
  This function uses our own validation backend instead of usebouncer.
  Replace it once we have fully migrated from usebouncer.
*/
export const handleValidationWebhook = async (req, res) => {
  return Sentry.startSpan(
    {
      op: "leads.controller.handleValidationWebhook",
      name: "Handle Validation Webhook",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "handle-validation-webhook");

      try {
        const { batchId, quantity } = req.body;
        await leadService.handleValidationWebhook(batchId, quantity);

        logger.info("handleValidationWebhook processed successfully");

        res.status(200).json({ message: "Webhook processed successfully" });
      } catch (error) {
        logger.error("HandleValidationWebhook Error", {
          message: error.message,
        });
        res.status(500).json({ error: "Internal Server Error" });
      }
    },
  );
};

export async function getLeadCampaignsUsers(req, res) {
  const { body, user, workspace } = req
  const { leadIds } = body;
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadCampaignsUsers",
      name: "Get Lead Campaigns Users",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-lead-campaigns-users");
      span.setAttribute("userId", user?._id || user?.id);

      const result = await leadService.getLeadCampaignsUsers(leadIds);
      logger.info("Get lead campaigns users", {
        userId: user?._id,
        workspaceId: workspace?._id,
      });
      res.send(result);
    },
  );
}

export async function getUserCampaigns(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getUserCampaigns",
      name: "Get User Campaigns",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-user-campaigns");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const result = await leadService.getUserCampaigns(req.body);
      logger.info("Get user campaigns", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function changeLabel(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.changeLabel",
      name: "Change Label",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "change-label");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { leadCampaignId, newLabel, oldLabel, isDealPipelineUser } =
        req.body;
      const result = await leadService.changeLabel(
        leadCampaignId,
        newLabel,
        oldLabel,
        isDealPipelineUser,
      );
      logger.info("Label changed successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send(result);
    },
  );
}

export async function removeDeal(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.removeDeal",
      name: "Remove Deal",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "remove-deal");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { leadCampaignId, labelId } = req.body;
      const result = await leadService.removeDeal(leadCampaignId, labelId);

      logger.info("Remove deal", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function getLeadCampaignsByLabels(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadCampaignsByLabels",
      name: "Get Lead Campaigns By Labels",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-lead-campaigns-by-labels");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const result = await leadService.getLeadCampaignsByLabels(req.body);

      logger.info("Get lead campaigns by labels", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function addDealValue(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.addDealValue",
      name: "Add Deal Value",
      attributes: { params: req.params, body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "add-deal-value");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { campaignEmailId: lead_id } = req.params;
      const { dealValue, labelId } = req.body;
      await leadService.addDealValue(lead_id, dealValue, labelId);

      logger.info("Deal value added successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send({ message: "Deal value added" });
    },
  );
}

export async function getLeadCampaignsByPipeline(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadCampaignsByPipeline",
      name: "Get Lead Campaigns By Pipeline",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-lead-campaigns-by-pipeline");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const result = await leadService.getLeadCampaignsByPipeline(req.body);

      logger.info("Get lead campaigns by pipeline", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send(result);
    },
  );
}

export async function getLeadsCampaignByWorkspaceAndStage(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getLeadsCampaignByWorkspaceAndStage",
      name: "Get Leads Campaign By Workspace And Stage",
      attributes: { body: req.body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-leads-campaign-by-workspace-and-stage");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const result = await leadService.getLeadsCampaignByWorkspaceAndStage(
        req.body,
      );

      logger.info("Get leads campaign by workspace and stage", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });

      res.send(result);
    },
  );
}

// Company List Controllers
export async function companyLookup(req, res) {
  const { body, user, workspace } = req
  const result = await leadService.companyLookup(
    body.companies,
    body.name,
    user._id,
    body.workspaceId,
    body.dataSelected,
    body.batchId,
    body.start,
    body.end,
    body.totalSelected,
    body.page_size,
    body.query,
    body.all_results,
    body?.rangeValue,
    body?.list,
  );
  logger.info("Company lookup completed successfully", {
    userId: user?._id,
    workspaceId: workspace?._id,
  });
  res.send(result);
}

export async function getSaveCompanyDownloadFile(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getSaveCompanyDownloadFile",
      name: "Get Save Company Download File",
      attributes: { query: req.query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-save-company-download-file");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { limit = 50, offset = 0 } = req?.query;

      const query = {
        workspaceId: req?.workspace,
      };

      const options = {
        offset,
        limit,
        sort: { createdAt: -1 },
      };

      const downloadFiles = await leadService.getSaveCompanyDownloadFile(
        query,
        options,
      );
      logger.info("Retrieved saved company download files", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
      });
      res.send(downloadFiles);
    },
  );
}

export async function getCompaniesDownload(req, res) {
  const { params, user, workspace } = req
  return Sentry.startSpan(
    {
      op: "leads.controller.getCompaniesDownload",
      name: "Get Companies Download",
      attributes: { params },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-companies-download");
      span.setAttribute("userId", user?._id || user?.id);

      const id = params?.id;
      const downloadFile = await leadService.getCompaniesDownload(id);
      logger.info("Retrieved companies download file", {
        userId: user?._id,
        workspaceId: workspace?._id,
        downloadId: id,
      });
      res.send(downloadFile);
    },
  );
}
export async function getCompanyIntent(req, res) {
  return Sentry.startSpan(
    {
      op: "leads.controller.getCompanyIntent",
      name: "Get Company Intent",
      attributes: { query: req.query },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "get-company-intent");
      span.setAttribute("userId", req.user?._id || req.user?.id);

      const { domain, name, topics, category } = req.query;

      if (!domain) {
        throw new HttpErrors.BadRequest("Domain is required");
        return res.status(400).json({
          error: {
            message: "Bad Request",
            description: "Domain is required",
          },
        });
      }

      const result = await leadService.getCompanyIntent({
        domain,
        name,
        topics,
        category,
      });

      logger.info("Retrieved company intent data", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
        domain,
      });
      return res.status(200).send(result);
    },
  );
}

export async function verifyLeads(req, res) {


  const { user, workspace, body } = req;
  let { leadIds, batchName } = body;
  return Sentry.startSpan(
    {
      op: "leads.controller.verifyLeads",
      name: "Verify Leads",
      attributes: { body },
    },
    async (span) => {
      setTag("module", "leads");
      setTag("action", "verify-leads");
      span.setAttribute("userId", user?._id || user?.id);


      if (!leadIds || !leadIds.length) {
        throw new HttpErrors.BadRequest("Lead IDs are required");
      }

      if (!batchName) {
        batchName = `Lead Verification - ${new Date().toISOString()}`;
      }

      const { bounceCredit } = await billingService.findUserPlanUsage(
        workspace._id,
      );

      if (bounceCredit < leadIds.length) {
        return res.status(200).json({
          success: false,
          message: "You don't have sufficient verification credits",
        });
      }

      const leads = await leadService.getLeadsByIds(leadIds);
      const emails = leads.map((lead) => lead.email).filter(Boolean);

      if (!emails.length) {
        throw new HttpErrors.BadRequest(
          "No valid emails found in the selected leads",
        );
      }

      const response =
        await leadService.checkEmailStatusFromValidationBulk(emails);

      if (response) {
        const emailValidationService = await import(
          "../emailValidation/emailValidation.service.js"
        );
        await emailValidationService.createEmailBatch(
          batchName,
          response.batchId,
          user._id,
          workspace._id,
          emails.length,
        );
      }

      logger.info("Lead verification initiated successfully", {
        userId: req.user?._id,
        workspaceId: req?.workspace?._id,
        emailCount: emails.length,
        batchId: response.batchId,
      });
      res.status(200).send({
        success: true,
        batchId: response.batchId,
        message: `Verification started for ${emails.length} leads`,
        data: response,
      });
    },
  );

}
