import { processMonthlyCreditsOfWhiteLabelUsers } from '../common/startup/updateWhiteLabelSubUserMonthlyCredits.js'

export const RunManullayCronJob = async (partnerEmailAddress) => {
  await processMonthlyCreditsOfWhiteLabelUsers(partnerEmailAddress)
} 