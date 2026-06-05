import moment from "moment";

/**
 * Calculates the credit reset value based on plan and addon limits.
 * 
 * @param {Object} params - Function parameters.
 * @param {number} [params.planLimit=0] - The plan's credit limit MAX of plan subscription limit.
 * @param {number} [params.addonLimit=0] - The addon's credit limit MAX of all addons.
 * @param {number} [params.remainingCredit=0] - The remaining credit available.
 * @param {number} [params.resetValue=0] - value which needs to reset.
 * @returns {number} - The calculated credit reset value.
 * @throws {Error} - Throws an error if resetType is invalid.
 */


export function calculateCreditResetValue({
  planLimit = 0,
  addonLimit = 0,
  remainingCredit = 0,
  resetValue = 0
}) {
  const ceilingValue = planLimit + addonLimit;
  return Math.min(ceilingValue, resetValue + remainingCredit);
}

export function findAddonLimit(addons, key) {
  const now = moment().startOf('day');
	return addons
		.filter(
			(addon) =>
				addon.name === key &&
				addon.planType === 'year' &&
				moment(addon.expiresAt).endOf('day').isAfter(now)
		)
		.reduce((sum, addon) => sum + addon.quantity, 0)
}
