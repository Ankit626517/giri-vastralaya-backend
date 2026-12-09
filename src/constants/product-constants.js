export const PRODUCT_GENDER = ['men', 'women', 'unisex', 'boys', 'girls'];

export const PRODUCT_FIT = [
  'regular',
  'slim',
  'relaxed',
  'oversized',
  'loose',
  'tailored',
  'skinny',
];

// Suggested common sizes for admin UI dropdown / autocomplete (not a restrictive enum)
export const COMMON_SIZES = [
  'XS',
  'S',
  'M',
  'L',
  'XL',
  '2XL',
  '3XL',
  '4XL',
  'FREE',
  '28',
  '30',
  '32',
  '34',
  '36',
  '38',
  '40',
  '42',
];

// Validated size string: trimmed, uppercase, 1 to 10 chars (letters, numbers, hyphen, slash)
export const SIZE_FORMAT_REGEX = /^[A-Z0-9\-/]{1,10}$/;

// Hex color code format: #RRGGBB
export const COLOR_HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;

// Indian apparel HSN code: 4, 6, or 8 digits
export const HSN_CODE_REGEX = /^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$/;

// Allowed manual GST percent overrides (0% khadi/exempt, 5% standard <= Rs 2500, 18% > Rs 2500)
export const ALLOWED_GST_PERCENTS = [0, 5, 18];

// Default apparel GST rule applied dynamically when product gstPercent is empty (to be used in C3.6)
export const DEFAULT_APPAREL_GST_RULE = {
  thresholdPaise: 250000, // Rs 2,500 in paise
  belowThresholdPercent: 5,
  aboveThresholdPercent: 18,
};

// Product image constraints
export const MAX_PRODUCT_IMAGES = 8;

// Optional packed shipping attribute bounds (grams and centimeters)
export const MAX_PRODUCT_WEIGHT_GRAMS = 100_000; // 100 kg
export const MAX_PRODUCT_DIMENSION_CM = 500; // 500 cm

// Public listing rules
export const PRODUCT_NEW_THRESHOLD_DAYS = 30;
export const PRODUCT_LOW_STOCK_THRESHOLD = 5;
export const ALLOWED_PUBLIC_PRODUCT_SORTS = [
  'newest',
  'price_asc',
  'price_desc',
  'rating',
  'popular',
  'relevance',
];

export default {
  PRODUCT_GENDER,
  PRODUCT_FIT,
  COMMON_SIZES,
  SIZE_FORMAT_REGEX,
  COLOR_HEX_REGEX,
  HSN_CODE_REGEX,
  ALLOWED_GST_PERCENTS,
  DEFAULT_APPAREL_GST_RULE,
  PRODUCT_NEW_THRESHOLD_DAYS,
  PRODUCT_LOW_STOCK_THRESHOLD,
  ALLOWED_PUBLIC_PRODUCT_SORTS,
  MAX_PRODUCT_IMAGES,
};
