import HttpErrors from 'http-errors';
import Account from '../../account/models/account.model.js';
import Provider from '../../account/enum/provider.enum.js';
import * as googleService from '../../common/services/google.service.js';
import List from '../../lists/models/list.model.js';
import BatchCsvData from '../../leads/csvData.model.js';
import ComapnyBatchCsvData from '../../leads/companyCsvData.model.js';
import GoogleSheetBinding from '../../lists/models/list-google-sheet-binding.model.js';

async function tryGetWorkspaceGoogleRefreshToken(workspaceId) {
	const account = await Account.findOne({ workspaceId, provider: Provider.Google_OAuth }).sort({ createdAt: 1 });
	return account?.googleRefreshToken || null;
}

function getSheetsApiKey() {
	return (
		process.env.GOOGLE_SHEETS_API_KEY ||
		process.env.GOOGLE_SHEET_API_KEY ||
		process.env.REACT_APP_GOOGLE_SHEET_API_KEY ||
		null
	);
}

export async function startWatchForBinding(bindingId, webhookAddress) {
	const binding = await GoogleSheetBinding.findById(bindingId);
	if (!binding) throw new HttpErrors.NotFound('Google Sheet binding not found');

	const refreshToken = await tryGetWorkspaceGoogleRefreshToken(binding.workspaceId);
	if (!refreshToken) {
		if (binding.driveChannelId || binding.driveResourceId || binding.driveExpiration) {
			binding.driveChannelId = null;
			binding.driveResourceId = null;
			binding.driveExpiration = null;
			await binding.save();
		}
		return binding;
	}

	const watchResponse = await googleService.watchSpreadsheet({
		spreadsheetId: binding.spreadsheetId,
		refreshToken,
		webhookAddress
	});

	binding.driveChannelId = watchResponse.channelId;
	binding.driveResourceId = watchResponse.resourceId;
	binding.driveExpiration = watchResponse.expiration || null;
	await binding.save();

	return binding;
}

export async function stopWatchForBinding(bindingId, { deleteBinding = false } = {}) {
	const binding = await GoogleSheetBinding.findById(bindingId);
	if (!binding) return null;

	const { driveChannelId, driveResourceId } = binding;
	const refreshToken = await tryGetWorkspaceGoogleRefreshToken(binding.workspaceId);

	if (driveChannelId && driveResourceId && refreshToken) {
		try {
			await googleService.stopSpreadsheetWatch({
				channelId: driveChannelId,
				resourceId: driveResourceId,
				refreshToken
			});
		} catch (error) {
			// best effort: still clear local state to avoid stale bindings
		}
	}

	if (deleteBinding) {
		await GoogleSheetBinding.deleteOne({ _id: binding._id });
		return null;
	}

	binding.driveChannelId = null;
	binding.driveResourceId = null;
	binding.driveExpiration = null;
	await binding.save();
	return binding;
}

export async function stopWatchForList(listId, { deleteBinding = false } = {}) {
	const binding = await GoogleSheetBinding.findOne({ list: listId });
	if (!binding) return null;
	return stopWatchForBinding(binding._id, { deleteBinding });
}

function normalizeSheetRows(values) {
	if (!values || !values.length) return { columns: [], rows: [] };
	const [header, ...rows] = values;
	const columns = header.map((c) => String(c || '').trim());
	const normalizedRows = rows.map((row) => {
		const obj = {};
		for (let i = 0; i < columns.length; i += 1) {
			obj[columns[i]] = row[i] !== undefined && row[i] !== null ? String(row[i]) : '';
		}
		return obj;
	});
	return { columns, rows: normalizedRows };
}

function buildPersonPayload(row, workspaceId, listId) {
	const columnsLower = Object.keys(row).reduce((acc, key) => {
		acc[key.toLowerCase()] = key;
		return acc;
	}, {});

	const emailKey = columnsLower.email;
	const firstNameKey = columnsLower.first_name || columnsLower.firstname || columnsLower['first name'];
	const lastNameKey = columnsLower.last_name || columnsLower.lastname || columnsLower['last name'];
	const companyKey = columnsLower.company || columnsLower['organization.name'] || columnsLower.organization;
	const titleKey = columnsLower.title || columnsLower.position || columnsLower.role;

	const email = emailKey ? row[emailKey] : '';
	if (!email) return null;

	const data = {
		email,
		first_name: firstNameKey ? row[firstNameKey] : '',
		last_name: lastNameKey ? row[lastNameKey] : '',
		title: titleKey ? row[titleKey] : '',
		organization: {
			name: companyKey ? row[companyKey] : ''
		}
	};

	return {
		list: listId,
		workspaceId,
		data
	};
}

