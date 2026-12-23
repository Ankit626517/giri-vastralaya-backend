export const SHIPPING_COD_TAX_MODES = ['composite', 'separate', 'exempt'];

export const TAX_ROUNDING_MODES = ['rate_group_half_up', 'line_half_up'];

export const SUPPLY_TYPES = {
  INTRA_STATE: 'INTRA_STATE',
  INTER_STATE: 'INTER_STATE',
  EXEMPT_NON_GST: 'EXEMPT_NON_GST',
};

export const INVOICE_DOCUMENT_TYPES = {
  TAX_INVOICE: 'TAX_INVOICE',
  BILL_OF_SUPPLY: 'BILL_OF_SUPPLY',
  COMMERCIAL_INVOICE: 'COMMERCIAL_INVOICE',
};

export const INVOICE_DOCUMENT_TYPE_VALUES = Object.values(INVOICE_DOCUMENT_TYPES);

export const INVOICE_GENERATION_STATUSES = {
  PENDING: 'PENDING',
  GENERATING: 'GENERATING',
  READY: 'READY',
  FAILED: 'FAILED',
  VOIDED: 'VOIDED',
};

export const INVOICE_GENERATION_STATUS_VALUES = Object.values(INVOICE_GENERATION_STATUSES);

export const INVOICE_PREFIX = 'GV';
export const INVOICE_NUMBER_REGEX = /^GV\/\d{2}-\d{2}\/\d{6}$/;
export const INVOICE_TEMPLATE_VERSION = 'v1';
export const INVOICE_GENERATION_LEASE_MS = 5 * 60 * 1000;
export const INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS = 300;
export const MAX_INVOICE_PDF_BYTES = 5 * 1024 * 1024;
export const SAC_CODE_REGEX = /^[0-9]{4,8}$/;

export const INDIAN_STATE_MAP = Object.freeze({
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  10: 'Bihar',
  11: 'Sikkim',
  12: 'Arunachal Pradesh',
  13: 'Nagaland',
  14: 'Manipur',
  15: 'Mizoram',
  16: 'Tripura',
  17: 'Meghalaya',
  18: 'Assam',
  19: 'West Bengal',
  20: 'Jharkhand',
  21: 'Odisha',
  22: 'Chhattisgarh',
  23: 'Madhya Pradesh',
  24: 'Gujarat',
  26: 'Dadra and Nagar Haveli and Daman and Diu',
  27: 'Maharashtra',
  29: 'Karnataka',
  30: 'Goa',
  31: 'Lakshadweep',
  32: 'Kerala',
  33: 'Tamil Nadu',
  34: 'Puducherry',
  35: 'Andaman and Nicobar Islands',
  36: 'Telangana',
  37: 'Andhra Pradesh',
  38: 'Ladakh',
});

const STATE_NAME_ALIASES = Object.freeze({
  'jammu & kashmir': '01',
  orissa: '21',
  uttaranchal: '05',
  pondicherry: '34',
  'nct of delhi': '07',
  'new delhi': '07',
  'daman and diu': '26',
  'dadra and nagar haveli': '26',
  'andaman & nicobar islands': '35',
  jk: '01',
  hp: '02',
  pb: '03',
  ch: '04',
  uk: '05',
  hr: '06',
  dl: '07',
  rj: '08',
  up: '09',
  br: '10',
  sk: '11',
  ar: '12',
  nl: '13',
  mn: '14',
  mz: '15',
  tr: '16',
  ml: '17',
  as: '18',
  wb: '19',
  jh: '20',
  od: '21',
  or: '21',
  cg: '22',
  mp: '23',
  gj: '24',
  mh: '27',
  ka: '29',
  ga: '30',
  kl: '32',
  tn: '33',
  ts: '36',
  ap: '37',
});

const NORMALIZED_NAME_TO_CODE = new Map([
  ...Object.entries(INDIAN_STATE_MAP).map(([code, name]) => [name.toLowerCase(), code]),
  ...Object.entries(STATE_NAME_ALIASES),
]);

export const resolveIndianStateInfo = (stateInput) => {
  if (!stateInput || typeof stateInput !== 'string') return null;
  const trimmed = stateInput.trim();
  if (!trimmed) return null;

  if (/^\d{2}$/.test(trimmed) && INDIAN_STATE_MAP[trimmed]) {
    return { stateCode: trimmed, stateName: INDIAN_STATE_MAP[trimmed] };
  }

  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const code = NORMALIZED_NAME_TO_CODE.get(normalized);
  if (!code) return null;

  return { stateCode: code, stateName: INDIAN_STATE_MAP[code] };
};

export default {
  SHIPPING_COD_TAX_MODES,
  TAX_ROUNDING_MODES,
  SUPPLY_TYPES,
  INVOICE_DOCUMENT_TYPES,
  INVOICE_DOCUMENT_TYPE_VALUES,
  INVOICE_GENERATION_STATUSES,
  INVOICE_GENERATION_STATUS_VALUES,
  INVOICE_PREFIX,
  INVOICE_NUMBER_REGEX,
  INVOICE_TEMPLATE_VERSION,
  INVOICE_GENERATION_LEASE_MS,
  INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
  MAX_INVOICE_PDF_BYTES,
  SAC_CODE_REGEX,
  INDIAN_STATE_MAP,
  resolveIndianStateInfo,
};
