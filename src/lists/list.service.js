import List from './models/list.model.js';
import HttpErrors from 'http-errors';
import Sentry, { setTag } from '../common/utils/sentry.js';
import logger from '../common/utils/logger.js';
import LeadsList from '../leads/models/leads-list.model.js';
import BatchCsvData from '../leads/csvData.model.js';
import ComapnyBatchCsvData from '../leads/companyCsvData.model.js';
import ListLog from './models/list-logs.model.js';
import WorkSpace from '../workSpaces/models/workSpace.model.js';
import WorkspacePlan from '../billing/models/workspace-plan.model.js';
import GoogleSheetBinding from './models/list-google-sheet-binding.model.js';
import { stopWatchForList } from '../integration/google-sheet/google-sheet-sync.service.js';
import { filterLeadDataCampaignPhone } from '../leads/helper/filterData.js';
import { duplicateCheck } from '../leads/leads.service.js';
import Campaign from '../campaigns/models/campaign.model.js';
import User from '../user/models/user.model.js';
import LeadsCampaign from '../leads/models/leads-campaign.model.js';
import * as warmupService from "../warmup/warmup.service.js";
import _ from "lodash";
import mongoose, { Types } from "mongoose";
import { addToCampaignVerificationLookupQueue, listenrichment } from '../workers/leadQueues.js';
import { getFieldMappingLeads } from './helper/utils.js';

const LIST_ROWS_SORT = { createdAt: -1, _id: -1 };

const sanitizeMongoQueryString = (value) => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

export async function bindGoogleSheetToList({ listId, workspaceId, spreadsheetId, sheetName, range, autoSyncEnabled }) {
  return Sentry.startSpan(
    {
      op: 'lists.service.bindGoogleSheetToList',
      name: 'Bind Google Sheet to List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'bind-google-sheet');
      span.setAttribute('listId', listId);
      span.setAttribute('workspaceId', workspaceId);

      const list = await List.findById(listId).lean().select('isCompanyList').lean();
      if (!list) {
        throw new HttpErrors.NotFound("List not found");
      }

      const isCompanyList = list.isCompanyList === true;
      const existing = await GoogleSheetBinding.findOne({ list: listId });

      if (autoSyncEnabled === true) {
        const limitCheck = await checkAutoSyncLimit(workspaceId);
        if (!existing?.autoSyncEnabled && !limitCheck.canEnable) {
          throw new HttpErrors.BadRequest(`Auto Sync limit reached. Your plan allows ${limitCheck.limit} auto-sync sheet(s). Currently using ${limitCheck.currentCount}.`);
        }
      }

      const payload = {
        list: listId,
        workspaceId,
        spreadsheetId,
        sheetName,
        range,
        isCompanyList,
        autoSyncEnabled: autoSyncEnabled === true ? true : false
      };

      if (existing) {
        existing.spreadsheetId = spreadsheetId;
        existing.sheetName = sheetName;
        existing.range = range;
        existing.isCompanyList = isCompanyList;
        if (typeof autoSyncEnabled === 'boolean') existing.autoSyncEnabled = autoSyncEnabled;
        await existing.save();

        logger.info('Google Sheet binding updated successfully', { listId, workspaceId });
        return existing;
      }

      const binding = await GoogleSheetBinding.create(payload);

      logger.info('Google Sheet binding created successfully', { listId, workspaceId });
      return binding;
    }
  );
}

export async function updateGoogleSheetBindingChannel(bindingId, { driveChannelId, driveResourceId, driveExpiration }) {
  return Sentry.startSpan(
    {
      op: 'lists.service.updateGoogleSheetBindingChannel',
      name: 'Update Google Sheet Binding Channel',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'update-google-sheet-channel');
      span.setAttribute('bindingId', bindingId);

      const binding = await GoogleSheetBinding.findByIdAndUpdate(
        bindingId,
        {
          driveChannelId,
          driveResourceId,
          driveExpiration
        },
        { new: true }
      );

      if (!binding) throw new HttpErrors.NotFound("Google Sheet binding not found");

      logger.info('Google Sheet binding channel updated successfully', { bindingId });
      return binding;
    }
  );
}

export async function findGoogleSheetBindingByChannel({ driveChannelId, driveResourceId }) {
  const binding = await GoogleSheetBinding.findOne({ driveChannelId, driveResourceId });
  return binding;
}

export async function markGoogleSheetBindingSynced(bindingId) {
  await GoogleSheetBinding.findByIdAndUpdate(bindingId, { lastSyncedAt: new Date() });
}

export async function getGoogleSheetBindingByList({ listId, workspaceId }) {
  const query = { list: listId };
  if (workspaceId) {
    query.workspaceId = { $in: workspaceIdCandidates(workspaceId) };
  }
  return GoogleSheetBinding.findOne(query);
}

export async function setGoogleSheetAutoSyncByList({ listId, workspaceId, enabled }) {
  return Sentry.startSpan(
    {
      op: 'lists.service.setGoogleSheetAutoSyncByList',
      name: 'Set Google Sheet Auto Sync',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'set-google-sheet-auto-sync');
      span.setAttribute('listId', listId);
      span.setAttribute('workspaceId', workspaceId);
      span.setAttribute('enabled', enabled);

      const query = { list: listId };
      if (workspaceId) {
        query.workspaceId = { $in: workspaceIdCandidates(workspaceId) };
      }

      const binding = await GoogleSheetBinding.findOneAndUpdate(
        query,
        { $set: { autoSyncEnabled: enabled } },
        { new: true }
      );

      if (!binding) throw new HttpErrors.NotFound('Google Sheet binding not found');

      logger.info('Google Sheet auto sync updated successfully', { listId, enabled });
      return binding;
    }
  );
}

function workspaceIdCandidates(workspaceId) {
  if (!workspaceId) return [];
  // If it's already an ObjectId instance
  if (workspaceId instanceof mongoose.Types.ObjectId) {
    return [workspaceId, workspaceId.toString()];
  }
  // If it's a string representing an ObjectId
  if (mongoose.Types.ObjectId.isValid(workspaceId)) {
    return [workspaceId, new mongoose.Types.ObjectId(workspaceId)];
  }
  // Any other string value
  return [workspaceId];
}

export async function getAutoSyncLimit(workspaceId) {
  if (!workspaceId) return 1;

  const workspacePlan = await WorkspacePlan.findOne({
    workspaceId: { $in: workspaceIdCandidates(workspaceId) },
    $or: [
      { 'subscription.sendingWarmup.active': true },
      { 'subscription.leads.active': true }
    ]
  }).sort({ updatedAt: -1 });

  if (!workspacePlan) return 1;

  return 1;
}

export async function checkAutoSyncLimit(workspaceId) {
  const limit = await getAutoSyncLimit(workspaceId);
  
  const enabledCount = await GoogleSheetBinding.countDocuments({
    workspaceId: { $in: workspaceIdCandidates(workspaceId) },
    autoSyncEnabled: true
  });

  return {
    limit,
    currentCount: enabledCount,
    canEnable: enabledCount < limit,
    remaining: Math.max(0, limit - enabledCount)
  };
}

