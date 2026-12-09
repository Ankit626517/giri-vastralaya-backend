import mongoose from 'mongoose';

import {
  CALCULATION_TYPES,
  DEFAULT_SHIPPING_LIMIT,
  DEFAULT_SHIPPING_PAGE,
  INDIAN_PINCODE_REGEX,
  MAX_BULK_CSV_ROWS,
  SERVER_MANAGED_SHIPPING_FIELDS,
  SHIPPING_ZONE_SCOPES,
} from '../constants/shipping-constants.js';
import ShippingPincode from '../models/shipping-pincode-model.js';
import ShippingRate from '../models/shipping-rate-model.js';
import ShippingZone from '../models/shipping-zone-model.js';

import { AppError } from '../utils/app-error.js';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const assertNoServerManagedFields = (payload) => {
  if (!payload || typeof payload !== 'object') return;
  for (const field of SERVER_MANAGED_SHIPPING_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      throw new AppError(
        `Field '${field}' is server-managed and cannot be modified by client`,
        400,
        'VALIDATION_ERROR',
      );
    }
  }
};

const formatZone = (doc) => {
  const z = doc?.toObject ? doc.toObject() : doc;
  return {
    id: z._id.toString(),
    name: z.name,
    code: z.code,
    description: z.description ?? '',
    countryCode: z.countryCode,
    scope: z.scope,
    states: z.states || [],
    priority: z.priority,
    isActive: z.isActive,
    isDeleted: z.isDeleted,
    deletedAt: z.deletedAt ?? null,
    createdBy: z.createdBy ? z.createdBy.toString() : null,
    updatedBy: z.updatedBy ? z.updatedBy.toString() : null,
    createdAt: z.createdAt,
    updatedAt: z.updatedAt,
  };
};

const formatPincode = (doc) => {
  const p = doc?.toObject ? doc.toObject() : doc;
  return {
    id: p._id.toString(),
    pincode: p.pincode,
    city: p.city,
    district: p.district ?? null,
    state: p.state,
    countryCode: p.countryCode,
    shippingZone:
      p.shippingZone && typeof p.shippingZone === 'object' && p.shippingZone.code
        ? {
            id: p.shippingZone._id.toString(),
            name: p.shippingZone.name,
            code: p.shippingZone.code,
          }
        : p.shippingZone?.toString() || null,
    isServiceable: p.isServiceable,
    codAvailable: p.codAvailable,
    isActive: p.isActive,
    createdBy: p.createdBy ? p.createdBy.toString() : null,
    updatedBy: p.updatedBy ? p.updatedBy.toString() : null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
};

const formatRate = (doc) => {
  const r = doc?.toObject ? doc.toObject() : doc;
  return {
    id: r._id.toString(),
    shippingZone:
      r.shippingZone && typeof r.shippingZone === 'object' && r.shippingZone.code
        ? {
            id: r.shippingZone._id.toString(),
            name: r.shippingZone.name,
            code: r.shippingZone.code,
          }
        : r.shippingZone?.toString() || null,
    name: r.name,
    code: r.code,
    deliveryType: r.deliveryType,
    calculationType: r.calculationType,
    baseCharge: r.baseCharge,
    baseWeightGrams: r.baseWeightGrams ?? null,
    additionalWeightStepGrams: r.additionalWeightStepGrams ?? null,
    additionalWeightCharge: r.additionalWeightCharge ?? null,
    maxSupportedWeightGrams: r.maxSupportedWeightGrams ?? null,
    freeShippingEligible: r.freeShippingEligible,
    codAvailable: r.codAvailable,
    minDeliveryDays: r.minDeliveryDays,
    maxDeliveryDays: r.maxDeliveryDays,
    isActive: r.isActive,
    isDeleted: r.isDeleted,
    deletedAt: r.deletedAt ?? null,
    createdBy: r.createdBy ? r.createdBy.toString() : null,
    updatedBy: r.updatedBy ? r.updatedBy.toString() : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
};

// ========================
// Shipping Zones
// ========================
export const createShippingZone = async (payload, adminId) => {
  assertNoServerManagedFields(payload);
  try {
    const zone = await ShippingZone.create({
      ...payload,
      code: payload.code.trim().toUpperCase(),
      isDeleted: false,
      deletedAt: null,
      createdBy: adminId,
      updatedBy: adminId,
    });
    return formatZone(zone);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError(
        'A shipping zone with this code already exists',
        409,
        'SHIPPING_ZONE_ALREADY_EXISTS',
      );
    }
    throw err;
  }
};

export const listShippingZones = async ({
  page = DEFAULT_SHIPPING_PAGE,
  limit = DEFAULT_SHIPPING_LIMIT,
  search,
  scope,
  isActive,
} = {}) => {
  const filter = { isDeleted: false };
  if (scope) filter.scope = scope;
  if (isActive !== undefined) filter.isActive = isActive;
  if (search) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { code: { $regex: escaped, $options: 'i' } },
    ];
  }

  const skip = (page - 1) * limit;
  const [zones, total] = await Promise.all([
    ShippingZone.find(filter).sort({ priority: -1, _id: 1 }).skip(skip).limit(limit).lean(),
    ShippingZone.countDocuments(filter),
  ]);

  return {
    zones: zones.map(formatZone),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
  };
};

