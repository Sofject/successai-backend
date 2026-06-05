import List from '../../lists/models/list.model.js';
import BatchCsvData from '../../leads/csvData.model.js';
import ComapnyBatchCsvData from '../../leads/companyCsvData.model.js';
import Campaign from '../../campaigns/models/campaign.model.js';
import * as listService from '../../lists/list.service.js';
import mongoose from 'mongoose';

/**
 * Create a new list (people or company)
 */
export async function createListApi(name, listType, workspace, user) {
  try {
    // Check for duplicate list name in workspace
    const existingList = await List.findOne({
      name: { $regex: new RegExp(`^${name}$`, 'i') },
      workspaceId: workspace._id,
      createdBy: user._id
    });

    if (existingList) {
      return { status: 'fail', message: 'A list with this name already exists in your workspace' };
    }

    const isCompanyList = listType === 'company';

    const list = await List.create({
      name,
      createdBy: user._id,
      workspaceId: workspace._id,
      isCompanyList,
      masterLists: false
    });

    return {
      status: 'success',
      list: {
        listId: list._id,
        name: list.name,
        listType: isCompanyList ? 'company' : 'people',
        createdAt: list.createdAt
      }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Delete a list
 */
export async function deleteListApi(listId, workspace, user, listType) {
  try {
    const workspaceId = workspace._id;

    // Find and validate list
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    // Prevent deletion of master lists
    if (list.masterLists) {
      return { status: 'fail', message: 'Cannot delete a master list' };
    }

    // Validate list type matches
    const isCompanyList = listType === 'company';
    if (list.isCompanyList !== isCompanyList) {
      return {
        status: 'fail',
        message: `This is a ${list.isCompanyList ? 'company' : 'people'} list, not a ${listType} list`
      };
    }

    // Soft delete all records in the list
    const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;
    const deleteResult = await DataModel.updateMany(
      { list: listId },
      { $set: { deleted: true } }
    );

    // Delete the list
    await List.findByIdAndDelete(listId);

    // Create list log
    await listService.createListLog({
      listId,
      workspaceId,
      listName: list.name,
      leadsLength: deleteResult.modifiedCount,
      logMessage: `'${list.name}' list is deleted.`,
      useBounce: false
    });

    return {
      status: 'success',
      message: `List '${list.name}' deleted successfully`,
      deletedCount: deleteResult.modifiedCount
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Get list details
 */
export async function getListDetails(listId, workspace, user) {
  try {
    const workspaceId = workspace._id;

    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    return {
      status: 'success',
      list: {
        listId: list._id,
        name: list.name,
        listType: list.isCompanyList ? 'company' : 'people',
        count: list.isCompanyList ? list.companyCount : list.leadCount,
        createdAt: list.createdAt,
        updatedAt: list.updatedAt,
        isMasterList: list.masterLists || false
      }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Get all lists with pagination
 */
export async function getListsPaginatedApi(workspace, user, alignment, search, skip, limit) {
  try {
    const workspaceId = workspace._id;

    // Map alignment to proper case for service
    const alignmentParam = alignment === 'people' ? 'People' : alignment === 'companies' ? 'Companies' : undefined;

    const result = await listService.getListsPaginated({
      search,
      offset: skip,
      limit,
      workspaceId,
      masterList: 'false',
      alignment: alignmentParam
    });

    // Transform the response
    const lists = result.docs.map(list => ({
      listId: list._id,
      name: list.name,
      listType: list.isCompanyList ? 'company' : 'people',
      count: list.isCompanyList ? list.companyCount : list.leadCount,
      createdAt: list.createdAt,
      updatedAt: list.updatedAt
    }));

    return {
      status: 'success',
      lists,
      pagination: {
        total: result.totalDocs,
        limit: result.limit,
        skip: result.offset || 0,
        page: result.page,
        totalPages: result.totalPages,
        hasMore: result.hasNextPage
      }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Add contacts to a list
 */
export async function addContactsToList(listId, contacts, workspace, user, skipDuplicates) {
  try {
    const workspaceId = workspace._id;

    // Verify list exists and belongs to workspace
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    const isCompanyList = list.isCompanyList;
    const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;

    // Check current count
    const currentCount = await DataModel.countDocuments({
      list: listId,
      deleted: { $ne: true }
    });

    if (currentCount + contacts.length > 10000) {
      return {
        status: 'fail',
        message: `Cannot add ${contacts.length} more contacts. The list already contains ${currentCount} contacts, and the total cannot exceed 10,000.`
      };
    }

    let duplicateCount = 0;
    let addedCount = 0;

    // Filter out duplicates if needed
    let contactsToAdd = contacts;
    if (skipDuplicates) {
      // For people lists, check by email; for company lists, check by domain/name
      if (isCompanyList) {
        const existingDomains = await DataModel.find(
          {
            list: listId,
            $or: [
              { 'data.domain': { $in: contacts.map(c => c.domain).filter(Boolean) } },
              { 'data.name': { $in: contacts.map(c => c.name).filter(Boolean) } }
            ],
            deleted: { $ne: true }
          },
          { 'data.domain': 1, 'data.name': 1 }
        ).lean();

        const existingSet = new Set([
          ...existingDomains.map(d => d.data?.domain).filter(Boolean),
          ...existingDomains.map(d => d.data?.name?.toLowerCase()).filter(Boolean)
        ]);

        contactsToAdd = contacts.filter(contact => {
          const isDuplicate =
            (contact.domain && existingSet.has(contact.domain)) ||
            (contact.name && existingSet.has(contact.name.toLowerCase()));
          if (isDuplicate) duplicateCount++;
          return !isDuplicate;
        });
      } else {
        const emails = contacts.map(c => c.email).filter(Boolean);
        const existingEmails = await DataModel.find(
          {
            list: listId,
            'data.email': { $in: emails },
            deleted: { $ne: true }
          },
          { 'data.email': 1 }
        ).lean();

        const existingEmailSet = new Set(existingEmails.map(e => e.data?.email).filter(Boolean));

        contactsToAdd = contacts.filter(contact => {
          const isDuplicate = contact.email && existingEmailSet.has(contact.email);
          if (isDuplicate) duplicateCount++;
          return !isDuplicate;
        });
      }
    }

    if (contactsToAdd.length === 0) {
      return {
        status: 'success',
        message: 'No new contacts to add (all are duplicates)',
        added: 0,
        duplicates: duplicateCount,
        total: currentCount
      };
    }

    // Prepare bulk operations
    const bulkOps = contactsToAdd.map(contact => ({
      insertOne: {
        document: {
          workspaceId,
          batchId: listId.toString(),
          csvId: listId,
          list: listId,
          data: contact,
          deleted: false,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      }
    }));

    // Insert contacts
    const result = await DataModel.bulkWrite(bulkOps, { ordered: false });
    addedCount = result.insertedCount || 0;

    // Update list count
    const countField = isCompanyList ? 'companyCount' : 'leadCount';
    await List.findByIdAndUpdate(listId, {
      $inc: { [countField]: addedCount }
    });

    // Create list log
    await listService.createListLog({
      listId,
      workspaceId,
      listName: list.name,
      leadsLength: addedCount,
      logMessage: `${addedCount} ${isCompanyList ? 'companies' : 'leads'} added to list '${list.name}'.`,
      useBounce: false
    });

    return {
      status: 'success',
      message: `${addedCount} contacts added successfully`,
      added: addedCount,
      duplicates: duplicateCount,
      total: currentCount + addedCount
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Remove contacts from a list
 */
export async function removeContactsFromList(listId, contactIds, workspace, user) {
  try {
    const workspaceId = workspace._id;

    // Verify list exists and belongs to workspace
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    const isCompanyList = list.isCompanyList;
    const DataModel = isCompanyList ? ComapnyBatchCsvData : BatchCsvData;

    // Soft delete the contacts
    const result = await DataModel.updateMany(
      {
        list: listId,
        _id: { $in: contactIds.map(id => new mongoose.Types.ObjectId(id)) }
      },
      { $set: { deleted: true } }
    );

    const removedCount = result.modifiedCount;

    // Update list count
    if (removedCount > 0) {
      const countField = isCompanyList ? 'companyCount' : 'leadCount';
      await List.findByIdAndUpdate(listId, {
        $inc: { [countField]: -removedCount }
      });
    }

    // Get updated count
    const remainingCount = await DataModel.countDocuments({
      list: listId,
      deleted: { $ne: true }
    });

    // Create list log
    if (removedCount > 0) {
      await listService.createListLog({
        listId,
        workspaceId,
        listName: list.name,
        leadsLength: removedCount,
        logMessage: `${removedCount} ${isCompanyList ? 'companies' : 'leads'} removed from list '${list.name}'.`,
        useBounce: false
      });
    }

    return {
      status: 'success',
      message: `${removedCount} contacts removed successfully`,
      removed: removedCount,
      remaining: remainingCount
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Send leads from list to campaign
 */
export async function sendListToCampaign(listId, campaignId, options, workspace, user) {
  try {
    const workspaceId = workspace._id;

    // Verify list belongs to workspace
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    // Verify campaign belongs to workspace
    const campaign = await Campaign.findOne({ _id: campaignId, workspaceId });
    if (!campaign) {
      return { status: 'fail', message: 'Campaign not found or does not belong to your workspace' };
    }

    // Prepare data for addListLeadsToCampaign
    const data = {
      campaignId,
      listId,
      checkDuplicates: options.skipDuplicates !== false,
      bounceCheck: options.bounceCheck !== false,
      workspaceId,
      offset: options.offset || 0,
      limit: options.limit || 1000,
      ...(options.start && { start: options.start }),
      ...(options.end && { end: options.end }),
      ...(options.search && { search: options.search }),
      ...(options.queryHash && { queryHash: options.queryHash })
    };

    // Use existing service
    await listService.addListLeadsToCampaign(data, user._id);

    return {
      status: 'success',
      message: `Contacts from list '${list.name}' are being added to campaign '${campaign.name}'`
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Get leads/companies from list with pagination
 */
export async function getLeadsFromListApi(listId, options, workspace, user) {
  try {
    const workspaceId = workspace._id;

    // Verify list belongs to workspace
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    // Use existing service to get list data with pagination
    const result = await listService.getLeadsFromList(listId, {
      offset: options.offset || 0,
      limit: options.limit || 50,
      search: options.search || ''
    });

    return {
      status: 'success',
      contacts: result.docs,
      pagination: {
        total: result.total,
        offset: result.offset,
        limit: result.limit,
        hasMore: result.hasMore,
        listType: result.listType
      }
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}

/**
 * Export list
 */
export async function exportList(listId, format, range, workspace, user) {
  try {
    const workspaceId = workspace._id;

    // Verify list belongs to workspace
    const list = await List.findOne({ _id: listId, workspaceId });
    if (!list) {
      return { status: 'fail', message: 'List not found or does not belong to your workspace' };
    }

    // Use existing service to get list data
    const result = await listService.getListDownload(listId, range);

    return {
      status: 'success',
      format,
      data: result.data,
      metadata: result.metadata
    };
  } catch (error) {
    return { status: 'fail', message: error.message };
  }
}