export async function createList(name, user, workspaceId, listType) {
  return Sentry.startSpan(
    {
      op: 'lists.service.createList',
      name: 'Create List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'create');
      span.setAttribute('workspaceId', workspaceId);
      span.setAttribute('listType', listType);

      const isCompanyList = listType === 'company';
      const list = await List.findOne({
        name:name?.trim(),
        workspaceId,
        isCompanyList,
        createdBy: user._id
      }).collation({ locale: 'en', strength: 2 });

      if (list) {
          logger.warn('List creation failed due to duplicate name', { name, workspaceId, userId: user._id });  
          throw new HttpErrors.Conflict("A list with this name already exists in your workspace");
      }
    
      return await List.create({
        name:name?.trim(),
        createdBy: user._id,
        workspaceId,
        isCompanyList,
      });
    }
  );
}

export async function getListById(id) {
  return List.findById(id);
}

export function getList(filter) {
  return List.findOne(filter);
}

export async function getListsPaginated({ search, offset, limit, workspaceId, masterList, alignment }) {
  return Sentry.startSpan(
    {
      op: 'lists.service.getListsPaginated',
      name: 'Get Lists Paginated',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'get-paginated');
      span.setAttribute('workspaceId', workspaceId);
      span.setAttribute('alignment', alignment);
          const offsetNum = Number(offset) || 0;
          const limitNum = Number(limit) || 10;

          const matchStage = {
            workspaceId: new mongoose.Types.ObjectId(workspaceId),
            masterLists: { $ne: true },
            ...(search && {
              name: new RegExp(search?.replace(/[^a-zA-Z0-9]/g, "\\$&"), "i")
            })
          };

          if (masterList === 'true') {
            matchStage.masterLists = true;
          }

          if (alignment === 'Companies') {
            matchStage.isCompanyList = true;
          } else if (alignment === 'People') {
            matchStage.isCompanyList = { $ne: true };
          }

          // If masterList === true, return only the first matching list
          if (masterList === 'true') {
            const firstList = await List.aggregate([
              { $match: matchStage },
              { $sort: { createdAt: 1 } },
              {
                $lookup: {
                  from: "googlesheetbindings",
                  localField: "_id",
                  foreignField: "list",
                  as: "binding"
                }
              },
              {
                $addFields: {
                  autoSyncEnabled: {
                    $ifNull: [{ $arrayElemAt: ["$binding.autoSyncEnabled", 0] }, false]
                  }
                }
              },
              { $unset: "binding" },
              { $limit: 1 }
            ]);

            return {
              docs: firstList,
              totalDocs: firstList.length,
              limit: 1,
              totalPages: 1,
              offset:offsetNum,
              page: 1,
              pagingCounter: 1,
              hasPrevPage: false,
              hasNextPage: false,
              prevPage: null,
              nextPage: null,
            };
          }

          // Aggregation pipeline for paginated results
          const aggregationPipeline = [
            { $match: matchStage },
            { $sort: { createdAt: -1 } }, // newest first
            { $skip: offsetNum },
            { $limit: limitNum },
            {
              $lookup: {
                from: "googlesheetbindings",
                localField: "_id",
                foreignField: "list",
                as: "binding"
              }
            },
            {
              $addFields: {
                autoSyncEnabled: {
                  $ifNull: [{ $arrayElemAt: ["$binding.autoSyncEnabled", 0] }, false]
                },
                clayWebHookURL: { $ifNull: ["$clayWebHookURL", null] },
                companyCount: { $ifNull: ["$companyCount", 0] },
                leadCount: { $ifNull: ["$leadCount", 0] },
                isCompanyList: { $ifNull: ["$isCompanyList", false] }
              }
            },
            { $unset: "binding" }
          ];

          const docs = await List.aggregate(aggregationPipeline);

          // Total count for pagination
          const totalDocs = await List.countDocuments(matchStage);
          const totalPages = Math.ceil(totalDocs / limitNum);

          return {
            docs,
            totalDocs,
            limit: limitNum,
            offset:offsetNum,
            totalPages,
            page: Math.floor(offsetNum / limitNum) + 1,
            pagingCounter: offsetNum + 1,
            hasPrevPage: offsetNum > 0,
            hasNextPage: offsetNum + limitNum < totalDocs,
            prevPage: offsetNum > 0 ? Math.floor((offsetNum - limitNum) / limitNum) + 1 : null,
            nextPage: offsetNum + limitNum < totalDocs ? Math.floor((offsetNum + limitNum) / limitNum) + 1 : null,
          };
      }          
  );
}

export async function updateList(id, userId, workspaceId, data) {
  return Sentry.startSpan(
    {
      op: 'lists.service.updateList',
      name: 'Update List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'update');
      span.setAttribute('workspaceId', workspaceId);
      span.setAttribute('userId', userId);
      span.setAttribute('listId', id);
      
        const existingList = await List.findById(id);
        
        if (!existingList) {
          throw new HttpErrors.NotFound("List not found");
        }

        const isCompanyList = data?.activeTab === 'company';

        const duplicate = await List.findOne({
            name:data?.name?.trim(),
            workspaceId,
            isCompanyList,
            createdBy: userId,
            _id: { $ne: id }
          }).collation({ locale: 'en', strength: 2 });

        if (duplicate) {
          throw new HttpErrors.BadRequest(
            "Another list already exists with the same name"
          );
        }

        const updatedList = await List.findByIdAndUpdate(id, {name: data?.name?.trim()}, {
          new: true,
        });

        return updatedList;
    }
  )
}

export async function deleteList(id, user, workspaceId) {
  return Sentry.startSpan(
    {
      op: 'lists.service.delete',
      name: 'Delete List',
      attributes: { listId: id, workspaceId, userId: user._id }
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'delete');
      span.setAttribute('listId', id);
      span.setAttribute('workspaceId', workspaceId);

      const list = await List.findOne({ _id: id, workspaceId });

      if (!list) {
        logger.warn('List not found for deletion', { listId: id, workspaceId });
        throw new HttpErrors.NotFound('List not found.');
      }

      if (list.masterLists) {
        logger.warn('Attempted to delete master list', { listId: id, workspaceId });
        throw new HttpErrors.Forbidden('Cannot delete a master list.');
      }

      try {
        await stopWatchForList(id, { deleteBinding: true });
      } catch (error) {
        logger.warn('Failed to stop Google Sheet watch during list deletion', {
          listId: id,
          workspaceId,
          error: error?.message,
        });
      }

      await List.deleteOne({ _id: id });

      const DataModel = list.isCompanyList
        ? ComapnyBatchCsvData
        : BatchCsvData;

      await DataModel.updateMany(
        { list: id },
        { $set: { deleted: true } }
      );

      logger.info('Deleted list and associated records', {
        listId: id,
        listName: list.name,
        workspaceId,
      });

      (async () => {
          const message = `'${list.name}' list is deleted.`;
          await createListLog({
            listId: id,
            workspaceId,
            listName: list.name,
            logMessage: message,
          });
      })();

      return list;
    }
  );
}

