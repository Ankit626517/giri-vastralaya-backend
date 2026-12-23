import {
  ORDER_ACTOR_TYPES,
  ORDER_CURRENCY,
  ORDER_NUMBER_MAX_RETRIES,
  ORDER_NUMBER_PREFIX,
  ORDER_NUMBER_TIMEZONE,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PAYMENT_TRANSITIONS,
  TERMINAL_ORDER_STATUSES,
} from '../constants/order-constants.js';
import Counter from '../models/counter-model.js';
import { AppError } from '../utils/app-error.js';
import { assertSafeNonNegativeInt, safeAdd, safeMultiply } from './price-calculation-service.js';

export const formatOrderDateIST = (dateInput = new Date()) => {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ORDER_NUMBER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const map = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  return `${map.year}${map.month}${map.day}`;
};

/**
 * Atomically generates a unique, collision-resistant order number (GV-YYYYMMDD-NNNNNN)
 * using the IST (Asia/Kolkata) calendar date and MongoDB $inc counter.
 * Note: Sequence numbers are not guaranteed gapless if an order transaction aborts.
 */
export const generateOrderNumber = async ({ date = new Date(), session = null } = {}) => {
  const dateKey = formatOrderDateIST(date);
  const counterId = `order_number:${dateKey}`;

  for (let attempt = 1; attempt <= ORDER_NUMBER_MAX_RETRIES; attempt += 1) {
    try {
      const counter = await Counter.findOneAndUpdate(
        { _id: counterId },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session: session || undefined },
      ).lean();

      const seqStr = String(counter.seq).padStart(6, '0');
      return `${ORDER_NUMBER_PREFIX}-${dateKey}-${seqStr}`;
    } catch (err) {
      if (err.code === 11000 && attempt < ORDER_NUMBER_MAX_RETRIES) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(
    'Failed to generate unique order number after retries',
    500,
    'ORDER_NUMBER_GENERATION_FAILED',
  );
};

export const validateOrderStateTransition = ({ currentStatus, nextStatus, statusHistory = [] }) => {
  if (!ORDER_TRANSITIONS[currentStatus]) {
    throw new AppError(
      `Unknown current order status '${currentStatus}'`,
      400,
      'INVALID_ORDER_STATUS',
    );
  }

  if (TERMINAL_ORDER_STATUSES.includes(currentStatus)) {
    throw new AppError(
      `Order is in terminal status '${currentStatus}' and cannot transition to '${nextStatus}'`,
      400,
      'INVALID_ORDER_TRANSITION',
    );
  }

  if (currentStatus === nextStatus) {
    throw new AppError(
      `Order is already in status '${currentStatus}'`,
      400,
      'DUPLICATE_ORDER_TRANSITION',
    );
  }

  const lastEntry = statusHistory[statusHistory.length - 1];
  if (lastEntry && lastEntry.newStatus === nextStatus) {
    throw new AppError(
      `Duplicate status history transition to '${nextStatus}' is not allowed`,
      400,
      'DUPLICATE_ORDER_TRANSITION',
    );
  }

  const allowed = ORDER_TRANSITIONS[currentStatus];
  if (!allowed.includes(nextStatus)) {
    throw new AppError(
      `Invalid order status transition from '${currentStatus}' to '${nextStatus}'`,
      400,
      'INVALID_ORDER_TRANSITION',
    );
  }

  return true;
};

export const validatePaymentStateTransition = ({
  currentStatus,
  nextStatus,
  paymentMethod,
  orderStatus = null,
}) => {
  if (!PAYMENT_TRANSITIONS[currentStatus]) {
    throw new AppError(
      `Unknown current payment status '${currentStatus}'`,
      400,
      'INVALID_PAYMENT_STATUS',
    );
  }

  if (
    paymentMethod === PAYMENT_METHODS.COD &&
    nextStatus === PAYMENT_STATUSES.PAID &&
    orderStatus &&
    orderStatus !== ORDER_STATUSES.DELIVERED
  ) {
    throw new AppError(
      'COD payment cannot be marked PAID before order is DELIVERED',
      400,
      'INVALID_PAYMENT_TRANSITION',
    );
  }

  const allowed = PAYMENT_TRANSITIONS[currentStatus];
  if (!allowed.includes(nextStatus)) {
    throw new AppError(
      `Invalid payment status transition from '${currentStatus}' to '${nextStatus}'`,
      400,
      'INVALID_PAYMENT_TRANSITION',
    );
  }

  return true;
};

export const buildStatusHistoryEntry = ({
  previousStatus = null,
  newStatus,
  actorType = 'system',
  actorId = null,
  reason = '',
  timestamp = new Date(),
}) => {
  if (!ORDER_ACTOR_TYPES.includes(actorType)) {
    throw new AppError(`Invalid actorType '${actorType}'`, 400, 'VALIDATION_ERROR');
  }
  return {
    previousStatus,
    newStatus,
    actorType,
    actorId,
    reason,
    timestamp,
  };
};

export const validateOrderPricingSnapshot = (preview) => {
  if (!preview || typeof preview !== 'object') {
    throw new AppError('Pricing snapshot is required', 400, 'PRICE_CALCULATION_INVALID');
  }

  if (preview.checkoutReady !== true) {
    const reason =
      Array.isArray(preview.readinessErrors) && preview.readinessErrors.length > 0
        ? preview.readinessErrors.join(', ')
        : 'INCOMPLETE_PRICING';
    throw new AppError(
      `Pricing snapshot is not checkout-ready (${reason})`,
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }

  if (preview.currency !== ORDER_CURRENCY) {
    throw new AppError(
      `Unsupported order currency '${preview.currency}'`,
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }

  const { lines, pricing, paymentMethod } = preview;
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new AppError('Order pricing snapshot must include at least one line', 400, 'CART_EMPTY');
  }

  let sumMrp = 0;
  let sumMerch = 0;
  let sumProdDiscount = 0;
  let sumCouponAlloc = 0;

  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new AppError('Invalid line item quantity', 400, 'PRICE_CALCULATION_INVALID');
    }
    const expectedLineMrp = safeMultiply(line.unitMrp, line.quantity);
    const expectedLineMerch = safeMultiply(line.unitSalePrice, line.quantity);
    const expectedProdDisc = expectedLineMrp - expectedLineMerch;

    if (
      line.lineMrpTotal !== expectedLineMrp ||
      line.lineMerchandiseSubtotal !== expectedLineMerch ||
      line.lineProductDiscount !== expectedProdDisc
    ) {
      throw new AppError('Line pricing reconciliation mismatch', 400, 'PRICE_CALCULATION_INVALID');
    }

    assertSafeNonNegativeInt(line.allocatedCouponDiscount, 'allocatedCouponDiscount');
    if (line.allocatedCouponDiscount > line.lineMerchandiseSubtotal) {
      throw new AppError(
        'Line coupon discount exceeds line merchandise subtotal',
        400,
        'PRICE_CALCULATION_INVALID',
      );
    }

    sumMrp = safeAdd(sumMrp, line.lineMrpTotal);
    sumMerch = safeAdd(sumMerch, line.lineMerchandiseSubtotal);
    sumProdDiscount = safeAdd(sumProdDiscount, line.lineProductDiscount);
    sumCouponAlloc = safeAdd(sumCouponAlloc, line.allocatedCouponDiscount);
  }

  assertSafeNonNegativeInt(pricing.mrpTotal, 'mrpTotal');
  assertSafeNonNegativeInt(pricing.productDiscount, 'productDiscount');
  assertSafeNonNegativeInt(pricing.merchandiseSubtotal, 'merchandiseSubtotal');
  assertSafeNonNegativeInt(pricing.couponDiscount, 'couponDiscount');
  assertSafeNonNegativeInt(pricing.discountedSubtotal, 'discountedSubtotal');
  assertSafeNonNegativeInt(pricing.shippingCharge, 'shippingCharge');
  assertSafeNonNegativeInt(pricing.shippingDiscount, 'shippingDiscount');
  assertSafeNonNegativeInt(pricing.codCharge, 'codCharge');
  assertSafeNonNegativeInt(pricing.additionalTax, 'additionalTax');
  assertSafeNonNegativeInt(pricing.grandTotal, 'grandTotal');

  if (
    pricing.mrpTotal !== sumMrp ||
    pricing.merchandiseSubtotal !== sumMerch ||
    pricing.productDiscount !== sumProdDiscount ||
    sumCouponAlloc !== pricing.couponDiscount
  ) {
    throw new AppError('Aggregate line reconciliation mismatch', 400, 'PRICE_CALCULATION_INVALID');
  }

  if (pricing.discountedSubtotal !== pricing.merchandiseSubtotal - pricing.couponDiscount) {
    throw new AppError(
      'Discounted subtotal reconciliation mismatch',
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }

  if (paymentMethod === PAYMENT_METHODS.ONLINE && pricing.codCharge !== 0) {
    throw new AppError(
      'Online payment orders cannot have a COD surcharge',
      400,
      'PRICE_CALCULATION_INVALID',
    );
  }

  const expectedGrandTotal = safeAdd(
    pricing.discountedSubtotal,
    pricing.shippingCharge,
    pricing.codCharge,
    pricing.additionalTax,
  );
  if (pricing.grandTotal !== expectedGrandTotal) {
    throw new AppError('Grand total reconciliation mismatch', 400, 'PRICE_CALCULATION_INVALID');
  }

  return true;
};

export const buildOrderSnapshotPayload = ({
  orderNumber,
  user,
  address,
  billingAddress = null,
  orderItemsMeta = [],
  shippingQuoteMethod,
  shippingZoneId = null,
  storeSettings,
  pricingPreview,
  couponDoc = null,
}) => {
  validateOrderPricingSnapshot(pricingPreview);

  const metaBySku = new Map(
    orderItemsMeta.map((m) => [`${m.productId}:${m.variantSku.toUpperCase()}`, m]),
  );

  const items = pricingPreview.lines.map((line) => {
    const meta = metaBySku.get(`${line.productId}:${line.variantSku.toUpperCase()}`);
    if (!meta || !meta.variantId) {
      throw new AppError(
        `Missing variant snapshot metadata for SKU '${line.variantSku}'`,
        400,
        'PRICE_CALCULATION_INVALID',
      );
    }
    const taxAmount = line.taxAmount ?? 0;
    const finalLineAmount = line.lineMerchandiseSubtotal - line.allocatedCouponDiscount + taxAmount;

    return {
      product: line.productId,
      variantId: meta.variantId,
      title: line.title,
      slug: line.slug ?? null,
      sku: line.variantSku,
      variantAttributes: {
        color: meta.color ?? null,
        size: meta.size ?? null,
        colorHex: meta.colorHex ?? null,
      },
      imageKey: meta.imageKey ?? null,
      quantity: line.quantity,
      unitMrp: line.unitMrp,
      unitSalePrice: line.unitSalePrice,
      lineMrpTotal: line.lineMrpTotal,
      lineMerchandiseSubtotal: line.lineMerchandiseSubtotal,
      productDiscount: line.lineProductDiscount,
      allocatedCouponDiscount: line.allocatedCouponDiscount,
      taxableValue: line.taxableValue ?? 0,
      taxAmount,
      cgstAmount: line.cgstAmount ?? 0,
      sgstAmount: line.sgstAmount ?? 0,
      igstAmount: line.igstAmount ?? 0,
      gstPercent: line.gstPercent ?? meta.gstPercent ?? null,
      hsnCode: line.hsnCode ?? meta.hsnCode ?? null,
      finalLineAmount,
    };
  });

  const baseShippingCharge = safeAdd(
    pricingPreview.pricing.shippingCharge,
    pricingPreview.pricing.shippingDiscount,
  );

  const initialStatus =
    pricingPreview.paymentMethod === PAYMENT_METHODS.COD
      ? ORDER_STATUSES.CONFIRMED
      : ORDER_STATUSES.PENDING_PAYMENT;

  const initialPaymentStatus = PAYMENT_STATUSES.PENDING;

  const resolvedBilling = billingAddress || address;

  return {
    orderNumber,
    user: user._id || user.id,
    currency: pricingPreview.currency,
    status: initialStatus,
    paymentStatus: initialPaymentStatus,
    paymentMethod: pricingPreview.paymentMethod,
    customerSnapshot: {
      name: user.name,
      email: user.email,
      phone: address.phone || user.phone || null,
    },
    shippingAddressSnapshot: {
      name: address.name,
      phone: address.phone,
      alternatePhone: address.alternatePhone ?? null,
      line1: address.line1,
      line2: address.line2 ?? null,
      landmark: address.landmark ?? null,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
      countryCode: 'IN',
      type: address.type || 'home',
    },
    billingAddressSnapshot: {
      name: resolvedBilling.name,
      phone: resolvedBilling.phone,
      alternatePhone: resolvedBilling.alternatePhone ?? null,
      line1: resolvedBilling.line1,
      line2: resolvedBilling.line2 ?? null,
      landmark: resolvedBilling.landmark ?? null,
      city: resolvedBilling.city,
      state: resolvedBilling.state,
      pincode: resolvedBilling.pincode,
      countryCode: 'IN',
      type: resolvedBilling.type || 'home',
    },
    taxSnapshot: pricingPreview.tax?.snapshot || null,
    items,
    pricingSnapshot: {
      ...pricingPreview.pricing,
      baseShippingCharge,
      currency: pricingPreview.currency,
      taxMode: pricingPreview.tax.mode,
    },
    couponSnapshot:
      pricingPreview.coupon && couponDoc
        ? {
            coupon: couponDoc._id || couponDoc.id,
            code: pricingPreview.coupon.code,
            type: pricingPreview.coupon.type,
            value: pricingPreview.coupon.value,
            discountAmount: pricingPreview.coupon.discount,
          }
        : null,
    shippingSnapshot: {
      shippingRate: shippingQuoteMethod.rateId,
      shippingZone: shippingZoneId,
      zoneCode: pricingPreview.shipping.zoneCode,
      rateCode: pricingPreview.shipping.rateCode,
      deliveryMethodName: pricingPreview.shipping.rateName,
      deliveryType: pricingPreview.shipping.deliveryType,
      shippingCharge: pricingPreview.pricing.shippingCharge,
      minDeliveryDays: pricingPreview.shipping.minDeliveryDays,
      maxDeliveryDays: pricingPreview.shipping.maxDeliveryDays,
      freeShippingApplied: pricingPreview.shipping.freeShippingApplied,
    },
    policySnapshot: {
      allowCancellation: storeSettings.order.allowCancellation,
      returnEnabled: storeSettings.returnPolicy.returnEnabled,
      returnWindowDays: storeSettings.returnPolicy.returnWindowDays,
      exchangeEnabled: storeSettings.returnPolicy.exchangeEnabled,
      exchangeWindowDays: storeSettings.returnPolicy.exchangeWindowDays,
      taxPricingMode: storeSettings.tax.taxPricingMode,
    },
    statusHistory: [
      buildStatusHistoryEntry({
        previousStatus: null,
        newStatus: initialStatus,
        actorType: 'system',
        actorId: user._id || user.id,
        reason:
          pricingPreview.paymentMethod === PAYMENT_METHODS.COD
            ? 'COD order confirmed'
            : 'Order created awaiting online payment',
      }),
    ],
  };
};

export default {
  formatOrderDateIST,
  generateOrderNumber,
  validateOrderStateTransition,
  validatePaymentStateTransition,
  buildStatusHistoryEntry,
  validateOrderPricingSnapshot,
  buildOrderSnapshotPayload,
};
