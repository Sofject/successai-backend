import * as smtpConnectionService from "./service.js";

export async function getSmtpAccounts(req, res) {
  const response = await smtpConnectionService.getPartnerEmails(req.user);  
  res
    .status(response.status)
    .send({
      message: response.message,
      success: response.success,
      data: response.data,
    });
}

export async function addSmtpAccount(req, res) {
  const response = await smtpConnectionService.addSmtpAccount(req.body, req.user);
  res
    .status(response.status)
    .send({
      message: response?.message,
      success: response?.success,
      data: response?.data,
    });
}