export const getShippingZoneById = async (id) => {
  const zone = await ShippingZone.findOne({ _id: id, isDeleted: false }).lean();
  if (!zone) {
    throw new AppError('Shipping zone not found', 404, 'SHIPPING_ZONE_NOT_FOUND');
  }
  return formatZone(zone);
};

export const updateShippingZone = async (id, updates, adminId) => {
  assertNoServerManagedFields(updates);
  const existing = await ShippingZone.findOne({ _id: id, isDeleted: false });
  if (!existing) {
    throw new AppError('Shipping zone not found', 404, 'SHIPPING_ZONE_NOT_FOUND');
  }

  const mergedScope = updates.scope ?? existing.scope;
  const mergedStates = updates.states !== undefined ? updates.states : existing.states;
  if (mergedScope === SHIPPING_ZONE_SCOPES.STATES && (!mergedStates || mergedStates.length === 0)) {
    throw new AppError(
      'At least one state is required for states-scoped shipping zones',
      400,
      'VALIDATION_ERROR',
    );
  }

  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.code !== undefined) existing.code = updates.code.trim().toUpperCase();
  if (updates.description !== undefined) existing.description = updates.description;
  if (updates.countryCode !== undefined) existing.countryCode = updates.countryCode;
  if (updates.scope !== undefined) existing.scope = updates.scope;
  if (updates.states !== undefined) existing.states = updates.states;
  if (updates.priority !== undefined) existing.priority = updates.priority;
  if (updates.isActive !== undefined) existing.isActive = updates.isActive;
  existing.updatedBy = adminId;

  try {
    const saved = await existing.save();
    return formatZone(saved);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError(
        'A shipping zone with this code already exists',
        409,
        'SHIPPING_ZONE_ALREADY_EXISTS',
      );
    }
    throw err;
  }
};

export const softDeleteShippingZone = async (id, adminId) => {
  const existing = await ShippingZone.findOne({ _id: id, isDeleted: false }).lean();
  if (!existing) {
    throw new AppError('Shipping zone not found', 404, 'SHIPPING_ZONE_NOT_FOUND');
  }

  const [pincodeCount, rateCount] = await Promise.all([
    ShippingPincode.countDocuments({ shippingZone: id }),
    ShippingRate.countDocuments({ shippingZone: id, isDeleted: false }),
  ]);

  if (pincodeCount > 0 || rateCount > 0) {
    throw new AppError(
      'Cannot delete shipping zone while dependent pincodes or rates exist',
      400,
      'SHIPPING_ZONE_HAS_DEPENDENCIES',
    );
  }

  const deleted = await ShippingZone.findOneAndUpdate(
    { _id: id, isDeleted: false },
    {
      $set: {
        isDeleted: true,
        isActive: false,
        deletedAt: new Date(),
        updatedBy: adminId,
      },
    },
    { returnDocument: 'after' },
  ).lean();

  return formatZone(deleted);
};

