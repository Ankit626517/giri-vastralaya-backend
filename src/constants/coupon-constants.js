export const COUPON_TYPES = {
  PERCENT: 'percent',
  FLAT: 'flat',
};

export const COUPON_USAGE_STATUSES = {
  RESERVED: 'RESERVED',
  REDEEMED: 'REDEEMED',
  RELEASED: 'RELEASED',
  EXPIRED: 'EXPIRED',
  REVERSED: 'REVERSED',
};

export const COUPON_USAGE_STATUS_VALUES = Object.values(COUPON_USAGE_STATUSES);

export const COUPON_TYPE_VALUES = Object.values(COUPON_TYPES);

export const COUPON_LIFECYCLE_STATUS = {
  DELETED: 'DELETED',
  INACTIVE: 'INACTIVE',
  EXPIRED: 'EXPIRED',
  SCHEDULED: 'SCHEDULED',
  USAGE_EXHAUSTED: 'USAGE_EXHAUSTED',
  ACTIVE: 'ACTIVE',
};

export const COUPON_STATUS_FILTERS = [
  'active',
  'scheduled',
  'expired',
  'inactive',
  'usage_exhausted',
];

export const COUPON_SORT_FIELDS = ['createdAt', 'startsAt', 'expiresAt'];
export const COUPON_SORT_ORDERS = ['asc', 'desc'];

export const COUPON_CODE_MIN_LENGTH = 3;
export const COUPON_CODE_MAX_LENGTH = 32;
// Alphanumeric, underscore, and hyphen only after trim + uppercase normalization
export const COUPON_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;

export const COUPON_NAME_MIN_LENGTH = 2;
export const COUPON_NAME_MAX_LENGTH = 100;
export const COUPON_DESCRIPTION_MAX_LENGTH = 500;

// Timezone-aware ISO 8601 timestamp (must include Z or ±HH:MM offset)
export const TIMEZONE_AWARE_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export const IST_TIMEZONE = 'Asia/Kolkata';

export const MIN_PERCENT_VALUE = 1;
export const MAX_PERCENT_VALUE = 100;
export const MAX_MONETARY_PAISE = 100_000_000; // Rs 10,00,000 in paise

export const DEFAULT_COUPON_PAGE = 1;
export const DEFAULT_COUPON_LIMIT = 20;
export const MAX_COUPON_LIMIT = 100;

export const SERVER_MANAGED_COUPON_FIELDS = [
  'usedCount',
  'reservedCount',
  'isDeleted',
  'deletedAt',
  'createdBy',
  'updatedBy',
  'createdAt',
  'updatedAt',
];

export default {
  COUPON_TYPES,
  COUPON_TYPE_VALUES,
  COUPON_LIFECYCLE_STATUS,
  COUPON_STATUS_FILTERS,
  COUPON_SORT_FIELDS,
  COUPON_SORT_ORDERS,
  COUPON_CODE_MIN_LENGTH,
  COUPON_CODE_MAX_LENGTH,
  COUPON_CODE_REGEX,
  COUPON_NAME_MIN_LENGTH,
  COUPON_NAME_MAX_LENGTH,
  COUPON_DESCRIPTION_MAX_LENGTH,
  TIMEZONE_AWARE_ISO_REGEX,
  IST_TIMEZONE,
  MIN_PERCENT_VALUE,
  MAX_PERCENT_VALUE,
  MAX_MONETARY_PAISE,
  DEFAULT_COUPON_PAGE,
  DEFAULT_COUPON_LIMIT,
  MAX_COUPON_LIMIT,
  SERVER_MANAGED_COUPON_FIELDS,
};
