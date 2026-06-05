import WorkspacePlan from "../../billing/models/workspace-plan.model.js";

export async function getRateLimits(workspaceId) {
    const userPlan = await WorkspacePlan.findOne({ workspace: workspaceId });
    const { perMin = 20, perHour = 50, perDay = 100 } = userPlan?.apiRateLimit?.limits || {};
    return ({ perMin, perHour, perDay });
}