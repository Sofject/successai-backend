import mongoose, { isValidObjectId } from "mongoose";
import https from "https";
import dns from "dns";
import moment from "moment";
import WhitelabelDFY from "./model.js";
import User from "../user/models/user.model.js";
import PartnerDetails from "../whitelabel/partners/details/model.js";
import DFYInvoice from "./invoice.model.js";
import { sendPurchaseDomainAckMailToUser } from "../mailer/mailer.service.js";
import CustomPlan from "../whitelabel/custom-plans/model.js";
import WorkspacePlan from "../billing/models/workspace-plan.model.js";

const toObjectId = (id) => new mongoose.Types.ObjectId(id);

function generateDomains(baseDomain, keywords) {
  const [name, tld] = baseDomain.split(".");

  const keywordList = keywords.split(",");

  return [
    `${name}.${tld}`,
    ...keywordList.map(k => `${name}${k}.${tld}`)
  ];
}

async function checkDomainsBulk(domains, apiKey, secretKey) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(domains);
    const options = {
      method: "POST",
      hostname: "api.ote-godaddy.com",
      path: "/v1/domains/available",
      headers: {
        Authorization: `sso-key ${apiKey}:${secretKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Content-Length": Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, res => {
      let data = "";

      res.on("data", chunk => (data += chunk));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

export async function searchDomainServices(req) {
  try {
    const currentUser = req.user;

    let domainInput = req.params.domain.replace(/\s/g, "").toLowerCase();

    // If user does not append tld (com, org) append from here
    const hasTld = domainInput.includes('.') && domainInput.split('.').pop().length >= 2;

    const baseDomain = hasTld ? domainInput.split('.')[0] : domainInput;

    // Array of TLDs to append if user did not provide one
    const tlds = ['com', 'net', 'org'];

    // Generate final domain list
    const finalDomains = hasTld
      ? [domainInput]
      : tlds.map(tld => `${baseDomain}.${tld}`);

    const keywords =
      "dev,bussiness,team,office,pro,work,app,site,online,web,net,store,shop,tech,digital,cloud,host,server,email,mail,inbox";

    // Generate keyword variations for each domain
    const domains = finalDomains.flatMap(d => generateDomains(d, keywords));

    const partnerId = currentUser?.isPartner
      ? currentUser._id
      : currentUser?.partnerAccountId;

    const partnerData =  await PartnerDetails.findOne({ createdBy: partnerId}).select("dfy").lean();
    const results = await checkDomainsBulk(domains, partnerData?.dfy?.apiKey, partnerData?.dfy?.secretKey);

    const availableDomains = [];

    for (const d of results?.domains ?? []) {
      const [name, tld] = d.domain.split('.');

      const keyword = name.replace(baseDomain, '') || 'base';

      const domainRecord = {
        domain: d.domain,
        keyword,
        tld,
        isAvailable: d.available,
        price: d.price ?? null,
        currency: d.currency || 'USD',
        provider: 'godaddy'
      };

      if (d.available) availableDomains.push(domainRecord);
    }

    return availableDomains;
  } catch (error) {
    console.error("Domain search error:", error);
    throw error;
  }
}

async function fetchDomainStatus(domain) {
    return new Promise((resolve) => {
        dns.resolveAny(domain, (err, records) => {
            if (err) {
                // ENOTFOUND = no DNS = likely available
                if (err.code === "ENOTFOUND" || err.code === "ENODATA") {
                    return resolve(true);
                }
                return resolve(false);
            }

            // DNS exists = taken
            if (records && records.length > 0) {
                return resolve(false);
            }

            resolve(true);
        });
    });
}


export async function searchDomainRDAP(req) {
    try {
        const currentUser = req.user;
        const domainParam = req.params.domain.replace(/\s/g, "").toLowerCase();
        
        // Logic to handle if user input "example.com" or just "example"
        const parts = domainParam.split(".");
        const name = parts[0];
        const baseTld = parts[1] || "com";

        const suffixList = ["dev","business","team","office","pro","work","app","site","online","web","net","store","shop","tech","digital","cloud","host","server","email","mail","inbox"];

        // Generate the list of domains to check
        const domainsToCheck = [
            `${name}.${baseTld}`,
            ...suffixList.map(s => `${name}${s}.${baseTld}`)
        ];

        // Perform parallel API calls (mimics bulk check)
        const checkResults = await Promise.all(
            domainsToCheck.map(async (d) => {
                const isAvailable = await fetchDomainStatus(d);
                return { domain: d, available: isAvailable };
            })
        );

        const availableDomains = [];

        for (const d of checkResults) {
            const [dName, dTld] = d.domain.split(".");
            
            const domainRecord = {
                domain: d.domain,
                keyword: dName.replace(name, "") || "base",
                tld: dTld,
                isAvailable: d.available,
                price: d.available ? 12.99 : null,
                currency: "USD",
                provider: "rdap-registry"
            };

            if (d.available) availableDomains.push(domainRecord);
        }

        return availableDomains;

    } catch (error) {
        console.error("API Search Error:", error);
        throw error;
    }
}

export const placeOrderOfDFYService = async (req, res) => {
  try {
    const {
      user,
      domain,
      forwardDomain,
      keyword = "base",
      provider = "godaddy",
      price,
      currency = "USD",
      extraDomains
    } = req.body;

    const domainsArray = Array.isArray(domain) 
      ? domain 
      : [{ domain: domain, keyword, price }];
    
    const domainNames = domainsArray.map(d => d.domain?.toLowerCase().trim()).filter(Boolean);
    
    const existingOrders = await WhitelabelDFY.find({
      "domains.domain": { $in: domainNames },
      status: { $in: ["pending", "active", "completed"] }
    }).select("domains.domain").lean();

    if (existingOrders.length > 0) {
      const existingDomains = existingOrders.flatMap(order => 
        order.domains?.map(d => d.domain).filter(Boolean) || []
      );
      const duplicates = domainNames.filter(name => existingDomains.includes(name));
      if (duplicates.length > 0) {
        return res.status(409).json({
          status: false,
          message: `Domain already purchased: ${duplicates.join(', ')}`
        });
      }
    }

    // Enforce White-Label DFY limits from the user's assigned custom plan
    const orderingUser = await User.findById(user).select('currentWorkspace').lean();
    if (orderingUser?.currentWorkspace) {
      const workspacePlan = await WorkspacePlan.findOne({ workspace: orderingUser.currentWorkspace })
        .select('customPlanId')
        .lean();
      if (workspacePlan?.customPlanId) {
        const customPlan = await CustomPlan.findById(workspacePlan.customPlanId)
          .select('dfyDomains dfyBrandedEmails')
          .lean();
        if (customPlan) {
          const [usageSummary] = await WhitelabelDFY.aggregate([
            { $match: { user: new mongoose.Types.ObjectId(user) } },
            {
              $project: {
                domainCount: { $size: '$domains' },
                emailCount: {
                  $sum: {
                    $map: {
                      input: '$domains',
                      as: 'domain',
                      in: { $size: { $ifNull: ['$$domain.contactDetails', []] } }
                    }
                  }
                }
              }
            },
            {
              $group: {
                _id: null,
                totalDomains: { $sum: '$domainCount' },
                totalEmails: { $sum: '$emailCount' }
              }
            }
          ]);
          const alreadyPurchasedDomains = usageSummary?.totalDomains ?? 0;
          const alreadyPurchasedEmails = usageSummary?.totalEmails ?? 0;

          const incomingDomains = domainsArray.length;
          const incomingEmails = domainsArray.reduce((sum, d) => sum + (d.contactDetails?.length || 0), 0);

          if (customPlan.dfyDomains > 0 && (alreadyPurchasedDomains + incomingDomains) > customPlan.dfyDomains) {
            return res.status(400).json({
              status: false,
              message: `Your plan allows a maximum of ${customPlan.dfyDomains} domain(s). You have already used ${alreadyPurchasedDomains} and attempted to add ${incomingDomains} more.`
            });
          }
          if (customPlan.dfyBrandedEmails >= 0 && (alreadyPurchasedEmails + incomingEmails) > customPlan.dfyBrandedEmails) {
            return res.status(400).json({
              status: false,
              message: `Your plan allows a maximum of ${customPlan.dfyBrandedEmails} branded email(s). You have already used ${alreadyPurchasedEmails} and attempted to add ${incomingEmails} more.`
            });
          }
        }
      }
    }

    const processedDomains = domainsArray.map(domainData => {
      const normalizedDomain = domainData.domain?.toLowerCase().trim();
      if (!normalizedDomain) {
        throw new Error(`Invalid domain: ${domainData.domain}`);
      }

      const domainKeyword = domainData.keyword || keyword || "base";
      const domainPrice = domainData.price || null;
      const isAvailable = domainData.isAvailable !== undefined ? domainData.isAvailable : true;

      const contactDetails = (domainData.contactDetails || []).map(contact => ({
        firstName: contact.firstName || "",
        lastName: contact.lastName || "",
        email: contact.email,
        status: "pending",
        startDate: new Date(),
        endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)),
      }));

      return {
        domain: normalizedDomain,
        keyword: domainKeyword,
        price: domainPrice,
        isAvailable: isAvailable,
        host: domainData.host || "",
        subdomain: domainData.subdomain || "",
        zone: domainData.zone || "",
        path: domainData.path || "",
        registerURL: domainData.registerURL || "",
        provider: domainData.provider || provider,
        currency: domainData.currency || currency,
        contactDetails,
        startDate: new Date(),
        endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)),
        extraDomains
      };
    });

    const order = await WhitelabelDFY.create({
      user,
      domains: processedDomains,
      forwardDomain,
      provider,
      currency,
      status: "pending",
      price: typeof price === 'object' ? price : null
    });

    const orderTotalFromDomains = processedDomains.reduce((sum, d) => sum + (d.price || 0), 0);
    const orderTotal = (typeof price === 'object' && typeof price.subtotal === 'number')
      ? price.subtotal
      : orderTotalFromDomains;
    const purchasedDomainsList = processedDomains.map((d) => d.domain);
    User.findById(order.user)
      .select("name email isPartner partnerAccountId")
      .lean()
      .then((orderingUser) => {
        if (orderingUser && (orderingUser.isPartner || orderingUser.partnerAccountId)) {
          return sendPurchaseDomainAckMailToUser(orderingUser, {
            domainName: purchasedDomainsList.length === 1 ? purchasedDomainsList[0] : undefined,
            domains: purchasedDomainsList.length > 1 ? purchasedDomainsList : undefined,
            domainsData: processedDomains.map((d) => ({
              domain: d.domain,
              contactDetails: d.contactDetails || []
            })),
            purchaseDate: moment(order.createdAt).format("DD MMM YYYY HH:mm:ss"),
            billingCycle: "1 Year",
            amount: orderTotal,
            currency: order.currency || "USD"
          });
        }
      })
      .catch((err) => console.error("DFY domain purchase ack email error:", err));

    const responseData = {
      ...order.toObject(),
      ...(req.body.price && typeof req.body.price === 'object' && { price: req.body.price })
    };

    return res.status(201).json({
      status: true,
      message: "WhitelabelDFY order created successfully",
      data: responseData
    });

  } catch (error) {
    return res.status(500).json({
      status: false,
      message: error?.message
    });
  }
}

export const getOrdersService = async (req, res) => {
  try {
    const currentUser = req.user;
    const isAdmin = currentUser?.role === 'admin';
    const isPartner = !!currentUser?.isPartner;

    const {
      status,
      email,
      search,
      page = 1,
      limit = 10,
      csv,
      partnerId,
      subUserId,
      userId,
      fromDate,
      toDate
    } = req.query;
    const pipeline = [];
    const skip = page === 'all' ? 0 : (Number(page) - 1) * Number(limit);
    const createdAtFilter = {};

    if (typeof fromDate === "string" && fromDate.trim()) {
      const startDate = new Date(fromDate);

      if (!Number.isNaN(startDate.getTime())) {
        startDate.setUTCHours(0, 0, 0, 0);
        createdAtFilter.$gte = startDate;
      }
    }

    if (typeof toDate === "string" && toDate.trim()) {
      const endDate = new Date(toDate);

      if (!Number.isNaN(endDate.getTime())) {
        endDate.setUTCHours(23, 59, 59, 999);
        createdAtFilter.$lte = endDate;
      }
    }

    let userIds = null; // null = no user filter (admin only)
    if (isAdmin) {
      if (subUserId) {
        userIds = [toObjectId(subUserId)];
      }
      else if (partnerId) {
        userIds = await getPartnerUserIds(partnerId);
      }
      else if (userId || email) {
        const user = await resolveSingleUser({ userId, email });
        userIds = user ? [user._id] : [];
      }
      // else → admin + no filter → ALL DATA (userIds stays null)
    }
    else if (isPartner) {
      const partnerUserId = currentUser._id;

      if (subUserId) {
        const subUser = await User.findOne(
          { _id: subUserId, partnerAccountId: partnerUserId },
          { _id: 1 }
        ).lean();

        userIds = subUser ? [subUser._id] : [];
      }
      else {
        userIds = await getPartnerUserIds(partnerUserId);
      }
    }
    else {
      // sub-user
      userIds = [currentUser._id];
    }

    if (userIds !== null) {
      if (!userIds.length) {
        return res.status(200).json({
          status: true,
          data: [],
          total: 0
        });
      }

      pipeline.push({
        $match: { user: { $in: userIds } }
      });
    }

    if (status) {
      pipeline.push({
        $match: {
          status: status.toLowerCase()
        }
      });
    }

    if (Object.keys(createdAtFilter).length) {
      pipeline.push({
        $match: {
          createdAt: createdAtFilter
        }
      });
    }

    pipeline.push(
      {
        $lookup: {
          from: 'users',
          localField: 'user',
          foreignField: '_id',
          as: 'u'
        }
      },
      { $unwind: '$u' },
      {
        $lookup: {
          from: 'users',
          localField: 'u.partnerAccountId',
          foreignField: '_id',
          as: 'partner'
        }
      },
      {
        $unwind: {
          path: '$partner',
          preserveNullAndEmptyArrays: true
        }
      },
      {
        $addFields: {
          userEmail: '$u.email',
          partnerEmail: {
            $cond: [
              '$u.isPartner',
              '$u.email',
              '$partner.email'
            ]
          },
          userName: {
            $trim: {
              input: {
                $concat: [
                  { $ifNull: ['$u.name.first', ''] },
                  ' ',
                  { $ifNull: ['$u.name.last', ''] }
                ]
              }
            }
          }
        }
      }
    );

    // Search Filter
    if (search) {
      pipeline.push({
        $match: {
          $or: [
            { "domains.domain": { $regex: search, $options: 'i' } },
            { "domains.keyword": { $regex: search, $options: 'i' } },
            { "userEmail": { $regex: search, $options: 'i' } },
            { "partnerEmail": { $regex: search, $options: 'i' } }
          ]
        }
      });
    }

    // Projection
    pipeline.push(
      {
        $project: {
          u: 0,
          partner: 0
        }
      },
      // Ensure each domain has forwardDomain
      {
        $addFields: {
          domains: {
            $map: {
              input: { $ifNull: ['$domains', []] },
              as: 'd',
              in: {
                $mergeObjects: [
                  '$$d',
                  {
                    forwardDomain: { $ifNull: ['$$d.forwardDomain', '$forwardDomain'] }
                  }
                ]
              }
            }
          }
        }
      },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          total: [{ $count: 'count' }],
          data: csv ? [] : [{ $skip: skip }, { $limit: Number(limit) }]
        }
      },
      {
        $project: {
          data: 1,
          total: {
            $ifNull: [{ $arrayElemAt: ['$total.count', 0] }, 0]
          }
        }
      }
    );

    const [result] = await WhitelabelDFY.aggregate(pipeline);

    return res.status(200).json({
      status: true,
      data: result?.data ?? [],
      total: result?.total ?? 0
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

const getPartnerUserIds = async (partnerId) => {
  const users = await User.find(
    {
      $or: [
        { _id: partnerId },
        { partnerAccountId: partnerId }
      ]
    },
    { _id: 1 }
  ).lean();

  return users.map(u => u._id);
};

const resolveSingleUser = async ({ userId, email }) => {
  if (userId) {
    return User.findById(userId, { _id: 1 }).lean();
  }
  if (email) {
    return User.findOne({ email }, { _id: 1 }).lean();
  }
  return null;
};

export const getPartnerAndSubUsersDropdownData = async (req, res) => {
  try {
    // Get all distinct user IDs from WhitelabelDFY
    const userIdsInDFY = await WhitelabelDFY.distinct('user');
    
    if (!userIdsInDFY || userIdsInDFY.length === 0) {
      return res.status(200).json({
        status: true,
        data: [],
        message: 'No records found in WhitelabelDFY'
      });
    }

    // Find all partners that have records in WhitelabelDFY
    const partners = await User.find({
      _id: { $in: userIdsInDFY },
      isPartner: true,
      isDeleted: { $ne: true }
    }).select('_id email name').lean();

    if (!partners || partners.length === 0) {
      return res.status(200).json({
        status: true,
        data: [],
        message: 'No partners found with WhitelabelDFY records'
      });
    }

    // For each partner, find their subusers that also have records in WhitelabelDFY
    const result = await Promise.all(
      partners.map(async (partner) => {
        const subusers = await User.find({
          partnerAccountId: partner._id,
          _id: { $in: userIdsInDFY },
          isDeleted: { $ne: true }
        }).select('_id email name').lean();

        return {
          partner: {
            _id: partner._id,
            email: partner.email,
            name: partner.name
          },
          subusers: subusers.map(subuser => ({
            _id: subuser._id,
            partnerId: partner._id,
            email: subuser.email,
            name: subuser.name
          }))
        };
      })
    );

    return res.status(200).json({
      data: result,
      message: 'Partners and subusers retrieved successfully'
    });

  } catch (error) {
    return res.status(500).json({
      status: false,
      message: error.message,
    });
  }
};

export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { cancelledFromDFY } = req.body;

    // Find the order by orderId
    const order = await WhitelabelDFY.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Update the cancelledFromDFY field
    const updatedOrder = await WhitelabelDFY.findByIdAndUpdate(
      orderId,
      { $set: { cancelledFromDFY: cancelledFromDFY } },
      { runValidators: true, new: true }
    );

    return res.status(200).json({
      success: true,
      message: `Order ${cancelledFromDFY ? 'cancelled' : 'restored'} successfully`,
      data: {
        orderId: updatedOrder._id.toString(),
        cancelledFromDFY: updatedOrder.cancelledFromDFY,
        updatedAt: updatedOrder.updatedAt
      }
    });

  } catch (error) {
    console.error('cancelOrderService error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error'
    });
  }
};

export async function getDomainsByOrderId(req, res) {
  try {
    const { orderId } = req.params;
    const { status, search, page = 1, limit = 15 } = req.query;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: 'orderId is required'
      });
    }

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    // Build the $filter condition for domains
    const filterConditions = [];

    if (status) {
      filterConditions.push({
        $gt: [
          { $size: { $filter: { input: { $ifNull: ['$$domain.contactDetails', []] }, as: 'c', cond: { $eq: ['$$c.status', status] } } } },
          0
        ]
      });
    }

    if (search) {
      filterConditions.push({
        $or: [
          { $regexMatch: { input: { $ifNull: ['$$domain.domain', ''] }, regex: search, options: 'i' } },
          { $regexMatch: { input: { $ifNull: ['$$domain.provider', ''] }, regex: search, options: 'i' } }
        ]
      });
    }

    const domainFilterExpr = filterConditions.length > 0
      ? { $filter: { input: '$domains', as: 'domain', cond: filterConditions.length === 1 ? filterConditions[0] : { $and: filterConditions } } }
      : '$domains';

    const pipeline = [
      { $match: { _id: toObjectId(orderId) } },
      { $project: { createdAt: 1, user: 1, status: 1, forwardDomain: 1, filteredDomains: domainFilterExpr } },
      ...(status ? [{
        $addFields: {
          filteredDomains: {
            $map: {
              input: '$filteredDomains',
              as: 'domain',
              in: {
                $mergeObjects: [
                  '$$domain',
                  {
                    contactDetails: {
                      $filter: {
                        input: { $ifNull: ['$$domain.contactDetails', []] },
                        as: 'c',
                        cond: { $eq: ['$$c.status', status] }
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      }] : []),
      { $addFields: { totalDomains: { $size: '$filteredDomains' } } },
      { $addFields: { domains: { $slice: ['$filteredDomains', skip, limitNum] } } },
      { $project: { filteredDomains: 0 } },
      { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'user', pipeline: [{ $project: { email: 1, partnerAccountId: 1 } }] } },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } }
    ];

    const results = await WhitelabelDFY.aggregate(pipeline);
    const dfyOrder = results[0];

    if (!dfyOrder) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    let partnerEmail = null;
    if (dfyOrder.user?.partnerAccountId) {
      const partner = await User.findById(dfyOrder.user.partnerAccountId).select('email').lean();
      if (partner) {
        partnerEmail = partner.email;
      }
    }

    const totalDomains = dfyOrder.totalDomains || 0;

    return res.status(200).json({
      success: true,
      data: {
        ...dfyOrder,
        partnerEmail,
        pagination: {
          total: totalDomains,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(totalDomains / limitNum)
        }
      }
    });

  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function getSubUsersDomainsData(req, res) {
  try {
    const { partnerId } = req.params;

    if (!partnerId) {
      return res.status(400).json({
        success: false,
        message: 'partnerId is required'
      });
    }

    const pipeline = [
      {
        $match: {
          partnerAccountId: new mongoose.Types.ObjectId(partnerId)
        }
      },
      {
        $lookup: {
          from: 'whitelabel_dfy',
          localField: '_id',
          foreignField: 'user',
          as: 'orders'
        }
      },
      {
        $unwind: {
          path: '$orders',
          preserveNullAndEmptyArrays: false
        }
      },
      {
        $project: {
          orderId: '$orders._id',
          userId: '$_id',
          userEmail: '$email',
          partnerAccountId: '$partnerAccountId',
          status: '$orders.status',
          createdAt: '$orders.createdAt',
          domainsCount: { $size: { $ifNull: ['$orders.domains', []] } },
          mailboxCount: {
            $sum: {
              $map: {
                input: { $ifNull: ['$orders.domains', []] },
                as: 'd',
                in: { $size: { $ifNull: ['$d.contactDetails', []] } }
              }
            }
          },
          amount: {
            $sum: {
              $map: {
                input: { $ifNull: ['$orders.domains', []] },
                as: 'd',
                in: { $ifNull: ['$d.price', 0] }
              }
            }
          }
        }
      },
      {
        $sort: { createdAt: -1 }
      }
    ];

    const data = await User.aggregate(pipeline);

    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Orders not found'
      });
    }

    return res.status(200).json({
      success: true,
      total: data.length,
      data
    });

  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function generateMonthlyInvoices({ month, year, generatedBy = null }) {
  const startDate = new Date(Date.UTC(year, month - 1, 1));
  const endDate = new Date(Date.UTC(year, month, 1));

  const partners = await User.find({ isPartner: true })
    .select('_id name email')
    .lean();

  for (const partner of partners) {
    await generatePartnerInvoice({
      partner,
      startDate,
      endDate,
      month,
      year,
      generatedBy
    });
  }
}

export const updateOrderStatusService = async (req, res) => {
  try {
    const { email, status, orders } = req.body;

    const normalizedStatus = status.trim().toLowerCase();
    const isCompletedStatus = normalizedStatus === 'completed';

    let order = null;

    // ===== BULK UPDATE =====
    if (Array.isArray(orders) && orders.length > 0) {
      const contactIds = orders.map(c => c._id);
      const objectContactIds = contactIds.map(id =>
        new mongoose.Types.ObjectId(id)
      );
      const emailSet = new Set(orders.map(o => o.email));

      // Fetch all affected orders once (covers both schema types)
      const affectedOrders = await WhitelabelDFY.find({
        $or: [
          { "domains.contactDetails._id": { $in: objectContactIds } },
          { "contactDetails._id": { $in: objectContactIds } },
          {
            contactDetails: { $exists: true, $ne: null },
            "contactDetails.email": { $in: [...emailSet] }
          }
        ]
      });

      for (const order of affectedOrders) {
        let updated = false;

        // Update domain-based contacts
        if (Array.isArray(order.domains) && order.domains.length > 0) {
          for (const domain of order.domains) {
            if (!Array.isArray(domain.contactDetails)) continue;
            for (const contact of domain.contactDetails) {
              if (contactIds.includes(String(contact._id))) {
                contact.status = normalizedStatus;
                updated = true;
              }
            }
          }
        }

        // Update root-level contacts
        const rootContacts = order.get('contactDetails');
        if (Array.isArray(rootContacts)) {
          for (const contact of rootContacts) {
            if (emailSet.has(contact.email) || contactIds.includes(String(contact._id))) {
              contact.status = normalizedStatus;
              updated = true;
            }
          }
          if (updated) {
            order.markModified('contactDetails');
          }
        }

        if (updated) {
          if (isCompletedStatus) {
            order.lastCompletedDate = new Date();
          }
          updateOrderLevelStatus(order);
        }
      }

      // Save all affected orders in parallel
      const saveResults = await Promise.allSettled(
        affectedOrders.map(order => order.save())
      );

      for (const result of saveResults) {
        if (result.status === 'rejected') {
          console.error('Saving order FAILED:', result.reason);
        }
      }

      return res.status(200).json({
        status: true,
        mode: "bulk",
        affectedOrders: affectedOrders.length
      });
    }


    // ===== SINGLE ORDER UPDATE =====

    // 1. Try by MongoDB _id
    const { id } = req.params;
    const orderId = id !== "true" && toObjectId(id);

    if (isValidObjectId(orderId)) {
      order = await WhitelabelDFY.findById(orderId);
    }

    // 2. If not found, search by subscriptionId
    if (!order) {
      order = await WhitelabelDFY.findOne({
        subscriptionId: orderId,
        contactDetails: { $elemMatch: { email: email } }
      });
    }

    if (!order) {
      return res.status(404).json({ message: 'Order not found', status: false });
    }

    let updated = false;

    // CASE 1: domains[].contactDetails[]
    if (Array.isArray(order.domains) && order.domains.length > 0) {
      for (const domain of order.domains) {
        if (!Array.isArray(domain.contactDetails)) continue;
        for (const contact of domain.contactDetails) {
          if (contact.email === email) {
            contact.status = normalizedStatus;
            updated = true;
          }
        }
      }
    }

    // CASE 2: root contactDetails[]
    if (!updated) {
      const rawContactDetails = order.get('contactDetails') || order._doc.contactDetails;

      if (Array.isArray(rawContactDetails)) {
        for (const contact of rawContactDetails) {
          if (contact.email === email) {
            contact.status = normalizedStatus;
            updated = true;
          }
        }

        if (updated) {
          order.set('contactDetails', rawContactDetails);
          order.markModified('contactDetails');
        }
      }
    }

    if (!updated) {
      return res.status(404).json({
        message: 'Contact not found',
        status: false
      });
    }

    if (isCompletedStatus) {
      order.lastCompletedDate = new Date();
    }

    updateOrderLevelStatus(order);
    await order.save();

    return res.status(200).json({
      message: 'Order updated successfully',
      status: true
    });

  } catch (error) {
    console.error('updateOrderStatusService error:', error);
    if (!res.headersSent) {
      return res.status(500).json({
        message: error.message,
        status: false
      });
    }
  }
};

// Helper function to update order level status based on contact statuses
function updateOrderLevelStatus(order) {
  const allStatuses = [];

  // Case 1: Domains-based order
  if (Array.isArray(order.domains)) {
    for (const domain of order.domains) {
      if (!Array.isArray(domain?.contactDetails)) continue;
      for (const contact of domain.contactDetails) {
        if (contact?.status) allStatuses.push(contact.status);
      }
    }
  }

  // Case 2: Root-level contactDetails order
  const rootContacts = order.get('contactDetails');
  if (Array.isArray(rootContacts)) {
    for (const contact of rootContacts) {
      if (contact?.status) allStatuses.push(contact.status);
    }
  }

  if (allStatuses.length === 0) return;

  const uniqueStatuses = new Set(allStatuses);

  if (uniqueStatuses.size === 1) {
    order.status = allStatuses[0];
  } else if (uniqueStatuses.has('pending')) {
    order.status = 'pending';
  } else if (uniqueStatuses.has('completed')) {
    order.status = 'completed';
  } else if (uniqueStatuses.has('cancelled')) {
    order.status = 'cancelled';
  }
}

export async function generateInvoice(req, res) {
  try {
    const { month, year, partnerId } = req.body;
    const currentUser = req.user;
    const loggedInUser = currentUser?._id;

    if (!month || !year || !partnerId) {
      return res.status(400).json({
        status: false,
        message: 'month, year and partnerId are required'
      });
    }

    const monthNum = Number(month);
    const yearNum = Number(year);
    const partnerObjId = toObjectId(partnerId);

    const startDate = new Date(Date.UTC(yearNum, monthNum - 1, 1));
    const endDate = new Date(Date.UTC(yearNum, monthNum, 1));

    const partnerExists = await DFYInvoice.findOne({
      month: monthNum,
      year: yearNum,
      partners: {
        $elemMatch: { partnerId: partnerObjId }
      }
    });

    if (partnerExists) {
      return res.status(409).json({
        status: false,
        message: 'Invoice already generated for this partner for this month'
      });
    }

    const partner = await User.findOne({
      _id: partnerObjId,
      isPartner: true,
      isDeleted: { $ne: true }
    })
      .select('_id name email')
      .lean();

    if (!partner) {
      return res.status(404).json({
        status: false,
        message: 'Partner not found'
      });
    }

    const partnerInvoice = await PartnerInvoice(
      partner,
      startDate,
      endDate
    );

    if (!partnerInvoice) {
      return res.status(200).json({
        status: true,
        message: 'No billable data found for this partner'
      });
    }

    let invoice = await DFYInvoice.findOne({ month: monthNum, year: yearNum });

    if (!invoice) {
      invoice = await DFYInvoice.create({
        month: monthNum,
        year: yearNum,
        currency: partnerInvoice.currency,
        generatedBy: loggedInUser,
        partners: [partnerInvoice],
        grandTotalAmount: partnerInvoice.totalAmount
      });
    } else {
      await DFYInvoice.updateOne(
        { _id: invoice._id },
        {
          $push: { partners: partnerInvoice },
          $inc: { grandTotalAmount: partnerInvoice.totalAmount }
        }
      );
    }

    return res.status(200).json({
      status: true,
      message: 'Partner invoice generated successfully',
      data: {
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        partnerId: partnerObjId.toString(),
        month: monthNum,
        year: yearNum,
        totalAmount: partnerInvoice.totalAmount
      }
    });

  } catch (error) {
    console.error('Generate Invoice Error:', error);
    return res.status(500).json({
      status: false,
      message: error.message
    });
  }
}

async function PartnerInvoice(partner, startDate, endDate) {
  const users = await User.find({
    $or: [
      { _id: partner._id },
      { partnerAccountId: partner._id }
    ]
  })
    .select('_id email')
    .lean();

  const userIds = users.map(u => u._id);

  const orders = await WhitelabelDFY.find({
    user: { $in: userIds },
    isBillable: true,
    createdAt: { $gte: startDate, $lt: endDate }
  }).lean();

  if (!orders.length) return null;

  let totalDomains = 0;
  let totalMailboxCount = 0;
  let subTotalAmount = 0;

  const currency = orders[0]?.currency || 'USD';

  const invoiceOrders = orders.map(order => {
    const domainsCount = order.domains?.length ?? 0;
    const mailboxCount = (order.domains || []).reduce(
      (sum, d) => sum + (d.contactDetails?.length || 0),
      0
    );
    const orderSubTotal = order.price && typeof order.price === 'object' && typeof order.price.subtotal === 'number'
      ? order.price.subtotal
      : null;
    const amountFromDomains = (order.domains || []).reduce((sum, d) => sum + (d.price || 0), 0);
    const amount = orderSubTotal ?? (order.price && typeof order.price === 'object' && typeof order.price.domainTotal === 'number' && typeof order.price.mailboxTotal === 'number'
      ? order.price.domainTotal + order.price.mailboxTotal
      : amountFromDomains);

    totalDomains += domainsCount;
    totalMailboxCount += mailboxCount;
    subTotalAmount += amount;

    return {
      orderId: order._id,
      userEmail: users.find(u => u._id.equals(order.user))?.email,
      domainsCount,
      mailboxCount,
      amount,
      createdAt: order.createdAt
    };
  });

  const taxPercentage = 0;
  const taxAmount = (subTotalAmount * taxPercentage) / 100;
  const totalAmount = subTotalAmount + taxAmount;

  const partnerName =
    typeof partner.name === 'string'
      ? partner.name
      : [partner.name?.first, partner.name?.last].filter(Boolean).join(' ');

  return {
    partnerId: partner._id,
    partnerName,
    partnerEmail: partner.email,
    totalOrders: orders.length,
    totalDomains,
    totalMailboxCount,
    subTotalAmount,
    currency,
    taxPercentage,
    taxAmount,
    totalAmount,
    orders: invoiceOrders
  };
}

export async function getInvoiceData(req, res) {
  try {
    const currentUser = req.user;
    const isAdmin = currentUser.role === 'admin';
    const isPartner = currentUser.isPartner;

    const {
      month,
      year,
      partnerId = null
    } = req.query;

    if (!isAdmin && !isPartner) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Use current month and year if not provided
    const currentDate = new Date();
    const currentMonth = currentDate.getMonth() + 1;
    const currentYear = currentDate.getFullYear();

    const matchStage = {};

    matchStage.month = month ? Number(month) : currentMonth;
    matchStage.year = year ? Number(year) : currentYear;

    let partnerFilterId = null;

    if (isPartner) {
      partnerFilterId = currentUser._id;
    } else if (isAdmin && partnerId) {
      partnerFilterId = new mongoose.Types.ObjectId(partnerId);
    }

    const pipeline = [];

    pipeline.push({ $match: matchStage });

    if (partnerFilterId) {
      pipeline.push({
        $addFields: {
          partners: {
            $filter: {
              input: '$partners',
              as: 'partner',
              cond: {
                $eq: ['$$partner.partnerId', partnerFilterId]
              }
            }
          }
        }
      });

      pipeline.push({
        $match: {
          'partners.0': { $exists: true }
        }
      });
    }

    pipeline.push({ $sort: { year: -1, month: -1 } });

    let data = await DFYInvoice.aggregate(pipeline);

    // Auto-generate invoice for admin if data is missing and month is in the past
    if (isAdmin && data.length === 0) {
      const reqMonth = matchStage.month;
      const reqYear = matchStage.year;

      // Only allow generation for previous months (not current or future)
      const isPastMonth =
        reqYear < currentYear ||
        (reqYear === currentYear && reqMonth < currentMonth);

      if (isPastMonth) {
        const startDate = new Date(Date.UTC(reqYear, reqMonth - 1, 1));
        const endDate = new Date(Date.UTC(reqYear, reqMonth, 1));

        if (partnerId) {
          // Generate for a specific partner
          const partner = await User.findOne({
            _id: partnerId,
            isPartner: true,
            isDeleted: { $ne: true }
          })
            .select('_id name email')
            .lean();

          if (partner) {
            const alreadyExists = await DFYInvoice.findOne({
              month: reqMonth,
              year: reqYear,
              partners: { $elemMatch: { partnerId: partner._id } }
            });

            if (!alreadyExists) {
              const partnerInvoice = await PartnerInvoice(partner, startDate, endDate);

              if (partnerInvoice) {
                let invoice = await DFYInvoice.findOne({ month: reqMonth, year: reqYear });

                if (!invoice) {
                  await DFYInvoice.create({
                    month: reqMonth,
                    year: reqYear,
                    currency: partnerInvoice.currency,
                    generatedBy: currentUser._id,
                    partners: [partnerInvoice],
                    grandTotalAmount: partnerInvoice.totalAmount
                  });
                } else {
                  await DFYInvoice.updateOne(
                    { _id: invoice._id },
                    {
                      $push: { partners: partnerInvoice },
                      $inc: { grandTotalAmount: partnerInvoice.totalAmount }
                    }
                  );
                }
              }
            }
          }
        } else {
          // Generate for all partners
          const partners = await User.find({
            isPartner: true,
            isDeleted: { $ne: true }
          })
            .select('_id name email')
            .lean();

          for (const partner of partners) {
            const alreadyExists = await DFYInvoice.findOne({
              month: reqMonth,
              year: reqYear,
              partners: { $elemMatch: { partnerId: partner._id } }
            });

            if (alreadyExists) continue;

            const partnerInvoice = await PartnerInvoice(partner, startDate, endDate);
            if (!partnerInvoice) continue;

            let invoice = await DFYInvoice.findOne({ month: reqMonth, year: reqYear });

            if (!invoice) {
              await DFYInvoice.create({
                month: reqMonth,
                year: reqYear,
                currency: partnerInvoice.currency,
                generatedBy: currentUser._id,
                partners: [partnerInvoice],
                grandTotalAmount: partnerInvoice.totalAmount
              });
            } else {
              await DFYInvoice.updateOne(
                { _id: invoice._id },
                {
                  $push: { partners: partnerInvoice },
                  $inc: { grandTotalAmount: partnerInvoice.totalAmount }
                }
              );
            }
          }
        }

        // Re-fetch the newly generated data
        data = await DFYInvoice.aggregate(pipeline);
      }
    }

    return res.status(200).json({
      success: true,
      total: data.length,
      data
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
}