// ========================
// Shipping Pincodes
// ========================
const assertActiveZoneExists = async (zoneId) => {
  const zone = await ShippingZone.findOne({ _id: zoneId, isDeleted: false }).lean();
  if (!zone) {
    throw new AppError('Referenced shipping zone not found', 400, 'SHIPPING_ZONE_NOT_FOUND');
  }
  return zone;
};

export const createShippingPincode = async (payload, adminId) => {
  assertNoServerManagedFields(payload);
  await assertActiveZoneExists(payload.shippingZone);

  try {
    const doc = await ShippingPincode.create({
      ...payload,
      createdBy: adminId,
      updatedBy: adminId,
    });
    return formatPincode(doc);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError('This pincode is already registered', 409, 'PINCODE_ALREADY_EXISTS');
    }
    throw err;
  }
};

export const listShippingPincodes = async ({
  page = DEFAULT_SHIPPING_PAGE,
  limit = DEFAULT_SHIPPING_LIMIT,
  search,
  shippingZone,
  isServiceable,
  codAvailable,
  isActive,
} = {}) => {
  const filter = {};
  if (shippingZone) filter.shippingZone = shippingZone;
  if (isServiceable !== undefined) filter.isServiceable = isServiceable;
  if (codAvailable !== undefined) filter.codAvailable = codAvailable;
  if (isActive !== undefined) filter.isActive = isActive;
  if (search) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { pincode: { $regex: escaped, $options: 'i' } },
      { city: { $regex: escaped, $options: 'i' } },
      { state: { $regex: escaped, $options: 'i' } },
    ];
  }

  const skip = (page - 1) * limit;
  const [pincodes, total] = await Promise.all([
    ShippingPincode.find(filter)
      .populate('shippingZone', 'name code')
      .sort({ pincode: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ShippingPincode.countDocuments(filter),
  ]);

  return {
    pincodes: pincodes.map(formatPincode),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
  };
};

export const getShippingPincodeById = async (id) => {
  const doc = await ShippingPincode.findById(id).populate('shippingZone', 'name code').lean();
  if (!doc) {
    throw new AppError('Shipping pincode not found', 404, 'PINCODE_NOT_FOUND');
  }
  return formatPincode(doc);
};

export const updateShippingPincode = async (id, updates, adminId) => {
  assertNoServerManagedFields(updates);
  const existing = await ShippingPincode.findById(id);
  if (!existing) {
    throw new AppError('Shipping pincode not found', 404, 'PINCODE_NOT_FOUND');
  }

  if (updates.shippingZone !== undefined) {
    await assertActiveZoneExists(updates.shippingZone);
    existing.shippingZone = updates.shippingZone;
  }
  if (updates.pincode !== undefined) existing.pincode = updates.pincode;
  if (updates.city !== undefined) existing.city = updates.city;
  if (updates.district !== undefined) existing.district = updates.district;
  if (updates.state !== undefined) existing.state = updates.state;
  if (updates.countryCode !== undefined) existing.countryCode = updates.countryCode;
  if (updates.isServiceable !== undefined) existing.isServiceable = updates.isServiceable;
  if (updates.codAvailable !== undefined) existing.codAvailable = updates.codAvailable;
  if (updates.isActive !== undefined) existing.isActive = updates.isActive;
  existing.updatedBy = adminId;

  try {
    const saved = await existing.save();
    return formatPincode(saved);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError('This pincode is already registered', 409, 'PINCODE_ALREADY_EXISTS');
    }
    throw err;
  }
};

