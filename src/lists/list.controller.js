import * as listService from './list.service.js';
import HttpErrors from 'http-errors';
import Sentry, { setTag } from '../common/utils/sentry.js';
import logger from '../common/utils/logger.js';
import { startWatchForBinding, syncListFromBinding } from '../integration/google-sheet/google-sheet-sync.service.js';

// In-memory cache for rate limiting refresh requests (5 minutes cooldown)
const refreshCooldowns = new Map();
const REFRESH_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

export async function createList(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.createList',
      name: 'Create List',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'create');
      
      const { name, activeTab: listType, workspaceId } = req.body;
      const { user } = req;

      const list = await listService.createList(
        name,
        user,
        workspaceId,
        listType
      );

      logger.info('List created successfully', {
        listId: list._id?.toString(),
        listName: list.name,
        userId: user._id?.toString(),
      });

      res.status(201).json({
        success: true,
        message: "List created successfully",
        data: list
      });
    }
  );
}

export async function getLists(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.getLists',
      name: 'Get Lists',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'get-all');

      const { search, offset = 0, limit = 15, masterList,workspaceId, alignment } = req.query;
      const lists = await listService.getListsPaginated({ search, offset, limit, workspaceId, masterList, alignment });

      logger.info('Retrieved lists', {
        workspaceId,
        count: lists.docs?.length || 0,
        totalDocs: lists.totalDocs,
      });

      res.status(200).json({
        success: true,
        data: lists
      });
    }
  );
}

export async function getList(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.getList',
      name: 'Get Single List by ID',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
        listId: req.params.id
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'get-list-by-id');

      const list = await listService.getListById(req.params.id);
      if (!list) {
        logger.warn('List not found', { listId: req.params.id });
        throw new HttpErrors.NotFound("List not found");
      }

      res.status(200).json({
        success: true,
        data: { list }
      });
    }
  );
}

export async function updateList(req, res) {
  const { id: listId} = req.params;
  const { name } = req.body;
  const { workspace, user } = req;

  return Sentry.startSpan(
    {
      op: 'lists.controller.updateList',
      name: 'Update List',
      attributes: {
        userId: user._id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'update-list');

      const updatedList = await listService.updateList(listId, user._id, workspace._id, req.body);
      if (!updatedList) {
        logger.warn('List not found for update', { listId });
        throw new HttpErrors.NotFound("List not found");
      }

      logger.info('List updated successfully', {
        listId,
        listName: name,
      });

      res.status(200).json({
        success: true,
        message: "List updated successfully",
      });
    }
  );
}

export async function deleteList(req, res) {
  const {user , params , workspace} = req
  const { id: listId } = params;
  return Sentry.startSpan(
    {
      op: 'lists.controller.deleteList',
      name: 'Delete List',
      attributes: {
        userId: user._id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId: params.id
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'delete-list');

      await listService.deleteList(listId, user, workspace._id);

      logger.info('List deleted successfully', {
        listId: listId,
        workspaceId: workspace._id,
      });

      res.status(200).json({
        success: true,
        message: "List deleted successfully",
      });
    }
  );
}

export async function postRows(req, res) {
  const {body , user , workspace} = req
  const { search, startRange, endRange, selectedRows, activeTab, queryHash } = body;
  const selectedList = req?.params?.id;
  return Sentry.startSpan(
    {
      op: 'lists.controller.deleteRows',
      name: 'Delete List Rows',
      attributes: {
        userId: user._id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId: selectedList,
        rowCount: selectedRows?.length,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'delete-rows');

      const deletedRows = await listService.postRows(selectedList, search, startRange, endRange, selectedRows, workspace?._id, activeTab, queryHash);

      if (!deletedRows) {
        throw new HttpErrors.NotFound("Rows not found");
      }

      logger.info('Rows deleted successfully', {
        listId: selectedList,
        deletedCount: deletedRows.modifiedCount,
      });

      res.status(200).json({
        success: true,
        message: "Rows deleted successfully",
        data: { deletedRows }
      });
    }
  );
}