export async function postRows(selectedList, search, startRange, endRange, selectedRows, workspace, activeTab, queryHash) {
  return Sentry.startSpan(
    {
      op: 'lists.service.deleteRows',
      name: 'Delete Rows from List',
    },
    async (span) => {
      try {
      setTag('module', 'lists');
      setTag('action', 'delete-rows');
      span.setAttribute('listId', selectedList);
      span.setAttribute('rowCount', selectedRows?.length);
      span.setAttribute('activeTab', activeTab);

        const listName = await List.findById(selectedList);
        if (!listName) {
          logger.warn('List not found for row deletion', { listId: selectedList });
          throw new HttpErrors.NotFound("List not found");
        }

        const isCompanyList = activeTab === "company" || listName.isCompanyList === true;
        const Model = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;

        const rowIdsFromSelection = Array.isArray(selectedRows) ? selectedRows.filter(Boolean) : [];
        let rowIdsToDelete = rowIdsFromSelection;

        if (rowIdsToDelete.length === 0 && startRange !== undefined && endRange !== undefined) {
          const startIndex = Math.max(0, Number(startRange) - 1);
          const limitCount = Math.max(0, Number(endRange) - Number(startRange) + 1);

          const query = {
            ...(listName.masterLists ? { workspaceId: listName.workspaceId } : { list: selectedList }),
            deleted: { $ne: true }
          };

          if (search && String(search).trim()) {
            const regex = new RegExp(String(search).trim(), "i");
            query.$or = isCompanyList
              ? [
                { "data.name": regex },
                { "data.domain": regex },
                { "data.website": regex },
                { "data.location": regex },
                { "data.linkedin_url": regex },
                { "data.industry": regex },
                { "data.country": regex },
                { "data.state": regex },
                { "data.city": regex },
                { "data.crunchbase_url": regex },
                { "data.variables.variableValue": regex },
                { "data.founded_year": parseInt(search) },
                { "data.annual_revenue": parseInt(search) },
                { "data.employee_count": parseInt(search) }
              ]
              : [
                { "data.email": regex },
                { "data.name": regex },
                { "data.first_name": regex },
                { "data.last_name": regex },
                { "data.organization.name": regex },
                { "data.title": regex },
                { "data.country": regex },
                { "data.state": regex },
                { "data.city": regex },
                { "data.industry": regex },
                { "data.location": regex },
                { "data.linkedin_url": regex },
                { "data.website": regex },
                { "data.source": regex },
                { "data.email_status": regex },
                { "data.validation_status": regex },
                { "data.recordType": regex },
                { "data.variables.variableValue": regex }
              ];
          }

          if (queryHash) {
            query.queryHash = queryHash;
          }

          const rowsInRange = await Model.find(query)
            .sort(LIST_ROWS_SORT)
            .skip(startIndex)
            .limit(limitCount)
            .select('_id')
            .lean();

          rowIdsToDelete = rowsInRange.map(row => row._id);
        }

        if (!rowIdsToDelete.length) {
          return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
        }

        const baseDeleteQuery = {
          _id: { $in: rowIdsToDelete },
          ...(listName.masterLists ? { workspaceId: listName.workspaceId } : { list: selectedList }),
          deleted: { $ne: true }
        };

        const list = await Model.updateMany(
          baseDeleteQuery,
          {
            $set: { deleted: true },
          }
        );

        if (!list) {
          logger.warn('List not found for row deletion', { listId: selectedList });
          throw new HttpErrors.NotFound("List not found");
        }
  
        (async () => {
          try {
            const message = `${list.modifiedCount} leads deleted from the list '${listName.name}'.`;
            await createListLog({
              listId: selectedList,
              workspaceId: workspace,
              listName: listName.name,
              leadsLength: list.modifiedCount,
              logMessage: message,
            });
          } catch (error) {
            logger.error('Error creating list log', { error: error.message });
          }
        })();

        logger.info('Rows deleted from list successfully', {
          listId: selectedList,
          deletedCount: list.modifiedCount,
        });

         (async () => {
            try {
              const message = `${list.modifiedCount} leads deleted from the list '${listName.name}'.`;
              await createListLog({
                listId: selectedList,
                workspaceId: workspace,
                listName: listName.name,
                leadsLength: list.modifiedCount,
                logMessage: message,
                useBounce: false,
              });
            } catch (_) {
              // List log creation is non-critical
            }
          })();

          logger.info('Rows deleted from list successfully', {
            listId: selectedList,
            deletedCount: list.modifiedCount,
          });
        return list;
      } catch (error) {
        Sentry.captureException(error, {
          tags: { module: 'lists', service: 'postRows' },
          extra: { selectedList, rowCount: selectedRows?.length, workspace, activeTab, startRange, endRange, queryHash },
        });
        throw error;
      }
    }
  );
}

export async function createListLog({ listId, workspaceId, listName, logMessage, useBounce = false }) {
  const log = new ListLog({ listId, workspaceId, listName, logMessage, useBounce });
  await log.save();
  return log;
}

export async function addLeadsToList(listId, leadsData) {
  return Sentry.startSpan(
    {
      op: 'lists.service.addLeads',
      name: 'Add Leads to List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'add-leads');
      span.setAttribute('listId', listId);
      span.setAttribute('leadCount', leadsData?.length);

      // First verify the list exists
      const list = await List.findById(listId).lean();
      if (!list) {
        throw new HttpErrors.NotFound("List not found");
      }

      // Filter out duplicate leads
      const existingLeads = await LeadsList.find({
        list: listId,
        leadId: { $in: leadsData.map(lead => lead.id) }
      }).select('leadId').lean();
      const existingLeadIds = existingLeads.map(lead => lead.leadId);

      // Prepare new leads data
      const leadsToInsert = leadsData
        .filter(lead => !existingLeadIds.includes(lead.id))
        .map(lead => ({
          list: listId,
          leadId: lead.id,
          email: lead.email,
          firstName: lead.first_name,
          lastName: lead.last_name,
          company: lead?.organization?.name,
          title: lead.title,
          createdBy: list.createdBy,
          workspaceId: list.workspaceId
        }));

      if (leadsToInsert.length === 0) {
        return { count: 0, totalInList: list.leadCount };
      }

      // Insert new leads
      const insertedLeads = await LeadsList.insertMany(leadsToInsert);

      // Update list lead count
      await List.findByIdAndUpdate(listId, {
        $inc: { leadCount: insertedLeads.length }
      });
      const insertedLeadsLength = insertedLeads.length;

      logger.info('Leads added to list successfully', {
        listId,
        insertedCount: insertedLeadsLength,
        duplicates: leadsData.length - insertedLeadsLength,
      });

      return {
        count: insertedLeadsLength,
        totalInList: list.leadCount + insertedLeadsLength,
        duplicates: leadsData.length - insertedLeadsLength
      };
    }
  );
}

