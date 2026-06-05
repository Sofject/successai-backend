import * as listApiService from './listApi.service.js';
import rollbar from '../../common/utils/rollbar.js';
import { CreateErrorResponse, CreateSuccessResponse } from "../responseHelper.js";

/**
 * Create a people list
 */
export async function createPeopleList(req, res) {
  try {
    const { name } = req.body;
    const { workspace, user } = req;
    const result = await listApiService.createListApi(name, 'people', workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('People list created successfully', result.list),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error creating people list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Create a company list
 */
export async function createCompanyList(req, res) {
  try {
    const { name } = req.body;
    const { workspace, user } = req;
    const result = await listApiService.createListApi(name, 'company', workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Company list created successfully', result.list),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error creating company list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Delete a people list
 */
export async function deletePeopleList(req, res) {
  try {
    const { listId } = req.body;
    const { workspace, user } = req;
    const result = await listApiService.deleteListApi(listId, workspace, user, 'people');

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('People list deleted successfully', { deletedCount: result.deletedCount }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error deleting people list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Delete a company list
 */
export async function deleteCompanyList(req, res) {
  try {
    const { listId } = req.body;
    const { workspace, user } = req;
    const result = await listApiService.deleteListApi(listId, workspace, user, 'company');

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Company list deleted successfully', { deletedCount: result.deletedCount }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error deleting company list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Get list details
 */
export async function getListDetails(req, res) {
  try {
    const { listId } = req.query;
    const { workspace, user } = req;
    const result = await listApiService.getListDetails(listId, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('List details fetched successfully', result.list),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error getting list details', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Get all lists
 */
export async function getAllLists(req, res) {
  try {
    const { alignment, search = '', skip = 0, limit = 50 } = req.query;
    const { workspace, user } = req;
    const result = await listApiService.getListsPaginatedApi(
      workspace,
      user,
      alignment,
      search,
      parseInt(skip),
      parseInt(limit)
    );

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('All lists fetched successfully', {
          lists: result.lists,
          pagination: result.pagination
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error getting all lists', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Add leads to a list
 */
export async function addLeadsToList(req, res) {
  try {
    const { listId, contacts, skipDuplicates = true } = req.body;
    const { workspace, user } = req;
    const result = await listApiService.addContactsToList(listId, contacts, workspace, user, skipDuplicates);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Leads added to list successfully', {
          added: result.added,
          duplicates: result.duplicates,
          total: result.total
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error adding leads to list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Add companies to a list
 */
export async function addCompaniesToList(req, res) {
  try {
    const { listId, contacts, skipDuplicates = true } = req.body;
    const { workspace, user } = req;

    const result = await listApiService.addContactsToList(listId, contacts, workspace, user, skipDuplicates);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Companies added to list successfully', {
          added: result.added,
          duplicates: result.duplicates,
          total: result.total
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error adding companies to list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Remove leads from a list
 */
export async function removeLeadsFromList(req, res) {
  try {
    const { listId, contactIds } = req.body;
    const { workspace, user } = req;

    const result = await listApiService.removeContactsFromList(listId, contactIds, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Leads removed from list successfully', {
          removed: result.removed,
          remaining: result.remaining
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error removing leads from list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Remove companies from a list
 */
export async function removeCompaniesFromList(req, res) {
  try {
    const { listId, contactIds } = req.body;
    const { workspace, user } = req;

    const result = await listApiService.removeContactsFromList(listId, contactIds, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Companies removed from list successfully', {
          removed: result.removed,
          remaining: result.remaining
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error removing companies from list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Get leads from a people list
 */
export async function getLeadsFromList(req, res) {
  try {
    const { listId, offset, limit, search } = req.query;
    const { workspace, user } = req;

    const options = {
      offset: offset ? parseInt(offset) : 0,
      limit: limit ? parseInt(limit) : 50,
      search: search || ''
    };

    const result = await listApiService.getLeadsFromListApi(listId, options, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Leads fetched from list successfully', {
          contacts: result.contacts,
          pagination: result.pagination
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error getting leads from list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Get companies from a company list
 */
export async function getCompaniesFromList(req, res) {
  try {
    const { listId, offset, limit, search } = req.query;
    const { workspace, user } = req;

    const options = {
      offset: offset ? parseInt(offset) : 0,
      limit: limit ? parseInt(limit) : 50,
      search: search || ''
    };

    const result = await listApiService.getLeadsFromListApi(listId, options, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('Companies fetched from list successfully', {
          contacts: result.contacts,
          pagination: result.pagination
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error getting companies from list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Send leads from list to campaign
 */
export async function sendListToCampaign(req, res) {
  try {
    const {
      listId,
      campaignId,
      skipDuplicates,
      bounceCheck,
      offset,
      limit,
      start,
      end,
      search,
      queryHash
    } = req.body;

    const { workspace, user } = req;

    const options = {
      skipDuplicates,
      bounceCheck,
      offset,
      limit,
      start,
      end,
      search,
      queryHash
    };

    const result = await listApiService.sendListToCampaign(listId, campaignId, options, workspace, user);

    if (result.status === 'success') {
      return res.status(200).json(
        CreateSuccessResponse('List sent to campaign successfully'),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error sending list to campaign', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Export list
 */
export async function exportList(req, res) {
  try {
    const { listId, format = 'json', offset, limit, start, end } = req.query;
    const { workspace, user } = req;

    const range = {
      ...(offset && { offset: parseInt(offset) }),
      ...(limit && { limit: parseInt(limit) }),
      ...(start && { start: parseInt(start) }),
      ...(end && { end: parseInt(end) })
    };

    const result = await listApiService.exportList(listId, format, range, workspace, user);

    if (result.status === 'success') {
      if (format === 'csv') {
        // Convert to CSV format
        const csvData = convertToCSV(result.data);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="list_${listId}_${Date.now()}.csv"`);
        return res.send(csvData);
      }
      return res.status(200).json(
        CreateSuccessResponse('List exported successfully', {
          data: result.data,
          metadata: result.metadata
        }),
      );
    } else {
      return res
        .status(400)
        .json(CreateErrorResponse(result.message));
    }
  } catch (error) {
    rollbar.error('Error exporting list', error);
    return res
      .status(500)
      .json(CreateErrorResponse('Internal server error'));
  }
}

/**
 * Helper function to convert JSON to CSV
 */
function convertToCSV(data) {
  if (!data || data.length === 0) return '';

  // Get all unique keys from all objects
  const allKeys = new Set();
  data.forEach(row => {
    Object.keys(row).forEach(key => {
      // Skip nested objects for now, or flatten them
      if (typeof row[key] !== 'object' || row[key] === null) {
        allKeys.add(key);
      }
    });
  });

  const headers = Array.from(allKeys);
  const csvRows = [
    headers.join(','),
    ...data.map(row =>
      headers.map(header => {
        const value = row[header];
        // Handle nested objects by stringifying them
        const processedValue =
          typeof value === 'object' && value !== null
            ? JSON.stringify(value).replace(/"/g, '""')
            : String(value || '');

        return processedValue.includes(',') || processedValue.includes('"') || processedValue.includes('\n')
          ? `"${processedValue.replace(/"/g, '""')}"`
          : processedValue;
      }).join(',')
    )
  ];

  return csvRows.join('\n');
}