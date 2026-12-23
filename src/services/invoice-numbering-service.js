import { ORDER_NUMBER_MAX_RETRIES, ORDER_NUMBER_TIMEZONE } from '../constants/order-constants.js';
import { INVOICE_PREFIX } from '../constants/tax-constants.js';
import Counter from '../models/counter-model.js';
import { AppError } from '../utils/app-error.js';

/**
 * Computes Indian Financial Year (April 1 to March 31) in Asia/Kolkata as YY-YY (e.g. "26-27").
 */
export const getIndianFinancialYear = (dateInput = new Date()) => {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ORDER_NUMBER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const year = Number(map.year);
  const month = Number(map.month);

  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;

  const yy1 = String(startYear).slice(-2);
  const yy2 = String(endYear).slice(-2);
  return `${yy1}-${yy2}`;
};

/**
 * Atomically allocates a unique sequential invoice number (`GV/26-27/000001`).
 * Sequence numbers are not guaranteed gapless if an outer allocation aborts,
 * and failed allocations are never reused.
 */
export const allocateInvoiceNumber = async ({
  prefix = INVOICE_PREFIX,
  date = new Date(),
  session = null,
} = {}) => {
  const safePrefix =
    String(prefix || INVOICE_PREFIX)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || INVOICE_PREFIX;
  const financialYear = getIndianFinancialYear(date);
  const counterId = `invoice_number:${safePrefix}:${financialYear}`;

  for (let attempt = 1; attempt <= ORDER_NUMBER_MAX_RETRIES; attempt += 1) {
    try {
      const counter = await Counter.findOneAndUpdate(
        { _id: counterId },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session: session || undefined },
      ).lean();

      const seqStr = String(counter.seq).padStart(6, '0');
      return {
        invoiceNumber: `${safePrefix}/${financialYear}/${seqStr}`,
        financialYear,
      };
    } catch (err) {
      if (err.code === 11000 && attempt < ORDER_NUMBER_MAX_RETRIES) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(
    'Failed to allocate unique invoice number after retries',
    500,
    'INVOICE_NUMBER_GENERATION_FAILED',
  );
};

export default {
  getIndianFinancialYear,
  allocateInvoiceNumber,
};