export async function getLeadsFromList(listId, { offset = 0, limit = 15, search = '', queryHash = '', companyName = '' } = {}) {
  return Sentry.startSpan(
    {
      op: 'lists.service.getLeadsFromList',
      name: 'Get Leads from List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'get-leads');
      span.setAttribute('listId', listId);

      // Verify list exists
      const list = await List.findById(listId).lean();
      if (!list) throw new HttpErrors.NotFound("List not found");
      // Determine if this is a company list
      const isCompanyList = list.isCompanyList === true;
      
      // Select the appropriate model based on list type
      const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;
      
      // Build query
      const query = {
        ...(list.masterLists ? { workspaceId: list.workspaceId } : { list: listId }),
        deleted: { $ne: true }
      };
      
      // Create appropriate search query based on list type
      if (search && search.trim()) {
        if (isCompanyList) {
          // Company-specific search fields
        query.$or = [
          { "data.name": new RegExp(search, "i") },
          { "data.domain": new RegExp(search, "i") },
          { "data.website": new RegExp(search, "i") },
          { "data.location": new RegExp(search, "i") },
          { "data.linkedin_url": new RegExp(search, "i") },
          { "data.industry": new RegExp(search, "i") },
          { "data.country": new RegExp(search, "i") },
          { "data.state": new RegExp(search, "i") },
          { "data.city": new RegExp(search, "i") },
          { "data.crunchbase_url": new RegExp(search, "i") },
          { "data.variables.variableValue": new RegExp(search, "i") },
          { "data.founded_year": parseInt(search) },
          { "data.annual_revenue": parseInt(search) },
          { "data.employee_count": parseInt(search) }
    ];
        } else {
          // People-specific search fields
          query.$or = [
                { "data.email": new RegExp(search, "i") },
                { "data.name": new RegExp(search, "i") },
                { "data.first_name": new RegExp(search, "i") },
                { "data.last_name": new RegExp(search, "i") },
                { "data.organization.name": new RegExp(search, "i") },
                { "data.title": new RegExp(search, "i") },
                { "data.country": new RegExp(search, "i") },
                { "data.state": new RegExp(search, "i") },
                { "data.city": new RegExp(search, "i") },
                { "data.industry": new RegExp(search, "i") },
                { "data.location": new RegExp(search, "i") },
                { "data.linkedin_url": new RegExp(search, "i") },
                { "data.website": new RegExp(search, "i") },
                { "data.source": new RegExp(search, "i") },
                { "data.email_status": new RegExp(search, "i") },
                { "data.validation_status": new RegExp(search, "i") },
                { "data.recordType": new RegExp(search, "i") },
                { "data.variables.variableValue": new RegExp(search, "i") }
              ];

        }
      }

      // Get paginated results
      const options = {
        offset: parseInt(offset),
        limit: parseInt(limit),
        sort: LIST_ROWS_SORT,
        lean: true
      };

      // If quryHash is provided, filder by queryHash
      if (queryHash) {
        query.queryHash = queryHash;
      }

      const sanitizedCompanyName = sanitizeMongoQueryString(companyName);
      if (sanitizedCompanyName) {
        query["data.company"] = sanitizedCompanyName;
      }

      const { docs, totalDocs, limit: resultLimit, offset: resultOffset, hasNextPage, page } =
        await DataModel.paginate(query, options);

      let contactCountByCompany = {};

      if (isCompanyList && docs.length > 0) {
        const companyNames = docs.map(c => c?.data?.name).filter(Boolean);

        if (companyNames.length > 0) {
          const match = {
            "data.company": { $in: companyNames },
            workspaceId: String(list.workspaceId),
            deleted: { $ne: true }
          };

          const contactCounts = await BatchCsvData.aggregate([
            { $match: match },
            { $group: { _id: "$data.company", count: { $sum: 1 } } }
          ]);

          contactCountByCompany = contactCounts.reduce((acc, item) => {
            acc[item._id] = item.count;
            return acc;
          }, {});
        }
      }

      // Transform data
      const transformedData = docs.map(({ data, ...rest }) => {
        const base = {
          ...rest,
          ...data,
          recordType: isCompanyList ? "company" : "person",
        };

        if (isCompanyList) {
          const companyName = data?.name;
          return {
            ...base,
            savedContactsCount: contactCountByCompany[companyName] || 0, // 👈 count here
          };
        }

        return base;
      });

      logger.info('Leads fetched from list successfully', { listId, totalDocs });

      return {
        docs: transformedData,
        listId,
        total: totalDocs,
        limit: resultLimit,
        offset: resultOffset,
        hasMore: hasNextPage,
        page,
        // Include list type
        listType: isCompanyList ? 'company' : 'people'
      };
    }
  );
}

export async function removeLeadsFromList(listId, leadIds) {
  return Sentry.startSpan(
    {
      op: 'lists.service.removeLeadsFromList',
      name: 'Remove Leads from List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'remove-leads');
      span.setAttribute('listId', listId);
      span.setAttribute('leadCount', leadIds?.length);

      // Verify list exists
      const list = await List.findById(listId).lean();
      if (!list) {
        throw new HttpErrors.NotFound("List not found");
      }

      // Remove leads
      const result = await LeadsList.deleteMany({
        list: listId,
        leadId: { $in: leadIds }
      });

      // Update list lead count
      if (result.deletedCount > 0) {
        await List.findByIdAndUpdate(listId, {
          $inc: { leadCount: -result.deletedCount }
        });
      }

      logger.info('Leads removed from list successfully', {
        listId,
        removedCount: result.deletedCount,
      });

      return {
        count: result.deletedCount,
        totalInList: list.leadCount - result.deletedCount
      };
    }
  );
}

const BATCH_SIZE = 100;

export const getAllWorkspacesAndCreateLists = async () => {
  return Sentry.startSpan(
    {
      op: 'lists.service.getAllWorkspacesAndCreateLists',
      name: 'Create Workspace Lists',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'create-all-workspace-lists');

      let lastId = null;
      let hasMore = true;

      while (hasMore) {
        const query = lastId ? { _id: { $gt: lastId } } : {};
        const workspaces = await WorkSpace.find(query)
          .sort({ _id: 1 })
          .limit(BATCH_SIZE);

        if (workspaces.length === 0) {
          hasMore = false;
          break;
        }

        for (const workspace of workspaces) {
          let list = await List.findOne({ workspaceId: workspace._id }).sort({ createdAt: 1 });
          if (!list) {
            list = await List.create({
              name: 'People_List',
              createdBy: workspace.createdBy,
              workspaceId: workspace._id,
              masterLists: true
            });
          } else {
            const updatedList = await List.findOneAndUpdate(
              { workspaceId: workspace._id },
              { $set: { name: 'People_List', masterLists: true } },
              { sort: { createdAt: 1 }, new: true }
            );

            if (updatedList) {
              console.log(`Updated list for workspace: ${workspace._id}`);
            }
          }
        }

        lastId = workspaces[workspaces.length - 1]._id;
      }

      logger.info('All workspace lists created successfully', { processedCount });
    }
  );
};

export async function createUserList(user, workspaceId) {
  let list = await List.findOne({ workspaceId });
  if (!list) {
    list = await List.create({ name: "People_List", createdBy: user?._id, workspaceId, masterLists: true });
  }
  return list._id;
}