export async function addListLeadsToCampaign(req, res) {
  const {user, workspace, body, query} = req
  const {
    offset,
    limit,
    start,
    end,
    search,
    queryHash
  } = query;
  const {_id} = user
  return Sentry.startSpan(
    {
      op: 'lists.controller.addListLeadsToCampaign',
      name: 'Add List Leads to Campaign',
      attributes: {
        userId: _id?.toString(),
        workspaceId: workspace._id?.toString(),
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'add-list-to-campaign');

      // Extract range parameters from query string

      // Parse numeric parameters and merge with body
      const rangeParams = {
        ...(offset && { offset: parseInt(offset) }),
        ...(limit && { limit: parseInt(limit) }),
        ...(start && { start: parseInt(start) }),
        ...(end && { end: parseInt(end) }),
        ...(search && { search }),
        ...(queryHash && { queryHash })
      };

      const dataWithRange = {
        ...body,
        ...rangeParams
      };

      const leads = await listService.addListLeadsToCampaign(dataWithRange, _id);

      logger.info('Leads added to campaign successfully', {
        userId: _id?.toString(),
        leadCount: leads?.count || 0,
      });

      res.send({ message: leads });
    }
  );
}

export async function addListLeadsToList(req, res) {
  const {user , workspace , body} = req
  const {_id} = user
  const {listId} = body
  const transferMode = body?.mode === 'copy' ? 'copy' : 'move';
  return Sentry.startSpan(
    {
      op: 'lists.controller.addListLeadsToList',
      name: 'Add Leads to List',
      attributes: {
        userId: _id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId: listId,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'add-leads-to-list');

      const leads = await listService.addListLeadsToList(body, _id);
      const affectedCount = transferMode === 'copy'
        ? (leads?.insertedCount || 0)
        : (leads?.modifiedCount || 0);

      logger.info(`Leads ${transferMode} operation completed`, {
        userId: _id?.toString(),
        listId: listId,
        affectedCount,
        mode: transferMode,
      });

      res.send({ message: leads });
    }
  );
}

export async function enrichListLeadsToList(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.enrichListLeadsToList',
      name: 'Enrich List Leads',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
        listId: req.body.listId,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'enrich-leads-to-list');

      const leads = await listService.enrichListLeadsToList(req.body, req.user._id);

      logger.info('Leads enrichment queued successfully', {
        userId: req.user._id?.toString(),
        listId: req.body.listId,
        verified: req.body.verified,
      });

      res.send({ message: leads });
    }
  );
}