export const deleteShippingPincode = async (id) => {
  const existing = await ShippingPincode.findById(id).lean();
  if (!existing) {
    throw new AppError('Shipping pincode not found', 404, 'PINCODE_NOT_FOUND');
  }
  if (!existing.isServiceable) {
    throw new AppError(
      'Cannot delete an explicitly blocked pincode; unblock or deactivate it instead',
      400,
      'CANNOT_DELETE_BLOCKED_PINCODE',
    );
  }
  await ShippingPincode.deleteOne({ _id: id });
  return { id: existing._id.toString(), pincode: existing.pincode };
};

const parseBooleanFlag = (val, defaultVal = true) => {
  if (val === undefined || val === null || val === '') return defaultVal;
  const lower = String(val).trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return null;
};

export const bulkImportPincodes = async ({ csvText, dryRun = true, adminId }) => {
  if (!csvText || typeof csvText !== 'string' || !csvText.trim()) {
    throw new AppError('CSV content is empty', 400, 'VALIDATION_ERROR');
  }

  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new AppError(
      'CSV must include a header row and at least one data row',
      400,
      'VALIDATION_ERROR',
    );
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_BULK_CSV_ROWS) {
    throw new AppError(
      `CSV exceeds maximum allowed ${MAX_BULK_CSV_ROWS} rows`,
      400,
      'CSV_ROW_LIMIT_EXCEEDED',
    );
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const requiredHeaders = ['pincode', 'city', 'state', 'shippingZoneCode'];
  for (const h of requiredHeaders) {
    if (!headers.includes(h)) {
      throw new AppError(`Missing required CSV header '${h}'`, 400, 'VALIDATION_ERROR');
    }
  }

  const zones = await ShippingZone.find({ isDeleted: false }).select('_id code').lean();
  const zoneMap = new Map(zones.map((z) => [z.code, z._id]));

  const seenPincodes = new Set();
  const parsedRows = [];
  const errors = [];

  for (let idx = 0; idx < dataLines.length; idx += 1) {
    const rowNum = idx + 2;
    const cols = dataLines[idx].split(',').map((c) => c.trim());
    const row = {};
    headers.forEach((h, colIdx) => {
      row[h] = cols[colIdx] ?? '';
    });

    const rowErrors = [];
    if (!INDIAN_PINCODE_REGEX.test(row.pincode)) {
      rowErrors.push('Invalid 6-digit Indian pincode');
    } else if (seenPincodes.has(row.pincode)) {
      rowErrors.push(`Duplicate pincode '${row.pincode}' in CSV`);
    }
    seenPincodes.add(row.pincode);

    if (!row.city) rowErrors.push('city is required');
    if (!row.state) rowErrors.push('state is required');

    const zoneCode = (row.shippingZoneCode || '').toUpperCase();
    const zoneId = zoneMap.get(zoneCode);
    if (!zoneId) {
      rowErrors.push(`Unknown shippingZoneCode '${row.shippingZoneCode}'`);
    }

    const isServiceable = parseBooleanFlag(row.isServiceable, true);
    const codAvailable = parseBooleanFlag(row.codAvailable, true);
    const isActive = parseBooleanFlag(row.isActive, true);
    if (isServiceable === null) rowErrors.push('Invalid isServiceable boolean');
    if (codAvailable === null) rowErrors.push('Invalid codAvailable boolean');
    if (isActive === null) rowErrors.push('Invalid isActive boolean');

    if (rowErrors.length > 0) {
      errors.push({ row: rowNum, pincode: row.pincode || null, errors: rowErrors });
    } else {
      parsedRows.push({
        pincode: row.pincode,
        city: row.city,
        district: row.district || null,
        state: row.state,
        countryCode: 'IN',
        shippingZone: zoneId,
        isServiceable,
        codAvailable,
        isActive,
        createdBy: adminId,
        updatedBy: adminId,
      });
    }
  }

  // Check existing pincodes in DB
  if (parsedRows.length > 0) {
    const existingPincodes = await ShippingPincode.find({
      pincode: { $in: parsedRows.map((r) => r.pincode) },
    })
      .select('pincode')
      .lean();
    const existingSet = new Set(existingPincodes.map((p) => p.pincode));
    for (const r of parsedRows) {
      if (existingSet.has(r.pincode)) {
        errors.push({
          row: null,
          pincode: r.pincode,
          errors: [`Pincode '${r.pincode}' already exists in database`],
        });
      }
    }
  }

  let createdCount = 0;
  if (!dryRun && errors.length === 0 && parsedRows.length > 0) {
    const canUseTransaction =
      mongoose.connection?.readyState === 1 && typeof mongoose.startSession === 'function';

    if (canUseTransaction) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const inserted = await ShippingPincode.insertMany(parsedRows, {
            session,
            ordered: true,
          });
          createdCount = inserted.length;
        });
      } catch (err) {
        if (err.code === 11000) {
          throw new AppError(
            'Bulk import aborted due to concurrent duplicate pincode; no rows were persisted',
            409,
            'PINCODE_ALREADY_EXISTS',
          );
        }
        throw err;
      } finally {
        await session.endSession();
      }
    } else {
      try {
        const inserted = await ShippingPincode.insertMany(parsedRows, { ordered: true });
        createdCount = inserted.length;
      } catch (err) {
        if (err.code === 11000) {
          throw new AppError(
            'Bulk import aborted due to concurrent duplicate pincode',
            409,
            'PINCODE_ALREADY_EXISTS',
          );
        }
        throw err;
      }
    }
  }

  return {
    dryRun,
    summary: {
      totalRows: dataLines.length,
      validRows: errors.length === 0 ? parsedRows.length : parsedRows.length,
      errorCount: errors.length,
      createdCount,
    },
    errors,
  };
};

