import { decreaseTotalAccountsForId, deleteAccountFromEmailEngine } from "../../account/account.service.js";
import AccountStatus from "../../account/enum/account-status.enum.js";
import WarmupStatus from "../../account/enum/warmup-status.enum.js";
import Account from "../../account/models/account.model.js";
import Plan from "../../billing/models/plan.model.js";
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import WorkSpace from "../../workSpaces/models/workSpace.model.js"
import fs from 'fs/promises';
import path from 'path';

export async function updateWorkspaceAccounts() {
	// batchHandler(addLimitToAccounts, "update-limit-logs.txt")
	// batchHandler(deleteAccounts, "delete-accounts.txt")
}

async function batchHandler(callService, logFileName = "logs.txt") {
	const logContent = []
	const batchSize = 1000;
	const excludedWorkspaces = await WorkSpace.find(
		{
			$or: [
				{ isEarlyBirdAccessUser: true },
				{ assignedPlan: { $ne: null } }
			],
		},
		{ _id: 1 }
	).then((results) => results.map((res) => res?._id));

	const cursor = WorkspacePlan.find({ workspace: { $nin: excludedWorkspaces } }).cursor();

	let batchCount = 0;
	let batch = [];
	for await (const workspace of cursor) {
		batch.push(workspace);
		if (batch.length >= batchSize) {
			console.info(`Processing batch ${++batchCount} with ${batch.length} workspaces...`);
			await Promise.all(batch.map((workspace) => callService(workspace, logContent)));
			batch = [];
		}
	}

	if (batch.length > 0) {
		console.info(`Processing final batch ${++batchCount} with ${batch.length} workspaces...`);
		await Promise.all(batch.map((workspace) => callService(workspace, logContent)));
	}

	console.log('=========script completed==========');

	try {
		const filePath = path.resolve(logFileName);
		const jsonData = JSON.stringify(logContent);
		await fs.writeFile(filePath, jsonData, 'utf8')
		console.log('Log file successfully saved.');
	} catch (error) {
		console.error('Error saving log file:', error);
	}
}

async function addLimitToAccounts(workspacePlan, logContent) {
	const { workspace: workspaceId, _id } = workspacePlan

	if (!workspaceId) {
		console.error('Workspace ID not provided.')
		return;
	}

	const planId = workspacePlan?.subscription?.sendingWarmup?.planId;
	let maxLimit = 2;

	if (planId) {
		const plan = await Plan.findOne({ priceId: planId }, { 'features.emailAccountsLimit': 1, price: 1 })
		maxLimit = plan?.features?.emailAccountsLimit;
		if (!maxLimit) {
			return;
		}
	}

	await WorkspacePlan.findOneAndUpdate(
		{ _id },
		{ 'planUsage.emailAccountsLimit': maxLimit });

	console.log('Accounts updated for workspace_planId', workspaceId)
	logContent.push({ workspacePlanId: _id, updatedLimit: maxLimit })
}

async function deleteAccounts(workspacePlan, logContent) {
	const { workspace: workspaceId, planUsage } = workspacePlan

	if (!workspaceId) {
		console.error('Workspace ID not provided.')
		return;
	}

	const maxLimit = planUsage?.emailAccountsLimit
	if (!maxLimit) {
		return;
	}

	const accountsCount = await Account.countDocuments({ workspaceId, status: AccountStatus.Connected });
	if (accountsCount <= maxLimit) {
		return;
	}

	const accounts = await Account.find({ workspaceId, status: AccountStatus.Connected })
		.sort({ createdAt: 1 })
		.skip(maxLimit)
		.populate('connectionWith');

	let successfulDeletes = 0;
	let failedDeletes = 0;

	console.log('accounts length is: ', accounts.length);
	for (const account of accounts) {
		const { _id, emailEngineAccountId, connectionWith } = account;
		if (!emailEngineAccountId || !connectionWith) {
			console.warn(
				`Skipping account ${_id} due to missing emailEngineAccountId ${emailEngineAccountId} or connectionWith ${connectionWith}.`,
			);
			failedDeletes++;
			continue;
		}


		try {
			const deletedAccount = await deleteAccountFromEmailEngine(
				emailEngineAccountId,
				connectionWith,
			);
			if (!deletedAccount?.data?.deleted) {
				throw new Error('failed')
			}
		} catch (error) {
			console.error(`Failed to delete account from email engine: ${_id}`);
			failedDeletes++;
			continue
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
		console.info('Account status updated successfully: ', _id);
		successfulDeletes++;
	}

	logContent.push({ workspaceId, accountsLength: accounts.length, successfulDeletes, failedDeletes })
	console.log('\n====================')
	console.info(
		`Workspace ${workspaceId}: ` +
		`${successfulDeletes} deleted, ` +
		`${failedDeletes} failed, ` +
		`out of ${accounts.length} accounts.`,
	);
	console.log('====================\n')
}