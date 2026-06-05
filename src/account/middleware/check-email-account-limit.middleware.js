import HttpErrors from 'http-errors';
import WorkspacePlan from "../../billing/models/workspace-plan.model.js";
import * as accountService from "../account.service.js";
import Account from "../models/account.model.js";
import AccountStatus from '../enum/account-status.enum.js';
import WorkSpace from '../../workSpaces/models/workSpace.model.js';
export async function checkEmailAccountLimit(req, res, next) {
  try {
    const accountId = req.body?.id || req.params?.id;
    const testOnly = req?.body?.testOnly;
    if (!accountId) {
      throw new HttpErrors.BadRequest("Account ID is required");
    }

    const account = await accountService.findById(accountId);
    if (!account) {
      throw new HttpErrors.NotFound("Account not found");
    }

    const workspaceId = account?.workspaceId;

    const workspace = await WorkSpace.findById(
      { _id: workspaceId },
      { isEarlyBirdAccessUser: 1, assignedPlan: 1 }
    );

    if (!workspace?.isEarlyBirdAccessUser && !workspace.assignedPlan && !testOnly) {
      const [accountsCount, workspacePlan] = await Promise.all([
        Account.countDocuments({
          workspaceId,
          deleted: false,
          status: AccountStatus.Connected,
        }),
        WorkspacePlan.findOne(
          { workspace: workspaceId },
          { planUsage: 1 }
        )
      ]);

      const emailAccountLimit = workspacePlan?.planUsage?.emailAccountsLimit || 0;
      if (emailAccountLimit > 0 && (accountsCount > emailAccountLimit)) {
        throw new HttpErrors.BadRequest("Email account limit exceeded.");
      }
    }

    next();
  } catch (error) {
    next(error || new HttpErrors.InternalServerError());
  }
}