export async function getListDownload(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.getListDownload',
      name: 'Download List Leads',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
        listId: req.params.id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'download-list-leads');

      const { id } = req.params;
      const {
        offset,
        limit,
        start,
        end,
        startRange,
        endRange,
        search,
        queryHash,
        format = 'json' // Default to JSON
      } = req.query;

      const parseInteger = (value) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isNaN(parsed) ? undefined : parsed;
      };

      const parsedOffset = parseInteger(offset);
      const parsedLimit = parseInteger(limit);
      const parsedStart = parseInteger(start);
      const parsedEnd = parseInteger(end);
      const parsedStartRange = parseInteger(startRange);
      const parsedEndRange = parseInteger(endRange);

      // Parse numeric parameters safely
      const rangeParams = {
        ...(parsedOffset !== undefined && { offset: parsedOffset }),
        ...(parsedLimit !== undefined && { limit: parsedLimit }),
        ...(parsedStart !== undefined && { start: parsedStart }),
        ...(parsedEnd !== undefined && { end: parsedEnd }),
        ...(parsedStartRange !== undefined && { startRange: parsedStartRange }),
        ...(parsedEndRange !== undefined && { endRange: parsedEndRange }),
        ...(search && { search }),
        ...(queryHash && { queryHash })
      };

      const result = await listService.getListDownload(id, rangeParams);

      if (format === 'csv') {
        // Convert to CSV format
        const csvData = convertToCSV(result.data);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="leads_${id}_${Date.now()}.csv"`);
        return res.send(csvData);
      }

      res.status(200).json({
        success: true,
        data: result
      });
    }
  );
}

// Helper function to convert JSON to CSV
function convertToCSV(data) {
  if (!data || data.length === 0) return '';

  const headers = Object.keys(data[0]);
  const csvRows = [
    headers.join(','),
    ...data.map(row =>
      headers.map(header => {
        const value = row[header];
        // Handle nested objects by stringifying them
        const processedValue = typeof value === 'object' && value !== null
          ? JSON.stringify(value).replace(/"/g, '""')
          : String(value || '');

        return processedValue.includes(',') || processedValue.includes('"')
          ? `"${processedValue}"`
          : processedValue;
      }).join(',')
    )
  ];

  return csvRows.join('\n');
}

export async function addLeadsToList(req, res) {
  
  return Sentry.startSpan(
    {
      op: 'lists.controller.addLeadsToList',
      name: 'Add Leads to List',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
        listId: req.params.id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'add-leads-to-list');

      if (!req.body.leads || !Array.isArray(req.body.leads)) {
        throw new HttpErrors.BadRequest("Leads array is required");
      }

      const result = await listService.addLeadsToList(req.params.id, req.body.leads);

      logger.info('Leads added to list successfully', {
        listId: req.params.id,
        count: result.count,
      });

      res.status(200).json({
        success: true,
        message: `${result.count} leads added to list successfully`,
        data: result
      });
    }
  );
}

export async function getLeadsFromList(req, res) {
  const {params , user , workspace } =req
  const { offset = 0, limit = 15, search, queryHash, companyName } = req.query;
  return Sentry.startSpan(
    {
      op: 'lists.controller.getLeadsFromList',
      name: 'Get Leads from List',
      attributes: {
        userId: user._id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId: params.id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'get-leads-from-list');

      const leads = await listService.getLeadsFromList(params.id, { offset, limit, search, queryHash, companyName });

      logger.info('Retrieved leads from list', {
        listId: params.id,
        count: leads?.docs?.length || 0,
      });

      res.status(200).json({
        success: true,
        data: leads
      });
    }
  );
}

export async function removeLeadsFromList(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.removeLeadsFromList',
      name: 'Remove Leads from List',
      attributes: {
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
        listId: req.params.id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'remove-leads-from-list');

      if (!req.body.leadIds || !Array.isArray(req.body.leadIds)) {
        throw new HttpErrors.BadRequest("Lead IDs array is required");
      }

      const result = await listService.removeLeadsFromList(req.params.id, req.body.leadIds);

      logger.info('Leads removed from list successfully', {
        listId: req.params.id,
        count: result.count,
      });

      res.status(200).json({
        success: true,
        message: `${result.count} leads removed from list successfully`,
        data: result
      });
    }
  );
}

export async function createLeadsList(req, res) {
  const { user, workspace, params, body } = req
  const { id } = params
  return Sentry.startSpan(
    {
      op: 'lists.controller.createLeadsList',
      name: 'Create Leads in List',
      attributes: {
        userId: user._id?.toString(),
        workspaceId: workspace._id?.toString(),
        listId: id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'create-leads-in-list');

      const createdLeads = await listService.createLeadsList(
        body,
        id,
        user
      );

      logger.info('Leads created in list successfully', {
        userId: user._id?.toString(),
        listId: id,
        createdCount: createdLeads || 0,
      });

      res.send({
        createdLeads
      });
    }
  );
}

export async function updateLeadVariables(req, res) {
  const { params, body, user } = req;
  const { id: listId, leadId } = params;

  try {
    const result = await Sentry.startSpan(
      {
        op: 'lists.controller.updateLeadVariables',
        name: 'Update Lead Variables',
        attributes: { listId, leadId },
      },
      async () => {
        setTag('module', 'lists');
        setTag('operation', 'update-lead-variables');

        return listService.updateLeadVariables(listId, leadId, body, user);
      }
    );

    logger.info('Lead variables updated successfully', { listId, leadId });

    return res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (err) {
    logger.error('Failed to update lead variables', { listId, leadId, error: err });
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

export async function updateCompanyVariables(req, res) {
  const {params, user, body} = req
  const { id, leadId: companyId } = params;

  return Sentry.startSpan(
    {
      op: 'lists.controller.updateCompanyVariables',
      name: 'Update Company Variables',
      attributes: {
        listId: id,
        companyId,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'update-company-variables');

      const result = await listService.updateCompanyVariables(id, companyId, body, user);

      logger.info('Company variables updated successfully', {
        listId: id,
        companyId,
      });

      res.status(200).json({
        success: true,
        message: result.message,
      });
    }
  );
}

export async function bindGoogleSheet(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.bindGoogleSheet',
      name: 'Bind Google Sheet',
      attributes: {
        listId: req.params.id,
        spreadsheetId: req.body.spreadsheetId,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'bind-google-sheet');

      const { id } = req.params;
      const { spreadsheetId, sheetName, range, autoSyncEnabled, enableAutoSync } = req.body;
      const workspaceId = req.user.workspaceId || req.body.workspaceId;

      if (!spreadsheetId) {
        throw new HttpErrors.BadRequest("spreadsheetId is required");
      }

      const backendUrl = process.env.BACKEND_URL;
      if (!backendUrl) {
        throw new HttpErrors.BadRequest("BACKEND_URL is not configured");
      }

      const binding = await listService.bindGoogleSheetToList({
        listId: id,
        workspaceId,
        spreadsheetId,
        sheetName,
        range,
        autoSyncEnabled: typeof autoSyncEnabled === 'boolean' ? autoSyncEnabled : enableAutoSync
      });

      if (binding.autoSyncEnabled !== false) {
        const webhookAddress = `${backendUrl.replace(/\/$/, '')}/api/google/drive/webhook`;
        await startWatchForBinding(binding._id, webhookAddress);
      }

      syncListFromBinding(binding._id).catch(() => { });

      logger.info('Google Sheet bound successfully', {
        listId: id,
        spreadsheetId,
        workspaceId,
      });

      res.status(200).json({
        success: true,
        data: binding
      });
    }
  );
}

export async function getGoogleSheetBinding(req, res) {
  const {params , user , query } = req
  const {   id } = params;
  return Sentry.startSpan(
    {
      op: 'lists.controller.getGoogleSheetBinding',
      name: 'Get Google Sheet Binding',
      attributes: {
        listId: id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'get-google-sheet-binding');

      const workspaceId = user.workspaceId || query.workspaceId;
      const binding = await listService.getGoogleSheetBindingByList({ id, workspaceId });

      logger.info('Retrieved Google Sheet binding', {
        listId: id,
        hasBinding: !!binding,
      });

      res.status(200).json({ success: true, data: binding });
    }
  );
}

export async function setGoogleSheetAutoSync(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.setGoogleSheetAutoSync',
      name: 'Set Google Sheet Auto Sync',
      attributes: {
        listId: req.params.id,
        enabled: req.body.enabled,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'set-auto-sync');

      const { id: listId } = req.params;
      const workspaceId = req.user.workspaceId || req.body.workspaceId;
      const { enabled } = req.body;
      if (typeof enabled !== 'boolean') throw new HttpErrors.BadRequest('enabled must be a boolean');

      if (enabled) {
        const limitCheck = await listService.checkAutoSyncLimit(workspaceId);
        const binding = await listService.getGoogleSheetBindingByList({ listId, workspaceId });

        if (!binding?.autoSyncEnabled && !limitCheck.canEnable) {
          throw new HttpErrors.BadRequest(`Auto Sync limit reached. Your plan allows ${limitCheck.limit} auto-sync sheet(s). Currently using ${limitCheck.currentCount}.`);
        }
      }

      const binding = await listService.setGoogleSheetAutoSyncByList({ listId, workspaceId, enabled });

      logger.info('Google Sheet auto sync updated', {
        listId,
        enabled,
      });

      res.status(200).json({ success: true, data: binding });
    }
  );
}

export async function getAutoSyncLimitInfo(req, res) {
  const {query , user } = req
const {listId }= query;
  let workspaceId = user?.workspaceId || query.workspaceId;
  return Sentry.startSpan(
    {
      op: 'lists.controller.getAutoSyncLimitInfo',
      name: 'Get Auto Sync Limit Info',
      attributes: {
        workspaceId:workspaceId,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'get-auto-sync-limit');


      if (!workspaceId && listId) {
        const binding = await listService.getGoogleSheetBindingByList({ listId });
        if (binding?.workspaceId) {
          workspaceId = binding.workspaceId;
        } else {
          const list = await listService.getListById(listId);
          if (list?.workspaceId) {
            workspaceId = list.workspaceId;
          }
        }
      }

      const limitInfo = await listService.checkAutoSyncLimit(workspaceId);
      const {limit , currentCount} = {limitInfo}
      logger.info('Retrieved auto sync limit info', {
        workspaceId,
        limit,
        currentCount,
      });

      res.status(200).json({ success: true, data: limitInfo });
    }
  );
}

export async function manualRefreshGoogleSheet(req, res) {
  const { params, body, query, user } = req;
  const { id: listId } = params;
  let workspaceId = user?.workspaceId || body.workspaceId || query.workspaceId;
  return Sentry.startSpan(
    {
      op: 'lists.controller.manualRefreshGoogleSheet',
      name: 'Manual Refresh Google Sheet',
      attributes: {
        listId: params.id,
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'manual-refresh-sheet');


      // Get the binding first to retrieve workspaceId if not provided
      const binding = await listService.getGoogleSheetBindingByList({ listId, workspaceId });

      if (!binding) {
        throw new HttpErrors.NotFound('Google Sheet binding not found for this list');
      }

      // Use workspaceId from binding if not provided
      if (!workspaceId) {
        workspaceId = binding.workspaceId;
      }

      // Check rate limiting
      const cooldownKey = `${workspaceId}-${listId}`;
      const lastRefresh = refreshCooldowns.get(cooldownKey);
      const now = Date.now();

      if (lastRefresh) {
        const timeSinceLastRefresh = now - lastRefresh;
        if (timeSinceLastRefresh < REFRESH_COOLDOWN_MS) {
          const remainingSeconds = Math.ceil((REFRESH_COOLDOWN_MS - timeSinceLastRefresh) / 1000);
          const remainingMinutes = Math.floor(remainingSeconds / 60);
          const remainingSecsDisplay = remainingSeconds % 60;

          return res.status(429).json({
            success: false,
            error: 'Too Many Requests',
            message: remainingMinutes > 0
              ? `Please wait ${remainingMinutes} minute(s) and ${remainingSecsDisplay} second(s) before refreshing again.`
              : `Please wait ${remainingSeconds} second(s) before refreshing again.`,
            remainingSeconds,
            nextRefreshAvailableAt: new Date(lastRefresh + REFRESH_COOLDOWN_MS).toISOString(),
            canRefreshAt: lastRefresh + REFRESH_COOLDOWN_MS
          });
        }
      }

      // Set cooldown before starting sync
      refreshCooldowns.set(cooldownKey, now);

      // Clean up old cooldown entries (older than 10 minutes)
      for (const [key, timestamp] of refreshCooldowns.entries()) {
        if (now - timestamp > REFRESH_COOLDOWN_MS * 2) {
          refreshCooldowns.delete(key);
        }
      }

      // Trigger the sync immediately
      const syncResult = await syncListFromBinding(binding._id);

      // Get updated leads to return to frontend
      const updatedLeads = await listService.getLeadsFromList(listId, { offset: 0, limit: 25 });

      logger.info('Google Sheet refreshed successfully', {
        listId,
        inserted: syncResult.inserted || 0,
        modified: syncResult.modified || 0,
      });

      res.status(200).json({
        success: true,
        message: 'Google Sheet refreshed successfully',
        data: {
          inserted: syncResult.inserted || 0,
          modified: syncResult.modified || 0,
          totalSynced: (syncResult.inserted || 0) + (syncResult.modified || 0),
          leads: updatedLeads,
          binding,
          nextRefreshAvailableAt: new Date(now + REFRESH_COOLDOWN_MS).toISOString(),
          canRefreshAt: now + REFRESH_COOLDOWN_MS,
          cooldownSeconds: REFRESH_COOLDOWN_MS / 1000
        }
      });
    }
  );
}


export async function downloadMasterListByAlignment(req, res) {
  return Sentry.startSpan(
    {
      op: 'lists.controller.downloadMasterListByAlignment',
      name: 'Download Master List by Alignment',
      attributes: {
        alignment: req.params.alignment,
        userId: req.user._id?.toString(),
        workspaceId: req.workspace._id?.toString(),
      },
    },
    async () => {
      setTag('module', 'lists');
      setTag('operation', 'download-master-list-by-alignment');

      const { alignment } = req.params;
      const { workspace } = req;
      const workspaceId = workspace._id?.toString();
      const result = await listService.downloadMasterListByAlignment(alignment, workspaceId);

      // Convert JSON data to CSV format
      const csvData = convertToCSV(result);

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="master_list_${alignment}_${Date.now()}.csv"`);

      logger.info('Master list downloaded by alignment', {
        alignment,
        userId: req.user._id?.toString(),
        workspaceId,
      });

      res.send(csvData);
    }
  );
}