function buildCompanyPayload(row, workspaceId, listId) {
	const columnsLower = Object.keys(row).reduce((acc, key) => {
		acc[key.toLowerCase()] = key;
		return acc;
	}, {});

	const domainKey = columnsLower.domain;
	const nameKey = columnsLower.name || columnsLower.company;
	const websiteKey = columnsLower.website;
	const industryKey = columnsLower.industry;
	const locationKey = columnsLower.location || columnsLower.city;

	const domain = domainKey ? row[domainKey] : '';
	if (!domain) return null;

	const data = {
		domain,
		name: nameKey ? row[nameKey] : '',
		website: websiteKey ? row[websiteKey] : '',
		industry: industryKey ? row[industryKey] : '',
		location: locationKey ? row[locationKey] : ''
	};

	return {
		list: listId,
		workspaceId,
		data
	};
}

export async function syncListFromBinding(bindingId) {
	const binding = await GoogleSheetBinding.findById(bindingId);
	if (!binding) throw new HttpErrors.NotFound('Google Sheet binding not found');

	const list = await List.findById(binding.list);
	if (!list) throw new HttpErrors.NotFound('List not found');

	const range = binding.range || 'A1:ZZ';

	const refreshToken = await tryGetWorkspaceGoogleRefreshToken(binding.workspaceId);

	let values;
	if (refreshToken) {
		values = await googleService.getSpreadsheetValues({
			spreadsheetId: binding.spreadsheetId,
			range,
			refreshToken
		});
	} else {
		const apiKey = getSheetsApiKey();
		if (!apiKey) {
			throw new HttpErrors.BadRequest(
				'GOOGLE_SHEETS_API_KEY is not configured (required for public-sheet sync without OAuth)'
			);
		}
		values = await googleService.getSpreadsheetValuesApiKey({
			spreadsheetId: binding.spreadsheetId,
			range,
			apiKey
		});
	}

	const { rows } = normalizeSheetRows(values);
	if (!rows.length) {
		binding.lastSyncedAt = new Date();
		await binding.save();
		return { inserted: 0, modified: 0 };
	}

	const isCompany = binding.isCompanyList === true;
	const DataModel = isCompany ? ComapnyBatchCsvData : BatchCsvData;

	const bulkOps = [];

	for (const row of rows) {
		const payload = isCompany
			? buildCompanyPayload(row, list.workspaceId, list._id)
			: buildPersonPayload(row, list.workspaceId, list._id);

		if (!payload) continue;

		const uniqueField = isCompany ? 'data.domain' : 'data.email';
		const uniqueValue = isCompany ? payload.data.domain : payload.data.email;

		bulkOps.push({
			updateOne: {
				filter: {
					list: list._id,
					[uniqueField]: uniqueValue
				},
				update: {
					$set: payload
				},
				upsert: true
			}
		});
	}

	if (!bulkOps.length) {
		binding.lastSyncedAt = new Date();
		await binding.save();
		return { inserted: 0, modified: 0 };
	}

	const result = await DataModel.bulkWrite(bulkOps, { ordered: false });

	binding.lastSyncedAt = new Date();
	await binding.save();

	return {
		inserted: result.upsertedCount || 0,
		modified: result.modifiedCount || 0
	};
}

let pollingInProgress = false;

export async function pollGoogleSheetBindingsOnce({ limit = 25 } = {}) {
	if (pollingInProgress) return;
	pollingInProgress = true;
	try {
		const now = new Date();
		const autoSyncQuery = {
			$or: [{ autoSyncEnabled: { $exists: false } }, { autoSyncEnabled: true }]
		};
		const dueQuery = {
			$or: [
				{ driveChannelId: { $in: [null, ''] } },
				{ driveExpiration: { $ne: null, $lte: now } }
			]
		};

		const query = { $and: [autoSyncQuery, dueQuery] };

		const divisorRaw = process.env.GOOGLE_SHEET_POLLING_DIVISOR;
		const divisor = Number(divisorRaw);
		let effectiveLimit = limit;

		if (Number.isFinite(divisor) && divisor > 1) {
			const dueCount = await GoogleSheetBinding.countDocuments(query);
			effectiveLimit = Math.max(1, Math.ceil(dueCount / divisor));
			if (Number.isFinite(limit) && limit > 0) {
				effectiveLimit = Math.min(effectiveLimit, limit);
			}
		}

		const bindings = await GoogleSheetBinding.find(query)
			.sort({ updatedAt: -1 })
			.limit(effectiveLimit);

		if (!bindings.length) return;

		for (const binding of bindings) {
			try {
				await syncListFromBinding(binding._id);
			} catch (error) {
				// ignore per-binding errors so the poller continues
			}
		}
	} finally {
		pollingInProgress = false;
	}
}

export async function handleDriveNotification({ channelId, resourceId }) {
	const binding = await GoogleSheetBinding.findOne({
		driveChannelId: channelId,
		driveResourceId: resourceId
	});

	if (!binding) return;
	if (binding.autoSyncEnabled === false) return;

	await syncListFromBinding(binding._id);
}