export async function addListLeadsToList(data, usersId) {
  const { listId, leads, workspaceId, activeTab, rangeStart, rangeEnd, fromListId, search } = data;
  const transferMode = data?.mode === 'copy' ? 'copy' : 'move';

  let leadIds = leads || [];

  if (rangeStart !== undefined && rangeEnd !== undefined && fromListId) {
    const Model = activeTab === "company" ? ComapnyBatchCsvData : BatchCsvData;
    const startIndex = Math.max(0, Number(rangeStart) - 1); // 1-based → 0-based
    const limitCount = Number(rangeEnd) - Number(rangeStart) + 1;

    const baseQuery = {
      list: new mongoose.Types.ObjectId(fromListId),
      workspaceId,
      deleted: { $ne: true }
    };
    if (search && search.trim() !== '') {
      const regex = new RegExp(search.trim(), 'i');
      baseQuery.$or = activeTab === "company"
        ? [
          { "data.name": regex },
          { "data.primary_domain": regex },
          { "data.domain": regex },
          { "data.website": regex },
          { "data.location": regex },
          { "data.linkedin_url": regex },
          { "data.industry": regex },
          { "data.country": regex },
          { "data.state": regex },
          { "data.city": regex },
          { "data.crunchbase_url": regex },
          { "data.variables.variableValue": regex }
        ]
        : [
          { "data.name": regex },
          { "data.first_name": regex },
          { "data.last_name": regex },
          { "data.email": regex },
          { "data.title": regex },
          { "data.location": regex },
          { "data.city": regex },
          { "data.state": regex },
          { "data.country": regex },
          { "data.linkedin_url": regex },

          { "data.organization.name": regex },
          { "data.industry": regex },
          { "data.website": regex },
          { "data.source": regex },
          { "data.email_status": regex },
          { "data.validation_status": regex },
          { "data.recordType": regex },
          { "data.variables.variableValue": regex }
        ];
    }

    const rangeLeads = await Model.find(baseQuery)
      .sort({ createdAt: -1 })
      .skip(startIndex)
      .limit(limitCount)
      .select('_id');

    leadIds = rangeLeads.map(lead => lead._id);
  }

  if (leadIds.length === 0) {
    return {
      acknowledged: true,
      matchedCount: 0,
      modifiedCount: 0,
      insertedCount: 0,
      mode: transferMode,
    };
  }

  const targetListId = new mongoose.Types.ObjectId(listId);
  const Model = activeTab === "company" ? ComapnyBatchCsvData : BatchCsvData;

  try {
    let result;
    if (transferMode === 'copy') {
      const sourceQuery = {
        _id: { $in: leadIds },
        workspaceId,
        deleted: { $ne: true },
      };

      if (fromListId) {
        sourceQuery.list = new mongoose.Types.ObjectId(fromListId);
      }

      const sourceLeads = await Model.find(sourceQuery).lean();
      if (!sourceLeads.length) {
        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          insertedCount: 0,
          mode: transferMode,
        };
      }

      const uniqueKey = activeTab === "company" ? "domain" : "email";
      const keyValues = sourceLeads
        .map((lead) => lead?.data?.[uniqueKey])
        .filter(Boolean);

      const existingQuery = {
        list: targetListId,
        workspaceId,
        deleted: { $ne: true },
      };

      if (keyValues.length) {
        existingQuery[`data.${uniqueKey}`] = { $in: keyValues };
      }

      const existingTargetRecords = keyValues.length
        ? await Model.find(existingQuery).select(`data.${uniqueKey}`).lean()
        : [];

      const existingKeys = new Set(
        existingTargetRecords
          .map((record) => record?.data?.[uniqueKey])
          .filter(Boolean)
          .map((value) => value.toString().toLowerCase())
      );

      const docsToInsert = sourceLeads
        .filter((lead) => {
          const key = lead?.data?.[uniqueKey];
          if (!key) return true;
          return !existingKeys.has(key.toString().toLowerCase());
        })
        .map((lead) => {
          const { _id, __v, ...rest } = lead;
          return {
            ...rest,
            list: targetListId,
            batchId: listId,
            csvId: listId,
            deleted: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        });

      if (!docsToInsert.length) {
        result = {
          acknowledged: true,
          matchedCount: sourceLeads.length,
          modifiedCount: 0,
          insertedCount: 0,
          mode: transferMode,
        };
      } else {
        const copyOperations = docsToInsert.map((doc) => ({
          insertOne: { document: doc },
        }));
        result = await Model.bulkWrite(copyOperations, { ordered: false });
        result.mode = transferMode;
      }
    } else {
      const uniqueKey = activeTab === "company" ? "domain" : "email";

      // Find existing keys in target list
      const existingTargetRecords = await Model.find({
        list: targetListId,
        workspaceId,
        deleted: { $ne: true },
      }).select(`data.${uniqueKey}`).lean();

      const existingKeys = new Set(
        existingTargetRecords
          .map(r => r?.data?.[uniqueKey])
          .filter(Boolean)
          .map(v => v.toString().toLowerCase())
      );

      // Filter leadIds to only those not already in target
      const filteredLeadIds = [];
      for (const leadId of leadIds) {
        const lead = await Model.findById(leadId).select(`data.${uniqueKey}`).lean();
        if (!lead) continue;
        const key = lead.data?.[uniqueKey];
        if (!key || !existingKeys.has(key.toString().toLowerCase())) {
          filteredLeadIds.push(leadId);
        }
      }

      const operations = filteredLeadIds.map(leadId => ({
        updateOne: {
          filter: { _id: leadId, workspaceId },
          update: { $set: { list: targetListId, deleted: false } },
        },
      }));

      result = filteredLeadIds.length
        ? await Model.bulkWrite(operations)
        : { acknowledged: true, matchedCount: 0, modifiedCount: 0, insertedCount: 0 };

      result.mode = transferMode;
    }

    try {
      const listName = await List.findById(listId);
      const changedCount = transferMode === 'copy'
        ? (result?.insertedCount || 0)
        : (result?.modifiedCount || 0);
      const actionVerb = transferMode === 'copy' ? 'copied to' : 'moved to';
      const message = `${changedCount} leads ${actionVerb} the list '${listName.name}'.`;
      await createListLog({
        listId,
        workspaceId,
        listName: listName.name,
        leadsLength: changedCount,
        logMessage: message
      });
    } catch (error) {
      console.error('Error updating Error logs attributes:', error);
    }

    return result;
  } catch (error) {
    console.error('Error updating leads:', error);
  }
}

