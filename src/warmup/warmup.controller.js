import * as warmupService from './warmup.service.js';
import HttpErrors from 'http-errors';
import { normalizeDomain } from '../common/services/blocklist.service.js';
import * as adminService from '../admin/admin.service.js';
import * as blocklistService from '../common/services/blocklist.service.js';

function getWorkspaceId(req) {
  if (!req.workspace?._id) throw new HttpErrors.Unauthorized('Workspace not found in request');
  return req.workspace._id;
}

export async function warmup(req, res) {
  const total = await warmupService.startWarmup();
  res.send({ total });
}
//TESTBYPS
// export async function sendmail(req, res) {
//   const sender = {
//     warmup: {
//       basicSetting: {
//         alertBlock: true,
//       },
//       customDomain: {
//         isEnable: true,
//         name: 'yourcustomdomain.com',
//       },
//       filterTag: 'mytag',
//     },

//   };

//   const mails = [
//     {
//       from: {
//         email: 'rahul.gupta@example.com',
//         name: {
//           first: 'Rahul',
//           last: 'Gupta',
//         },
//       },
//       subject: 'Travel Itinerary for Next Month',
//       messageId: '98765',
//       body: `
//   Thank you for confirming your travel dates.

//   If you have any questions or require any changes, please let me know.

//   Looking forward to your trip.`,
//     }
//   ];
//   const data = await warmupService.sendReplyMail(sender, mails);
//   res.send({ data });
// }
//TESTBYPS

export async function addBlocklist(req, res) {
  const { blockData, listType, admin } = req.body;
  const workspaceId = getWorkspaceId(req);

  const docs = await blocklistService.makeBlocklistDocs({
    items: blockData,
    listType: listType,
    createdBy: req?.user?._id,
    workspaceId: workspaceId
  });

  let result;
  if (admin) {
    result = await adminService.addToAdminBlocklist(docs);
  } else {
    result = await warmupService.addtoBlocklist(docs);
  }
  if (result === false)
    throw new HttpErrors.BadRequest('Something went wrong...');

  res.send({ totalAdded: result, message: result === 0 ? "All entries already exist" : "Blocklist email created" });
}

export async function getBlocklist(req, res) {
  const { limit, offset = 0, search, listType } = req.query;
  const workspaceId = getWorkspaceId(req);
  const query = { workspaceId };
  if (listType === "email") {
    query.email = new RegExp(search?.replace(/[^a-zA-Z0-9]/g, '\\$&'), 'i');
    query.listType = 'email';
  } else {
    const normalizedSearch = search ? normalizeDomain(search) : search;
    query.domain = new RegExp(normalizedSearch?.replace(/[^a-zA-Z0-9]/g, '\\$&'), 'i');
    query.listType = "domain";
  }
  const options = { sort: "-createdAt", offset: parseInt(offset) };
  options.limit = limit ? Number(limit) : 100;
  const emails = await warmupService.getBlockList(query, options);
  res.send(emails);
}

export async function duplicateCheck(req, res) {
  const createdEmails = await blocklistService.duplicateCheck(req.body.data, req?.user?._id);
  res.send({ createdEmails });
}

export async function deleteBlockList(req, res) {
  const { list, deleteAll, listType } = req.body;
  const workspaceId = getWorkspaceId(req);
  await warmupService.deleteBlockList({ list, deleteAll, listType, workspaceId });
  const message = deleteAll
    ? "All blocklist entries deleted successfully"
    : "Blocklist email deleted successfully";
  res.send({ message });
}