// ========================
// Shipping Rates
// ========================
const validateMergedRateState = (merged) => {
  if (merged.maxDeliveryDays < merged.minDeliveryDays) {
    throw new AppError('maxDeliveryDays must be >= minDeliveryDays', 400, 'VALIDATION_ERROR');
  }
  if (merged.calculationType === CALCULATION_TYPES.WEIGHT_BASED) {
    if (!merged.baseWeightGrams || merged.baseWeightGrams < 1) {
      throw new AppError(
        'baseWeightGrams is required for weight_based rates',
        400,
        'VALIDATION_ERROR',
      );
    }
    if (!merged.additionalWeightStepGrams || merged.additionalWeightStepGrams < 1) {
      throw new AppError(
        'additionalWeightStepGrams is required for weight_based rates',
        400,
        'VALIDATION_ERROR',
      );
    }
    if (merged.additionalWeightCharge === null || merged.additionalWeightCharge === undefined) {
      throw new AppError(
        'additionalWeightCharge is required for weight_based rates',
        400,
        'VALIDATION_ERROR',
      );
    }
    if (
      merged.maxSupportedWeightGrams !== null &&
      merged.maxSupportedWeightGrams !== undefined &&
      merged.maxSupportedWeightGrams < merged.baseWeightGrams
    ) {
      throw new AppError(
        'maxSupportedWeightGrams cannot be less than baseWeightGrams',
        400,
        'VALIDATION_ERROR',
      );
    }
  }
};

export const createShippingRate = async (payload, adminId) => {
  assertNoServerManagedFields(payload);
  await assertActiveZoneExists(payload.shippingZone);
  validateMergedRateState(payload);

  try {
    const rate = await ShippingRate.create({
      ...payload,
      code: payload.code.trim().toUpperCase(),
      isDeleted: false,
      deletedAt: null,
      createdBy: adminId,
      updatedBy: adminId,
    });
    return formatRate(rate);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError(
        'A shipping rate with this code already exists in this zone',
        409,
        'SHIPPING_RATE_ALREADY_EXISTS',
      );
    }
    throw err;
  }
};