export async function enrichListLeadsToList(data, usersId) {
  return Sentry.startSpan(
    {
      op: 'lists.service.enrichLeads',
      name: 'Enrich List Leads',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'enrich-leads');

      const { listId, workspaceId, verified, activeTab } = data;
      span.setAttribute('listId', listId);
      span.setAttribute('workspaceId', workspaceId);

      const leadDataOnly = await BatchCsvData.find(
        { list: new mongoose.Types.ObjectId(listId), deleted: false },
        { data: 1 }
      );
      const list = await List.findById(listId).lean();

      (async () => {
          const message = `${leadDataOnly.length} leads enrich from the list '${list.name}'.`;
          await createListLog({
            listId: listId,
            workspaceId: workspaceId,
            listName: list.name,
            leadsLength: leadDataOnly.length,
            logMessage: message,
            useBounce: verified
          });
      })();

      const jobsData = leadDataOnly.map((filterLead) => ({
        name: "apolloLookUpJob",
        data: {
          filterLead: filterLead,
          workspaceId,
          usersId,
          listId,
          verified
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

      await listenrichment.addBulk(jobsData, {
        attempts: 1,
      });

      logger.info('List leads enrichment queued successfully', { listId, leadCount: leadDataOnly.length });
    }
  );
}

export async function addListLeadsToCampaign(data, usersId) {

  const {
    campaignId,
    listId,
    leads,
    checkDuplicates,
    bounceCheck,
    workspaceId,
    offset = 0,
    limit = 1000,
    start,
    end,
    search = '',
    queryHash = ''
  } = data;

  const campaign = await Campaign.findById(campaignId);
  const user = await User.findById({ _id: usersId })

  let filteredDataSelected;

  // If leads are provided directly, use them (backward compatibility)
  if (leads && Array.isArray(leads)) {
    filteredDataSelected = leads
      .filter((lead) => lead?.email)
      .map(filterLeadDataCampaignPhone);
  }
  // If listId is provided, fetch leads from the list with range selection
  else if (listId) {
    // Handle range parameters similar to getListDownload
    let actualOffset = offset;
    let actualLimit = limit;

    if (start !== undefined && end !== undefined) {
      actualOffset = Math.max(0, start - 1); // Convert 1-based to 0-based indexing
      actualLimit = Math.max(1, end - start + 1);
    }

    // Ensure limits
    const maxLimit = 10000;
    actualLimit = Math.min(actualLimit, maxLimit);

    // Verify list exists
    const list = await List.findById(listId).lean();
    if (!list) throw new HttpErrors.NotFound("List not found");

    // Determine if this is a company list
    const isCompanyList = list.isCompanyList === true;

    // Select the appropriate model based on list type
    const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;

    // Build query
    const query = {
      ...(list.masterLists ? { workspaceId: list.workspaceId } : { list: listId }),
      deleted: { $ne: true }
    };

    // Create appropriate search query based on list type
    if (search) {
      if (isCompanyList) {
        query.$or = [
          { "data.name": new RegExp(search, "i") },
          { "data.domain": new RegExp(search, "i") },
          { "data.website": new RegExp(search, "i") },
          { "data.industry": new RegExp(search, "i") },
          { "data.location": new RegExp(search, "i") },

       
          { "data.primary_domain": new RegExp(search, "i") },
          { "data.linkedin_url": new RegExp(search, "i") },
          { "data.country": new RegExp(search, "i") },
          { "data.state": new RegExp(search, "i") },
          { "data.city": new RegExp(search, "i") },
          { "data.crunchbase_url": new RegExp(search, "i") },
          { "data.variables.variableValue": new RegExp(search, "i") },
          { "data.founded_year": parseInt(search) },
          { "data.annual_revenue": parseInt(search) },
          { "data.employee_count": parseInt(search) }
        ];
      } else {
        query.$or = [
          { "data.email": new RegExp(search, "i") },
          { "data.first_name": new RegExp(search, "i") },
          { "data.last_name": new RegExp(search, "i") },
          { "data.organization.name": new RegExp(search, "i") },
          { "data.title": new RegExp(search, "i") },

          
          { "data.name": new RegExp(search, "i") },
          { "data.location": new RegExp(search, "i") },
          { "data.city": new RegExp(search, "i") },
          { "data.state": new RegExp(search, "i") },
          { "data.country": new RegExp(search, "i") },
          { "data.linkedin_url": new RegExp(search, "i") },
          { "data.industry": new RegExp(search, "i") },
          { "data.website": new RegExp(search, "i") },
          { "data.source": new RegExp(search, "i") },
          { "data.email_status": new RegExp(search, "i") },
          { "data.validation_status": new RegExp(search, "i") },
          { "data.recordType": new RegExp(search, "i") },
          { "data.variables.variableValue": new RegExp(search, "i") }
        ];
      }
    }
    // If queryHash is provided, filter by queryHash
    if (queryHash) {
      query.queryHash = queryHash;
    }

    // Fetch leads from the list with range selection
    const batchData = await DataModel.find(query, { data: 1, _id: 0 })
      .skip(actualOffset)
      .limit(actualLimit)
      .sort(LIST_ROWS_SORT)
      .lean();

    // Transform and filter leads data
    filteredDataSelected = batchData
      .map((record) => record.data)
      .filter((lead) => lead?.email)
      .map(filterLeadDataCampaignPhone);
  } else {
    throw new HttpErrors.BadRequest("Either 'leads' array or 'listId' must be provided");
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

  const value = false;
  let blockedLeads = 0;
  let globalBlockedleads = 0;

  const uniqueEmailMap = new Map();
  leadsToSave.forEach((lead) => {
    const email = lead?.email?.toLowerCase();
    if (email) uniqueEmailMap.set(email, lead);
  });
  const uniqueLeads = Array.from(uniqueEmailMap.values());
  const uniqueEmails = uniqueLeads.map((l) => l?.email);

  const existingLeads = await LeadsCampaign.find({
    email: { $in: uniqueEmails },
    campaign,
  }).select("email");

  const existingEmailsSet = new Set(existingLeads.map((l) => l?.email));
  const originalDomains = uniqueEmails?.map((data) => data?.email?.split("@")[1]);

  const results = await Promise.allSettled([
    warmupService.getBlockedEmails(workspaceId, uniqueEmails),
    warmupService.getBlockedGlobalEmails(uniqueEmails),
    warmupService.getBlockedDomains(workspaceId, originalDomains),
    warmupService.getBlockedGlobalDomains(originalDomains),
  ]);

  const [blockedEmailsResult, globalBlockedEmailsResult, blockedDomainsResult, globalBlockedDomainsResult] = results;
  const blockedEmailSet = blockedEmailsResult?.status === 'fulfilled' ? new Set(blockedEmailsResult?.value) : new Set();
  const globalBlockedEmailSet = globalBlockedEmailsResult?.status === 'fulfilled' ? new Set(globalBlockedEmailsResult?.value) : new Set();
  const blockedDomainSet = blockedDomainsResult?.status === 'fulfilled' ? new Set(blockedDomainsResult?.value) : new Set();
  const globalBlockedDomainSet = globalBlockedDomainsResult?.status === 'fulfilled' ? new Set(globalBlockedDomainsResult?.value) : new Set();

  const filterLeads = _.compact(
    uniqueLeads.map((data) => {
      const leadEmail = data?.email;
      const leadEmailDomain = leadEmail?.split("@")[1];

      if (blockedDomainSet?.has(leadEmailDomain)) {
        blockedLeads++;
        return null;
      }

      if (blockedEmailSet?.has(leadEmail)) {
        blockedLeads++;
        return null;
      }

      if (bounceCheck) {
        if (globalBlockedDomainSet?.has(leadEmailDomain)) {
          globalBlockedleads++;
          return null;
        }

        if (globalBlockedEmailSet?.has(leadEmail)) {
          globalBlockedleads++;
          return null;
        }
      }

      if (existingEmailsSet.has(leadEmail)) {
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
  const leadsResponse = await LeadsCampaign.insertMany(filterLeads);
}

export async function getListDownload(
  id,
  { offset = 0, limit = 1000, start, end, startRange, endRange, search = '', queryHash = '' } = {}
) {

  return Sentry.startSpan(
    {
      op: 'lists.service.download',
      name: 'Download List',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'download');
      span.setAttribute('listId', id);

      const parsedOffset = Number.parseInt(offset, 10);
      const parsedLimit = Number.parseInt(limit, 10);
      let actualOffset = Number.isNaN(parsedOffset) ? 0 : Math.max(0, parsedOffset);
      let actualLimit = Number.isNaN(parsedLimit) ? 1000 : Math.max(1, parsedLimit);

      // Match delete-range behavior: prefer startRange/endRange when both are present.
      const rangeStart = startRange ?? start;
      const rangeEnd = endRange ?? end;
      if (rangeStart !== undefined && rangeEnd !== undefined) {
        const parsedRangeStart = Number(rangeStart);
        const parsedRangeEnd = Number(rangeEnd);

        if (Number.isFinite(parsedRangeStart) && Number.isFinite(parsedRangeEnd)) {
          actualOffset = Math.max(0, parsedRangeStart - 1); // Convert 1-based to 0-based indexing
          actualLimit = Math.max(1, parsedRangeEnd - parsedRangeStart + 1);
        }
      }

      // Ensure limits
      const maxLimit = 10000;
      actualLimit = Math.min(actualLimit, maxLimit);

      // Verify list exists and get list details
      const list = await List.findById(id);
      if (!list) throw new HttpErrors.NotFound("List not found");

      // Determine if this is a company list
      const isCompanyList = list.isCompanyList === true;

      // Select the appropriate model
      const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;

      // Build query
      const query = {
        ...(list.masterLists ? { workspaceId: list.workspaceId } : { list: id }),
        deleted: { $ne: true }
      };

      // Keep filtering behavior aligned with getLeadsFromList
      if (search && search.trim()) {
        if (isCompanyList) {
          query.$or = [
            { "data.name": new RegExp(search, "i") },
            { "data.domain": new RegExp(search, "i") },
            { "data.website": new RegExp(search, "i") },
            { "data.location": new RegExp(search, "i") },
            { "data.linkedin_url": new RegExp(search, "i") },
            { "data.industry": new RegExp(search, "i") },
            { "data.country": new RegExp(search, "i") },
            { "data.state": new RegExp(search, "i") },
            { "data.city": new RegExp(search, "i") },
            { "data.crunchbase_url": new RegExp(search, "i") },
            { "data.variables.variableValue": new RegExp(search, "i") },
            { "data.founded_year": Number.parseInt(search, 10) },
            { "data.annual_revenue": Number.parseInt(search, 10) },
            { "data.employee_count": Number.parseInt(search, 10) }
          ];
        } else {
          query.$or = [
            { "data.email": new RegExp(search, "i") },
            { "data.name": new RegExp(search, "i") },
            { "data.first_name": new RegExp(search, "i") },
            { "data.last_name": new RegExp(search, "i") },
            { "data.organization.name": new RegExp(search, "i") },
            { "data.title": new RegExp(search, "i") },
            { "data.country": new RegExp(search, "i") },
            { "data.state": new RegExp(search, "i") },
            { "data.city": new RegExp(search, "i") },
            { "data.industry": new RegExp(search, "i") },
            { "data.location": new RegExp(search, "i") },
            { "data.linkedin_url": new RegExp(search, "i") },
            { "data.website": new RegExp(search, "i") },
            { "data.source": new RegExp(search, "i") },
            { "data.email_status": new RegExp(search, "i") },
            { "data.validation_status": new RegExp(search, "i") },
            { "data.recordType": new RegExp(search, "i") },
            { "data.variables.variableValue": new RegExp(search, "i") }
          ];
        }
      }

      if (queryHash) {
        query.queryHash = queryHash;
      }

      const [batchData, totalCount] = await Promise.all([
        DataModel.find(query, { data: 1, _id: 0 })
          .sort(LIST_ROWS_SORT)
          .skip(actualOffset)
          .limit(actualLimit)
          .lean(),
        DataModel.countDocuments(query)
      ]);

      return {
        data: batchData.map((record) => record.data),
        metadata: {
          total: totalCount,
          offset: actualOffset,
          limit: actualLimit,
          returned: batchData.length,
          hasMore: (actualOffset + batchData.length) < totalCount,
          listType: isCompanyList ? 'company' : 'people'
        }
      }
    }
  );
};


export async function createLeadsList(data, id, user) {
  const { leads, verifyLeads, workspaceId, alignment, checkDuplicates } = data
  const response = await saveLeadsToList( leads, workspaceId, id, verifyLeads, user?._id, {}, alignment, checkDuplicates);
  return response?.upsertedCount
}


export async function saveLeadsToList(filteredDataSelected, workspaceId, id, verifyLeads, userId ,options = {}, alignment = "people", checkDuplicates = false) {
  const isCompanyData = filteredDataSelected.some(item => item.domain && !item.email);
  if((filteredDataSelected.some(item => !item.domain && item.email)) && alignment !== "people"){
    throw new HttpErrors.BadRequest(`Cannot add Email in company data`);
  }

  const listLeadLength = isCompanyData 
    ? await ComapnyBatchCsvData.countDocuments({ csvId: id, workspaceId, deleted: { $ne: true } })
    : await BatchCsvData.countDocuments({ csvId: id, workspaceId, deleted: { $ne: true } });

  if (listLeadLength + filteredDataSelected?.length > 10000) {
    throw new HttpErrors.BadRequest(`Cannot add ${filteredDataSelected?.length} more leads. The list already contains ${listLeadLength} leads, and the total cannot exceed 10,000 leads.`);
  }
  
  
  if (isCompanyData) {

    let uniqueData = [];

    if (checkDuplicates) {
      const filteredDomains = filteredDataSelected.map(item => item.domain).filter(Boolean);

      if (filteredDomains.length === 0) return;

      const existingData = await ComapnyBatchCsvData.find(
        { workspaceId, "data.domain": { $in: filteredDomains }, deleted: { $ne: true } },
        { "data.domain": 1 }
      ).lean();

      const existingDomains = new Set(existingData.map(item => item.data.domain));

      uniqueData = filteredDataSelected.filter(
        item => item.domain && !existingDomains.has(item.domain)
      );

      if (uniqueData.length === 0) {
        throw new HttpErrors.BadRequest(
          `${existingDomains.size} compan${existingDomains.size > 1 ? 'ies are' : 'y is'} duplicate.`
        );
      }

    } else {
      // 🔥 No duplicate check
      uniqueData = filteredDataSelected.filter(item => item.domain);
    }

    const bulkData = uniqueData.map(item => {
      if (checkDuplicates) {
        return {
          updateOne: {
            filter: { workspaceId, "data.domain": item.domain },
            update: {
              $set: {
                workspaceId,
                batchId: id,
                createdAt: new Date(),
                updatedAt: new Date(),
                csvId: new mongoose.Types.ObjectId(id),
                ...(options?.source ? { source: options.source } : {}),
                list: id,
                data: {
                  ...item,
                  variables: item?.remainingData,
                  remainingData: undefined,
                },
                deleted: false
              },
            },
            upsert: true,
          },
        };
      } else {
        return {
          insertOne: {
            document: {
              workspaceId,
              batchId: id,
              createdAt: new Date(),
              updatedAt: new Date(),
              csvId: new mongoose.Types.ObjectId(id),
              ...(options?.source ? { source: options.source } : {}),
              list: id,
              data: {
                ...item,
                variables: item?.remainingData,
                remainingData: undefined,
              },

              deleted: false
            },
          },
        };
      }
    });

    return await ComapnyBatchCsvData.bulkWrite(bulkData, { ordered: false });
  }

  let uniqueData = [];
  if(checkDuplicates){
    const filteredEmails = filteredDataSelected.map(item => item.email).filter(Boolean);

    if (filteredEmails.length === 0) return;

    const existingData = await BatchCsvData.find(
      { workspaceId, "data.email": { $in: filteredEmails }, deleted: { $ne: true } },
      { "data.email": 1 }
    ).lean();

    const existingEmails = new Set(existingData.map(item => item.data.email));
     uniqueData = filteredDataSelected.filter(item => item.email && !existingEmails.has(item.email));

    if (uniqueData.length === 0) {
      throw new HttpErrors.BadRequest(`${existingEmails.size} lead${existingEmails.size > 1 ? 's are' : ' is'} duplicate.`);
    }
  }
  else{
    uniqueData = filteredDataSelected.filter(item => item.email );
  }

  const user = await User.findById({ _id: userId });
  const userObj = user.toObject();

  if (verifyLeads) {
    const jobsData = uniqueData.map((filterLead) => ({
      name: "apolloLookUpJob",
      data: {
        filterLead: filterLead,
        workspaceId,
        id,
        verifyLeads,
        user: { ...userObj },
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

    await addToCampaignVerificationLookupQueue.addBulk(jobsData, {
      attempts: 1,
    });

    (async () => {
      try {
        const listName = await List.findById(id);
        const message = `${uniqueData.length} leads verify from the list '${listName.name}'.`;
        await createListLog({
          listId: id,
          workspaceId: workspaceId,
          listName: listName.name,
          leadsLength: uniqueData.length,
          logMessage: message,
          useBounce: verifyLeads,
        });
      } catch (error) {
        console.error('Error updating Error logs attributes:', error);
      }
    })();

    return { upsertedCount: uniqueData.length };
  
  }

  const bulkData = uniqueData.map(item => {
  if (checkDuplicates) {
    // Deduplicate: update if exists
    return {
      updateOne: {
        filter: { workspaceId, "data.email": item.email },
        update: {
          $set: {
            workspaceId,
            batchId: id,
            createdAt: new Date(),
            updatedAt: new Date(),
            csvId: new mongoose.Types.ObjectId(id),
            ...(options?.source ? { source: options.source } : {}),
            list: id,
            data: {
              ...item,
              variables: item?.remainingData,
              remainingData: undefined,
            },

            deleted: false
          }
        },
        upsert: true
      }
    };
  } else {
    // Always insert new
    return {
      insertOne: {
        document: {
          workspaceId,
          batchId: id,
          createdAt: new Date(),
          updatedAt: new Date(),
          csvId: new mongoose.Types.ObjectId(id),
          ...(options?.source ? { source: options.source } : {}),
          list: id,
          data: {
          ...item,
          variables: item?.remainingData,
          remainingData: undefined,
        },

          deleted: false
        }
      }
    };
  }
});
 return await BatchCsvData.bulkWrite(bulkData, { ordered: false });
}


export function updateLeadVariables(listId, recordId, updateData) {
  return updateRecordVariables({
    listId,
    recordId,
    updateData,
    Model: BatchCsvData,
    recordLabel: "Lead",
    sentryOp: "list.service.update_lead_variables",
    sentryService: "updateLeadVariables",
    fieldMapping: getFieldMappingLeads("People"),
  });
}

export function updateCompanyVariables(listId, recordId, updateData) {
  return updateRecordVariables({
    listId,
    recordId,
    updateData,
    Model: ComapnyBatchCsvData,
    recordLabel: "Company",
    sentryOp: "list.service.update_company_variables",
    sentryService: "updateCompanyVariables",
    fieldMapping: getFieldMappingLeads("Companies"),
  });
}

async function updateRecordVariables({
  listId,
  recordId,
  updateData,
  Model,
  recordLabel,
  sentryOp,
  sentryService,
  fieldMapping,
}) {
  return Sentry.startSpan(
    {
      op: sentryOp,
      name: `Update ${recordLabel} Variables`,
      attributes: { listId, recordId },
    },
    async () => {
      try {
        setTag("module", "lists");
        setTag("service", sentryService);

        const list = await List.findById(listId);
        if (!list) {
          logger.warn(`${recordLabel} list not found`, { listId });
          throw new HttpErrors.NotFound("List not found");
        }

        const query = list.masterLists
          ? { _id: recordId, workspaceId: list.workspaceId }
          : { _id: recordId, list: listId };

        const record = await Model.findOne(query);
        if (!record) {
          throw new HttpErrors.NotFound(
            `${recordLabel} not found in this list`,
          );
        }
 
        const dataUpdates = {};

        // variables
        if (Array.isArray(updateData?.variables)) {
          const cleanedVariables = updateData.variables
            .filter((v) => v?.variableTitle?.trim())
            .map((v) => ({
              variableTitle: String(v.variableTitle).trim(),
              variableValue: v.variableValue ?? "",
            }));

          dataUpdates["data.variables"] = cleanedVariables;
        }

        // mapped fields
        Object.keys(updateData || {}).forEach((key) => {
          if (key === "variables") return;
          const dbField = fieldMapping[key];
          if (dbField) {
            dataUpdates[dbField] = updateData[key];
          }
        });

        if (Object.keys(dataUpdates).length === 0) {
          throw new HttpErrors.BadRequest("No valid fields to update");
        }

        dataUpdates["source"] = "EDITED";
        dataUpdates["data.source"] = "EDITED";
        
        await Model.updateOne(
          { _id: recordId },
          {
            $set: dataUpdates,
            $currentDate: { updatedAt: true },
          },
        );

        logger.info(`${recordLabel} updated successfully`, {
          listId,
          recordId,
        });

        return {
          message: `${recordLabel} updated successfully`,
        };
      } catch (error) {
        Sentry.captureException(error, {
          tags: { module: "lists", service: sentryService },
          extra: { listId, recordId },
        });
        throw error;
      }
    },
  );
}
export async function downloadMasterListByAlignment(alignment, workspaceId) {
  return Sentry.startSpan(
    {
      op: 'lists.service.downloadMasterListByAlignment',
      name: 'Download Master List by Alignment',
    },
    async (span) => {
      setTag('module', 'lists');
      setTag('action', 'download-master-list');
      span.setAttribute('workspaceId', workspaceId);
      span.setAttribute('alignment', alignment);

      const list = await List.findOne({ workspaceId, masterLists: true });
      if (!list) {
        throw new HttpErrors.NotFound("Master list not found for this workspace");
      }

      const DataModel = alignment === 'company' ? ComapnyBatchCsvData : BatchCsvData;

      const query = {
        workspaceId,
        deleted: { $ne: true }
      };

      const batchData = await DataModel.find(query, { data: 1, _id: 0 })
        .sort({ createdAt: -1 })
        .lean();

      const formattedData = batchData.map(record => record.data);

      logger.info('Master list downloaded successfully', { workspaceId, alignment, recordCount: formattedData.length });

      return formattedData;
    }
  );
}
