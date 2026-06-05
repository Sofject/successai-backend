export const DFY_OPS_CONFIG = {
  maxOps: 10,
  maxGroupDepth: 2,
  allowedFields: [
    'user',
    'status',
    'paymentStatus',
    'createdAt',
    'workspace',
    'vendor',
    'domains.domain',
    'domains.contactDetails.firstName',
    'domains.contactDetails.lastName',
    'domains.contactDetails.email',
    'domains.contactDetails.status',
  ],
  sortableFields: [
    'createdAt',
    'user',
    'status',
    'paymentStatus',
  ],
  searchFields: [
    'domains.domain',
    'domains.contactDetails.firstName',
    'domains.contactDetails.lastName',
    'domains.contactDetails.email',
  ],
};
