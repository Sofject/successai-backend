import Joi from 'joi';
import HttpErrors from 'http-errors';
import SearchFilter from './enum/search-filter.enum.js';

export function validateConnectGoogleAccount(req, res, next) {
  const { error } = Joi.object({
    code: Joi.string().required().error(new Error('Gmail oauth required')),
    workspace: Joi.object().required(),
    iframe: Joi.boolean(),
    isWhitelabelCustomSMTPMail: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.message);
  next();
}

export function validateConnectMicrosoftAccount(req, res, next) {
  const { error } = Joi.object({
    code: Joi.string().required().error(new Error('Outlook oauth required')),
    update: Joi.boolean(),
    workspaceId: Joi.string().required(),
    iframe: Joi.boolean(),
    isWhitelabelCustomSMTPMail: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.message);
  next();
}

export function validateConnectGoogleImapSmtp(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().allow('').optional(),
      last: Joi.string().allow('').optional(),
    }),
    email: Joi.string().lowercase().email().required(),
    // signature: Joi.string(),
    password: Joi.string().required(),
    workspaceId: Joi.string().required(),
    iframe: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateConnectCustomImapSmtpAccount(req, res, next) {
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().allow('').optional(),
      last: Joi.string().allow('').optional(),
    }),
    email: Joi.string().lowercase().email().required(),
    // signature: Joi.string(),
    imap: Joi.object({
      username: Joi.string().required(),
      password: Joi.string().required(),
      host: Joi.string().required(),
      port: Joi.number().integer().required(),
    }).required(),
    smtp: Joi.object({
      username: Joi.string().required(),
      password: Joi.string().required(),
      host: Joi.string().required(),
      port: Joi.number().integer().required(),
    }).required(),
    replyTo: Joi.string().email().allow(''),
    campaign: Joi.object({
      dailyLimit: Joi.number().integer(),
      waitTime: Joi.number().integer(),
    }),
    warmup: Joi.object({
      enabled: Joi.boolean(),
      basicSetting: Joi.object({
        increasePerDay: Joi.number().integer().min(1).max(4),
        slowWarmupDisabled: Joi.boolean(),
        limitPerDay: Joi.number().integer().min(1).max(50),
        replyRate: Joi.number().integer().min(0).max(100),
        alertBlock: Joi.boolean(),
      }),
      advanceSetting: Joi.object({
        weekdayOnly: Joi.boolean(),
        readEmulation: Joi.boolean(),
        customTrackingDomain: Joi.boolean(),
        openRate: Joi.number().integer().min(0).max(100),
        spamProtectionRate: Joi.number().integer().min(0).max(100),
        markImportantRate: Joi.number().integer().min(0).max(100),
      }),
    }),
    workspaceId: Joi.string().required(),
    iframe: Joi.boolean(),
    isWhitelabelCustomSMTPMail: Joi.boolean(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateGetAll(req, res, next) {
  const { error } = Joi.object({
    search: Joi.string(),
    filter: Joi.string().valid(...Object.values(SearchFilter)),
    tagFilter: Joi.string(),
    offset: Joi.number().integer().min(0),
    limit: Joi.number().integer().min(0),
    workspaceId: Joi.string().required(),
    unibox: Joi.boolean(),
    option: Joi.boolean(),
    iframe: Joi.boolean(),
    client: Joi.boolean(),
  }).validate(req.query);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateUpdate(req, res, next) {
  const originalSignature = req.body.signature;
  const { error } = Joi.object({
    name: Joi.object({
      first: Joi.string().allow('').optional(),
      last: Joi.string().allow('').optional(),
    }),
    accountStatus: Joi.boolean(),
    signature: Joi.string().allow('', null),
    replyTo: Joi.string().email().allow('', null).label('Reply to'),
    campaign: Joi.object({
      dailyLimit: Joi.number().integer(),
      waitTime: Joi.number().integer(),
    }),
    customDomain: Joi.object({
      isEnable: Joi.boolean(),
      name: Joi.string().allow(''),
    }),
    warmup: Joi.object({
      basicSetting: Joi.object({
        increasePerDay: Joi.number().integer().min(1).max(4),
        slowWarmupDisabled: Joi.boolean(),
        limitPerDay: Joi.number().integer().min(1).max(50),
        replyRate: Joi.number().integer().min(0).max(100),
        alertBlock: Joi.boolean(),
      }),
      advanceSetting: Joi.object({
        weekdayOnly: Joi.boolean(),
        readEmulation: Joi.boolean(),
        customTrackingDomain: Joi.boolean(),
        openRate: Joi.number().integer().min(0).max(100),
        spamProtectionRate: Joi.number().integer().min(0).max(100),
        markImportantRate: Joi.number().integer().min(0).max(100),
      }),
    }),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  // next();
  if (req.body.signature === null || req.body.signature === '') {
    req.body.signature = null;
  } else {
    req.body.signature = originalSignature;
  }

  next();
}

export function validateUpdates(req, res, next) {
  const originalSignature = req?.body?.data?.signature;
  const schema = Joi.object({
    data: Joi.object({
      name: Joi.object({
        first: Joi.string().allow('').optional(),
        last: Joi.string().allow('').optional(),
      }),
      accountStatus: Joi.boolean(),
      signature: Joi.string().allow('', null),
      replyTo: Joi.string().email().allow('', null).label('Reply to'),
      campaign: Joi.object({
        dailyLimit: Joi.number().integer(),
        waitTime: Joi.number().integer(),
      }),
      customDomain: Joi.object({
        isEnable: Joi.boolean(),
        name: Joi.string().allow(''),
      }),
      warmup: Joi.object({
        basicSetting: Joi.object({
          increasePerDay: Joi.number().integer().min(1).max(4),
          slowWarmupDisabled: Joi.boolean(),
          limitPerDay: Joi.number().integer().min(1).max(50),
          replyRate: Joi.number().integer().min(0).max(100),
          alertBlock: Joi.boolean(),
        }),
        advanceSetting: Joi.object({
          weekdayOnly: Joi.boolean(),
          readEmulation: Joi.boolean(),
          customTrackingDomain: Joi.boolean(),
          openRate: Joi.number().integer().min(0).max(100),
          spamProtectionRate: Joi.number().integer().min(0).max(100),
          markImportantRate: Joi.number().integer().min(0).max(100),
        }),
      }),
    }),
    ids: Joi.array().items(Joi.string()).required(),
    options: Joi.object({
      offset: Joi.number().integer().min(0).required(),
      limit: Joi.number().integer().positive().required(),
    }),
    search: Joi.string().allow('').optional(),
  });

  const { error, value } = schema.validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);

  value.data.signature = value?.data?.signature === null || value?.data?.signature === '' ? null : originalSignature;

  req.body = value;

  next();
}

export function validateBulkDelete(req, res, next) {
  const { error } = Joi.object({
    deleteAll: Joi.boolean(),
    ids: Joi.array().items(Joi.string()).min(1),
    workspaceId: Joi.string()
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}

export function validateTestImapOrSmtp(req, res, next) {
  const validHostnameRegex = /^(?!-)(?=.*[A-Za-z])[A-Za-z0-9-]{1,63}(?<!-)(\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,}$/;
  const validIpv4Regex = /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
  const { error } = Joi.object({
    username: Joi.string().required(),
    password: Joi.string().required(),
    host: Joi.string()
      .required()
      .custom((value, helpers) => {
        if (validHostnameRegex.test(value)) {
          return value;
        } else if (validIpv4Regex.test(value)) {
          return value;
        } else {
          return helpers.message('Invalid host: Host must be a valid domain name or IPv4 address');
        }
      })
      .message('Host is required and must be either a valid domain name or IPv4 address'),
    port: Joi.number().integer().required(),
  }).validate(req.body);
  if (error) throw new HttpErrors.BadRequest(error.details[0].message);
  next();
}
