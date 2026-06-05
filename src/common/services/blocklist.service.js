import GlobalBlocklist from "../../warmup/models/global-blocklist.model.js";
import WarmupBlocklist from "../../warmup/models/warmup-blocklist.model.js";
import blocklistImportType from "../../warmup/enum/blocklist-import-type.enum.js";

const DUPLICATE_CHECK_QUERY_BATCH_SIZE = 5000;

export function normalizeDomain(domain) {
	if (!domain || typeof domain !== 'string') {
		return domain;
	}
	// Convert to lowercase and remove www. prefix
	const normalized = domain.toLowerCase().trim();
	return normalized.startsWith('www.') ? normalized.substring(4) : normalized;
}

export async function makeBlocklistDocs({ items = [], link, type, listType, createdBy, workspaceId }) {
	const docs = []
	for (let item of items) {
		let value = listType === 'domain' ? item.domain : item.email;
		// Normalize domain to root domain (remove www prefix and lowercase)
		if (listType === 'domain' && value) {
			value = normalizeDomain(value);
		}
		const doc = {
			[listType]: value || item,
			type: blocklistImportType[type],
			listType: listType,
			createdBy,
      workspaceId
		}
		if (link)
			doc.link = link;
		docs.push(doc);
	}
	return docs;
}

export async function duplicateCheck(data, user) {
  const { checkDuplicates, stats, listType, workspaceId } = data;
  const itemKey = listType;
  const items = Array.isArray(data.blockData) ? data.blockData : [];
  const normalizeForComparison = (value) => listType === 'domain' ? normalizeDomain(value) : value;
  let filteredItems = items;
  let existingValues = new Set();

  if (checkDuplicates) {
    const uniqueLookupValues = Array.from(
      new Set(
        items
          .map((item) => normalizeForComparison(item?.[itemKey]))
          .filter(Boolean)
      )
    );

    const model = workspaceId ? WarmupBlocklist : GlobalBlocklist;
    const query = {
      listType: listType,
      [itemKey]: { $in: uniqueLookupValues }
    };

    if (workspaceId) {
      query.workspaceId = workspaceId;
    }

    if (uniqueLookupValues.length) {
      const existingRecords = [];

      for (let index = 0; index < uniqueLookupValues.length; index += DUPLICATE_CHECK_QUERY_BATCH_SIZE) {
        const lookupChunk = uniqueLookupValues.slice(index, index + DUPLICATE_CHECK_QUERY_BATCH_SIZE);
        const existingChunk = await model
          .find({
            ...query,
            [itemKey]: { $in: lookupChunk }
          })
          .select({ [itemKey]: 1, _id: 0 })
          .lean();

        existingRecords.push(...existingChunk);
      }

      existingValues = new Set(
        existingRecords
          .map((record) => normalizeForComparison(record?.[itemKey]))
          .filter(Boolean)
      );
    }

    if (existingValues.size) {
      filteredItems = items.filter(
        (item) => !existingValues.has(normalizeForComparison(item?.[itemKey]))
      );
    }
  }

  const uniqueItemsSet = new Set(filteredItems.map((item) => normalizeForComparison(item?.[itemKey])));
  const itemsNotInSecondArray = items.filter(
    (item) => !uniqueItemsSet.has(normalizeForComparison(item?.[itemKey]))
  );
  const itemCampaignCount = new Set(
    itemsNotInSecondArray.map((item) => normalizeForComparison(item?.[itemKey]))
  ).size;
  
  const duplicateCounts = items.reduce((counts, item) => {
      const value = normalizeForComparison(item?.[itemKey]);
      counts[value] = (counts[value] || 0) + 1;
      return counts;
    }, {});
  const duplicateItemsCount = Object.values(duplicateCounts).filter((count) => count >= 2).length;

  const itemRegex = listType === "email"
    ? /^[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,4}$/
    : /^(?!:\/\/)([a-zA-Z0-9-_]+\.)*[a-zA-Z0-9][a-zA-Z0-9-_]+\.[a-zA-Z]{2,11}?$/;

  let leads = filteredItems.filter((lead) => itemRegex.test(lead?.[itemKey]));
  const invalidItems = filteredItems.filter((lead) => !itemRegex.test(lead?.[itemKey]));
  
  if (listType === 'domain') {
    leads = Array.from(new Map(leads.map((lead) => [normalizeDomain(lead[itemKey]), lead])).values());
  } else {
    leads = Array.from(new Map(leads.map((lead) => [lead[itemKey], lead])).values());
  }
  
  const uploadedCount = leads.length;
  return { itemCampaignCount, duplicateItemsCount, uploadedCount, leads, invalidCount: invalidItems?.length };
}