export const listShippingRates = async ({
  page = DEFAULT_SHIPPING_PAGE,
  limit = DEFAULT_SHIPPING_LIMIT,
  shippingZone,
  deliveryType,
  calculationType,
  isActive,
} = {}) => {
  const filter = { isDeleted: false };
  if (shippingZone) filter.shippingZone = shippingZone;
  if (deliveryType) filter.deliveryType = deliveryType;
  if (calculationType) filter.calculationType = calculationType;
  if (isActive !== undefined) filter.isActive = isActive;

  const skip = (page - 1) * limit;
  const [rates, total] = await Promise.all([
    ShippingRate.find(filter)
      .populate('shippingZone', 'name code')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ShippingRate.countDocuments(filter),
  ]);

  return {
    rates: rates.map(formatRate),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
  };
};

export const getShippingRateById = async (id) => {
  const rate = await ShippingRate.findOne({ _id: id, isDeleted: false })
    .populate('shippingZone', 'name code')
    .lean();
  if (!rate) {
    throw new AppError('Shipping rate not found', 404, 'SHIPPING_RATE_NOT_FOUND');
  }
  return formatRate(rate);
};

export const updateShippingRate = async (id, updates, adminId) => {
  assertNoServerManagedFields(updates);
  const existing = await ShippingRate.findOne({ _id: id, isDeleted: false });
  if (!existing) {
    throw new AppError('Shipping rate not found', 404, 'SHIPPING_RATE_NOT_FOUND');
  }

  if (updates.shippingZone !== undefined) {
    await assertActiveZoneExists(updates.shippingZone);
  }

  const merged = {
    calculationType: updates.calculationType ?? existing.calculationType,
    baseWeightGrams:
      updates.baseWeightGrams !== undefined ? updates.baseWeightGrams : existing.baseWeightGrams,
    additionalWeightStepGrams:
      updates.additionalWeightStepGrams !== undefined
        ? updates.additionalWeightStepGrams
        : existing.additionalWeightStepGrams,
    additionalWeightCharge:
      updates.additionalWeightCharge !== undefined
        ? updates.additionalWeightCharge
        : existing.additionalWeightCharge,
    maxSupportedWeightGrams:
      updates.maxSupportedWeightGrams !== undefined
        ? updates.maxSupportedWeightGrams
        : existing.maxSupportedWeightGrams,
    minDeliveryDays: updates.minDeliveryDays ?? existing.minDeliveryDays,
    maxDeliveryDays: updates.maxDeliveryDays ?? existing.maxDeliveryDays,
  };
  validateMergedRateState(merged);

  Object.assign(existing, updates);
  if (updates.code !== undefined) existing.code = updates.code.trim().toUpperCase();
  existing.updatedBy = adminId;

  try {
    const saved = await existing.save();
    return formatRate(saved);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError(
        'A shipping rate with this code already exists in this zone',
        409,
        'SHIPPING_RATE_ALREADY_EXISTS',
      );
    }
    throw err;
  }
};

export const softDeleteShippingRate = async (id, adminId) => {
  const deleted = await ShippingRate.findOneAndUpdate(
    { _id: id, isDeleted: false },
    {
      $set: {
        isDeleted: true,
        isActive: false,
        deletedAt: new Date(),
        updatedBy: adminId,
      },
    },
    { returnDocument: 'after' },
  ).lean();

  if (!deleted) {
    throw new AppError('Shipping rate not found', 404, 'SHIPPING_RATE_NOT_FOUND');
  }

  return formatRate(deleted);
};

export default {
  createShippingZone,
  listShippingZones,
  getShippingZoneById,
  updateShippingZone,
  softDeleteShippingZone,
  createShippingPincode,
  listShippingPincodes,
  getShippingPincodeById,
  updateShippingPincode,
  deleteShippingPincode,
  bulkImportPincodes,
  createShippingRate,
  listShippingRates,
  getShippingRateById,
  updateShippingRate,
  softDeleteShippingRate,
};
