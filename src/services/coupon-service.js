import {
  COUPON_LIFECYCLE_STATUS,
  COUPON_SORT_FIELDS,
  COUPON_TYPES,
  COUPON_USAGE_STATUSES,
  DEFAULT_COUPON_LIMIT,
  DEFAULT_COUPON_PAGE,
  IST_TIMEZONE,
  MAX_PERCENT_VALUE,
  MIN_PERCENT_VALUE,
  SERVER_MANAGED_COUPON_FIELDS,
} from '../constants/coupon-constants.js';
import Coupon from '../models/coupon-model.js';
import CouponUsage from '../models/coupon-usage-model.js';
import { AppError } from '../utils/app-error.js';
import { getCartWithLivePrices } from './cart-service.js';

export const normalizeCouponCode = (code) => {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase();
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Formats a UTC Date into an ISO-8601 IST (+05:30) timestamp string for Indian storefront display.
 */
export const formatDateIST = (dateInput) => {
  if (!dateInput) return null;
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  const hour = map.hour === '24' ? '00' : map.hour;
  const ms = String(date.getUTCMilliseconds()).padStart(3, '0');
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}.${ms}+05:30`;
};

/**
 * Derives authoritative server-side lifecycle status in strict priority order:
 * 1. DELETED
 * 2. INACTIVE
 * 3. EXPIRED
 * 4. SCHEDULED
 * 5. USAGE_EXHAUSTED
 * 6. ACTIVE
 */
export const deriveCouponStatus = (coupon, currentTime = new Date()) => {
  const now = currentTime instanceof Date ? currentTime : new Date(currentTime);

  if (coupon.isDeleted) {
    return COUPON_LIFECYCLE_STATUS.DELETED;
  }
  if (!coupon.isActive) {
    return COUPON_LIFECYCLE_STATUS.INACTIVE;
  }

  const expiresAt = coupon.expiresAt ? new Date(coupon.expiresAt) : null;
  if (expiresAt && now >= expiresAt) {
    return COUPON_LIFECYCLE_STATUS.EXPIRED;
  }

  const startsAt = coupon.startsAt ? new Date(coupon.startsAt) : null;
  if (startsAt && now < startsAt) {
    return COUPON_LIFECYCLE_STATUS.SCHEDULED;
  }

  const effectiveUsedCount = (coupon.usedCount ?? 0) + (coupon.reservedCount ?? 0);
  if (
    coupon.totalUsageLimit !== null &&
    coupon.totalUsageLimit !== undefined &&
    effectiveUsedCount >= coupon.totalUsageLimit
  ) {
    return COUPON_LIFECYCLE_STATUS.USAGE_EXHAUSTED;
  }

  return COUPON_LIFECYCLE_STATUS.ACTIVE;
};

const assertNoServerManagedFields = (payload) => {
  if (!payload || typeof payload !== 'object') return;
  for (const field of SERVER_MANAGED_COUPON_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      throw new AppError(
        `Field '${field}' is server-managed and cannot be set by client`,
        400,
        'VALIDATION_ERROR',
      );
    }
  }
};

const validateMergedCouponState = ({
  type,
  value,
  startsAt,
  expiresAt,
  totalUsageLimit,
  usedCount = 0,
}) => {
  if (type === COUPON_TYPES.PERCENT) {
    if (!Number.isInteger(value) || value < MIN_PERCENT_VALUE || value > MAX_PERCENT_VALUE) {
      throw new AppError(
        `Percent coupon value must be an integer between ${MIN_PERCENT_VALUE} and ${MAX_PERCENT_VALUE}`,
        400,
        'COUPON_INVALID_VALUE',
      );
    }
  } else if (type === COUPON_TYPES.FLAT) {
    if (!Number.isInteger(value) || value < 1) {
      throw new AppError(
        'Flat coupon value must be a positive integer in paise',
        400,
        'COUPON_INVALID_VALUE',
      );
    }
  } else {
    throw new AppError('Invalid coupon type', 400, 'COUPON_INVALID_VALUE');
  }

  if (!startsAt || !expiresAt) {
    throw new AppError(
      'Both startsAt and expiresAt timestamps are required',
      400,
      'VALIDATION_ERROR',
    );
  }

  if (new Date(expiresAt) <= new Date(startsAt)) {
    throw new AppError(
      'Expiry timestamp must be later than start timestamp',
      400,
      'VALIDATION_ERROR',
    );
  }

  if (totalUsageLimit !== null && totalUsageLimit !== undefined && totalUsageLimit < usedCount) {
    throw new AppError(
      `Total usage limit (${totalUsageLimit}) cannot be reduced below recorded usage (${usedCount})`,
      400,
      'COUPON_INVALID_VALUE',
    );
  }
};

export const formatCoupon = (coupon, currentTime = new Date()) => {
  const doc = coupon?.toObject ? coupon.toObject() : coupon;
  const usedCount = doc.usedCount ?? 0;
  const reservedCount = doc.reservedCount ?? 0;
  const totalUsageLimit = doc.totalUsageLimit ?? null;
  const remainingUsageCount =
    totalUsageLimit === null ? null : Math.max(0, totalUsageLimit - (usedCount + reservedCount));

  return {
    id: doc._id.toString(),
    name: doc.name,
    description: doc.description ?? '',
    code: doc.code,
    type: doc.type,
    value: doc.value,
    minOrderAmount: doc.minOrderAmount,
    maxDiscount: doc.maxDiscount ?? null,
    startsAt: doc.startsAt,
    expiresAt: doc.expiresAt,
    startsAtIst: formatDateIST(doc.startsAt),
    expiresAtIst: formatDateIST(doc.expiresAt),
    totalUsageLimit,
    perUserLimit: doc.perUserLimit ?? null,
    usedCount,
    reservedCount,
    remainingUsageCount,
    effectiveStatus: deriveCouponStatus(doc, currentTime),
    isActive: doc.isActive,
    isDeleted: doc.isDeleted,
    deletedAt: doc.deletedAt ?? null,
    createdBy: doc.createdBy ? doc.createdBy.toString() : null,
    updatedBy: doc.updatedBy ? doc.updatedBy.toString() : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

export const calculateCouponDiscount = ({ coupon, cartSubtotal }) => {
  if (!Number.isInteger(cartSubtotal) || cartSubtotal < 0) {
    throw new AppError('Cart subtotal must be a non-negative integer', 400, 'COUPON_INVALID_VALUE');
  }

  let discount;
  if (coupon.type === COUPON_TYPES.PERCENT) {
    discount = Math.floor((cartSubtotal * coupon.value) / 100);
    if (coupon.maxDiscount !== null && coupon.maxDiscount !== undefined) {
      discount = Math.min(discount, coupon.maxDiscount);
    }
  } else if (coupon.type === COUPON_TYPES.FLAT) {
    discount = coupon.value;
  } else {
    throw new AppError('Invalid coupon type', 400, 'COUPON_INVALID_VALUE');
  }

  discount = Math.max(0, Math.min(discount, cartSubtotal));
  const discountedSubtotal = Math.max(0, cartSubtotal - discount);

  return {
    discount,
    discountedSubtotal,
  };
};

export const createCoupon = async (payload, adminId) => {
  assertNoServerManagedFields(payload);

  const normalizedCode = normalizeCouponCode(payload.code);
  validateMergedCouponState({
    type: payload.type,
    value: payload.value,
    startsAt: payload.startsAt,
    expiresAt: payload.expiresAt,
    totalUsageLimit: payload.totalUsageLimit,
    usedCount: 0,
  });

  try {
    const coupon = await Coupon.create({
      name: payload.name,
      description: payload.description ?? '',
      code: normalizedCode,
      type: payload.type,
      value: payload.value,
      minOrderAmount: payload.minOrderAmount ?? 0,
      maxDiscount: payload.maxDiscount ?? null,
      startsAt: payload.startsAt,
      expiresAt: payload.expiresAt,
      totalUsageLimit: payload.totalUsageLimit ?? null,
      perUserLimit: payload.perUserLimit ?? null,
      usedCount: 0,
      isActive: payload.isActive ?? true,
      isDeleted: false,
      deletedAt: null,
      createdBy: adminId,
      updatedBy: adminId,
    });

    return formatCoupon(coupon);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError('A coupon with this code already exists', 409, 'COUPON_ALREADY_EXISTS');
    }
    throw err;
  }
};

export const listCouponsAdmin = async ({
  page = DEFAULT_COUPON_PAGE,
  limit = DEFAULT_COUPON_LIMIT,
  search,
  status,
  sortBy = 'createdAt',
  sortOrder = 'desc',
  currentTime,
} = {}) => {
  const filter = { isDeleted: false };

  if (search) {
    const normalizedSearch = normalizeCouponCode(search);
    if (normalizedSearch) {
      filter.code = { $regex: escapeRegex(normalizedSearch), $options: 'i' };
    }
  }

  const now = currentTime ? new Date(currentTime) : new Date();
  if (status === 'inactive') {
    filter.isActive = false;
  } else if (status === 'expired') {
    filter.isActive = true;
    filter.expiresAt = { $lte: now };
  } else if (status === 'scheduled') {
    filter.isActive = true;
    filter.expiresAt = { $gt: now };
    filter.startsAt = { $gt: now };
  } else if (status === 'usage_exhausted') {
    filter.isActive = true;
    filter.expiresAt = { $gt: now };
    filter.startsAt = { $lte: now };
    filter.totalUsageLimit = { $ne: null };
    filter.$expr = {
      $gte: [{ $add: ['$usedCount', { $ifNull: ['$reservedCount', 0] }] }, '$totalUsageLimit'],
    };
  } else if (status === 'active') {
    filter.isActive = true;
    filter.startsAt = { $lte: now };
    filter.expiresAt = { $gt: now };
    filter.$or = [
      { totalUsageLimit: null },
      {
        $expr: {
          $lt: [{ $add: ['$usedCount', { $ifNull: ['$reservedCount', 0] }] }, '$totalUsageLimit'],
        },
      },
    ];
  }

  const resolvedSortField = COUPON_SORT_FIELDS.includes(sortBy) ? sortBy : 'createdAt';
  const dir = sortOrder === 'asc' ? 1 : -1;
  const sort = { [resolvedSortField]: dir, _id: dir };

  const skip = (page - 1) * limit;

  const [coupons, total] = await Promise.all([
    Coupon.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Coupon.countDocuments(filter),
  ]);

  return {
    coupons: coupons.map((c) => formatCoupon(c, now)),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const getCouponByIdAdmin = async (couponId, currentTime = new Date()) => {
  const coupon = await Coupon.findOne({ _id: couponId, isDeleted: false }).lean();
  if (!coupon) {
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }

  return formatCoupon(coupon, currentTime);
};

export const updateCoupon = async (couponId, updates, adminId) => {
  assertNoServerManagedFields(updates);

  const existing = await Coupon.findOne({ _id: couponId, isDeleted: false });
  if (!existing) {
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }

  const mergedType = updates.type !== undefined ? updates.type : existing.type;
  const mergedValue = updates.value !== undefined ? updates.value : existing.value;
  const mergedStartsAt = updates.startsAt !== undefined ? updates.startsAt : existing.startsAt;
  const mergedExpiresAt = updates.expiresAt !== undefined ? updates.expiresAt : existing.expiresAt;
  const mergedTotalUsageLimit =
    updates.totalUsageLimit !== undefined ? updates.totalUsageLimit : existing.totalUsageLimit;

  validateMergedCouponState({
    type: mergedType,
    value: mergedValue,
    startsAt: mergedStartsAt,
    expiresAt: mergedExpiresAt,
    totalUsageLimit: mergedTotalUsageLimit,
    usedCount: (existing.usedCount ?? 0) + (existing.reservedCount ?? 0),
  });

  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.description !== undefined) existing.description = updates.description;
  if (updates.code !== undefined) existing.code = normalizeCouponCode(updates.code);
  if (updates.type !== undefined) existing.type = updates.type;
  if (updates.value !== undefined) existing.value = updates.value;
  if (updates.minOrderAmount !== undefined) existing.minOrderAmount = updates.minOrderAmount;
  if (updates.maxDiscount !== undefined) existing.maxDiscount = updates.maxDiscount;
  if (updates.startsAt !== undefined) existing.startsAt = updates.startsAt;
  if (updates.expiresAt !== undefined) existing.expiresAt = updates.expiresAt;
  if (updates.totalUsageLimit !== undefined) existing.totalUsageLimit = updates.totalUsageLimit;
  if (updates.perUserLimit !== undefined) existing.perUserLimit = updates.perUserLimit;
  if (updates.isActive !== undefined) existing.isActive = updates.isActive;
  existing.updatedBy = adminId;

  try {
    const saved = await existing.save();
    return formatCoupon(saved);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError('A coupon with this code already exists', 409, 'COUPON_ALREADY_EXISTS');
    }
    throw err;
  }
};

export const softDeleteCoupon = async (couponId, adminId) => {
  const deleted = await Coupon.findOneAndUpdate(
    { _id: couponId, isDeleted: false },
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
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }

  return formatCoupon(deleted);
};

export const validateCouponForCustomer = async ({
  userId,
  code,
  currentTime,
  preloadedCart = null,
  session = null,
}) => {
  const sessionOpt = session ? { session } : undefined;
  const normalizedCode = normalizeCouponCode(code);
  const coupon = await Coupon.findOne(
    { code: normalizedCode, isDeleted: false },
    null,
    sessionOpt,
  ).lean();

  if (!coupon) {
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }

  const now = currentTime ? new Date(currentTime) : new Date();
  const status = deriveCouponStatus(coupon, now);

  if (status === COUPON_LIFECYCLE_STATUS.INACTIVE) {
    throw new AppError('This coupon is currently inactive', 400, 'COUPON_INACTIVE');
  }

  if (status === COUPON_LIFECYCLE_STATUS.EXPIRED) {
    throw new AppError('This coupon has expired', 400, 'COUPON_EXPIRED');
  }

  if (status === COUPON_LIFECYCLE_STATUS.SCHEDULED) {
    throw new AppError('This coupon is not active yet', 400, 'COUPON_NOT_STARTED');
  }

  if (status === COUPON_LIFECYCLE_STATUS.USAGE_EXHAUSTED) {
    throw new AppError(
      'This coupon has reached its total usage limit',
      400,
      'COUPON_USAGE_LIMIT_REACHED',
    );
  }

  const cart = preloadedCart || (await getCartWithLivePrices(userId, { session }));

  if (!cart.items || cart.items.length === 0) {
    throw new AppError('Your cart is empty', 400, 'CART_EMPTY');
  }

  if (cart.summary.hasUnavailableItems || !cart.summary.allStockAvailable) {
    throw new AppError(
      'One or more items in your cart are unavailable or out of stock',
      400,
      'CART_ITEMS_UNAVAILABLE',
    );
  }

  const cartSubtotal = cart.summary.subtotalPaise;

  if (cartSubtotal < (coupon.minOrderAmount || 0)) {
    throw new AppError(
      `Minimum order amount of ${coupon.minOrderAmount} paise is required for this coupon`,
      400,
      'COUPON_MIN_ORDER_NOT_MET',
    );
  }

  if (coupon.perUserLimit !== null && coupon.perUserLimit !== undefined) {
    const userUsageCount = await CouponUsage.countDocuments(
      {
        coupon: coupon._id,
        user: userId,
        status: { $nin: [COUPON_USAGE_STATUSES.RELEASED, COUPON_USAGE_STATUSES.EXPIRED] },
      },
      sessionOpt,
    );

    if (userUsageCount >= coupon.perUserLimit) {
      throw new AppError(
        'You have already reached the usage limit for this coupon',
        400,
        'COUPON_USER_LIMIT_REACHED',
      );
    }
  }

  const { discount, discountedSubtotal } = calculateCouponDiscount({
    coupon,
    cartSubtotal,
  });

  return {
    name: coupon.name,
    description: coupon.description ?? '',
    code: coupon.code,
    type: coupon.type,
    value: coupon.value,
    cartSubtotal,
    discount,
    discountedSubtotal,
    startsAt: coupon.startsAt,
    expiresAt: coupon.expiresAt,
    startsAtIst: formatDateIST(coupon.startsAt),
    expiresAtIst: formatDateIST(coupon.expiresAt),
  };
};

export default {
  normalizeCouponCode,
  formatDateIST,
  deriveCouponStatus,
  formatCoupon,
  calculateCouponDiscount,
  createCoupon,
  listCouponsAdmin,
  getCouponByIdAdmin,
  updateCoupon,
  softDeleteCoupon,
  validateCouponForCustomer,
};
