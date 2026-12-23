import {
  INVENTORY_RESTORATION_STATUSES,
  REFUND_OBLIGATION_STATUSES,
} from '../constants/cancellation-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import {
  ADMIN_ALLOWED_STATUS_TRANSITIONS,
  ADMIN_ORDER_DEFAULT_LIMIT,
  ORDER_HISTORY_DEFAULT_PAGE,
  ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
  ORDER_STATUSES,
  ORDER_STATUS_VALUES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_VALUES,
} from '../constants/order-constants.js';
import { PROVIDER_PAYMENT_STATUSES } from '../constants/payment-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import InventoryRestoration from '../models/inventory-restoration-model.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import RefundObligation from '../models/refund-obligation-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { validateOrderStateTransition } from './order-lifecycle-service.js';
import {
  PENDING_ORDER_STATUSES,
  escapeRegex,
  parseIstEndDateExclusive,
  parseIstStartDate,
} from './order-query-service.js';

const ADMIN_ORDER_LIST_PROJECTION =
  'orderNumber user customerSnapshot status paymentStatus paymentMethod currency pricingSnapshot.grandTotal items.product items.title items.sku items.imageKey items.variantAttributes.size items.variantAttributes.color items.quantity reservationExpiresAt invoice createdAt';

const ADMIN_PAYMENT_PROJECTION =
  'providerPaymentStatus amount currency razorpayOrderId razorpayPaymentId capturedAt reconciliationRequired reconciliationReason';

export const formatAdminOrderSummary = (order) => {
  const items = Array.isArray(order.items) ? order.items : [];
  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const itemsPreview = items.slice(0, ORDER_HISTORY_ITEM_PREVIEW_LIMIT).map((item) => ({
    productId: item.product ? item.product.toString() : null,
    title: item.title,
    sku: item.sku,
    imageKey: item.imageKey ?? null,
    size: item.variantAttributes?.size ?? null,
    color: item.variantAttributes?.color ?? null,
    quantity: item.quantity,
  }));

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    customer: {
      id: order.user ? order.user.toString() : null,
      name: order.customerSnapshot?.name || null,
      email: order.customerSnapshot?.email || null,
      phone: order.customerSnapshot?.phone || null,
    },
    createdAt: order.createdAt,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    grandTotal: order.pricingSnapshot?.grandTotal ?? 0,
    currency: order.currency,
    totalQuantity,
    itemCount: items.length,
    itemPreviewLimit: ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
    hasMoreItems: items.length > ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
    itemsPreview,
    invoice:
      order.invoice && order.invoice.invoiceNumber && order.invoice.issuedAt
        ? {
            invoiceNumber: order.invoice.invoiceNumber,
            issuedAt: order.invoice.issuedAt,
            downloadAvailable: true,
          }
        : null,
    reservationExpiresAt: PENDING_ORDER_STATUSES.has(order.status)
      ? order.reservationExpiresAt || null
      : null,
  };
};

export const formatAdminOrderTimeline = (statusHistory = []) => {
  const sorted = [...statusHistory].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  return sorted.map((entry) => ({
    previousStatus: entry.previousStatus ?? null,
    newStatus: entry.newStatus,
    timestamp: entry.timestamp,
    actorType: entry.actorType,
    actorId: entry.actorId ? entry.actorId.toString() : null,
    reason: entry.reason || '',
  }));
};

export const formatAdminPaymentSummary = (order, payment = null) => ({
  method: order.paymentMethod,
  status: order.paymentStatus,
  providerPaymentStatus: payment?.providerPaymentStatus || null,
  amount: order.pricingSnapshot?.grandTotal ?? 0,
  currency: order.currency,
  capturedAmount:
    payment && payment.providerPaymentStatus === PROVIDER_PAYMENT_STATUSES.CAPTURED
      ? payment.amount
      : 0,
  paidAt: payment?.capturedAt || null,
  razorpayOrderId: payment?.razorpayOrderId || null,
  razorpayPaymentId: payment?.razorpayPaymentId || null,
  reconciliationRequired: Boolean(payment?.reconciliationRequired),
  reconciliationReason: payment?.reconciliationReason || null,
});

export const formatAdminShipment = (shipment) => {
  if (!shipment) return null;
  return {
    courierName: shipment.courierName,
    trackingNumber: shipment.trackingNumber,
    trackingUrl: shipment.trackingUrl ?? null,
    estimatedDeliveryDate: shipment.estimatedDeliveryDate ?? null,
    shippedAt: shipment.shippedAt,
    shippedBy: shipment.shippedBy ? shipment.shippedBy.toString() : null,
    updatedAt: shipment.updatedAt,
    updatedBy: shipment.updatedBy ? shipment.updatedBy.toString() : null,
    correctionHistory: (shipment.correctionHistory || []).map((entry) => ({
      changedFields: entry.changedFields || [],
      reason: entry.reason,
      updatedBy: entry.updatedBy ? entry.updatedBy.toString() : null,
      updatedAt: entry.updatedAt,
    })),
  };
};

export const formatAdminOrderDetails = (order, payment = null) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  paymentStatus: order.paymentStatus,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  reservationExpiresAt: PENDING_ORDER_STATUSES.has(order.status)
    ? order.reservationExpiresAt || null
    : null,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
  customer: {
    id: order.user ? order.user.toString() : null,
    name: order.customerSnapshot.name,
    email: order.customerSnapshot.email,
    phone: order.customerSnapshot.phone ?? null,
  },
  items: (order.items || []).map((item) => ({
    itemId: item._id ? item._id.toString() : null,
    productId: item.product ? item.product.toString() : null,
    variantId: item.variantId ? item.variantId.toString() : null,
    title: item.title,
    slug: item.slug ?? null,
    sku: item.sku,
    size: item.variantAttributes?.size ?? null,
    color: item.variantAttributes?.color ?? null,
    colorHex: item.variantAttributes?.colorHex ?? null,
    imageKey: item.imageKey ?? null,
    quantity: item.quantity,
    unitMrp: item.unitMrp,
    unitSalePrice: item.unitSalePrice,
    lineMrpTotal: item.lineMrpTotal,
    lineMerchandiseSubtotal: item.lineMerchandiseSubtotal,
    productDiscount: item.productDiscount,
    allocatedCouponDiscount: item.allocatedCouponDiscount,
    taxAmount: item.taxAmount,
    gstPercent: item.gstPercent ?? null,
    hsnCode: item.hsnCode ?? null,
    finalLineAmount: item.finalLineAmount,
  })),
  pricing: {
    mrpTotal: order.pricingSnapshot.mrpTotal,
    productDiscount: order.pricingSnapshot.productDiscount,
    merchandiseSubtotal: order.pricingSnapshot.merchandiseSubtotal,
    couponDiscount: order.pricingSnapshot.couponDiscount,
    discountedSubtotal: order.pricingSnapshot.discountedSubtotal,
    baseShippingCharge: order.pricingSnapshot.baseShippingCharge,
    shippingDiscount: order.pricingSnapshot.shippingDiscount,
    shippingCharge: order.pricingSnapshot.shippingCharge,
    codCharge: order.pricingSnapshot.codCharge,
    additionalTax: order.pricingSnapshot.additionalTax,
    grandTotal: order.pricingSnapshot.grandTotal,
    totalSavings: order.pricingSnapshot.totalSavings,
    currency: order.pricingSnapshot.currency,
    taxMode: order.pricingSnapshot.taxMode,
  },
  coupon: order.couponSnapshot
    ? {
        couponId: order.couponSnapshot.coupon ? order.couponSnapshot.coupon.toString() : null,
        code: order.couponSnapshot.code,
        type: order.couponSnapshot.type,
        value: order.couponSnapshot.value,
        discountAmount: order.couponSnapshot.discountAmount,
      }
    : null,
  shipping: {
    zoneCode: order.shippingSnapshot.zoneCode,
    rateCode: order.shippingSnapshot.rateCode,
    deliveryMethodName: order.shippingSnapshot.deliveryMethodName,
    deliveryType: order.shippingSnapshot.deliveryType,
    shippingCharge: order.shippingSnapshot.shippingCharge,
    minDeliveryDays: order.shippingSnapshot.minDeliveryDays,
    maxDeliveryDays: order.shippingSnapshot.maxDeliveryDays,
    freeShippingApplied: order.shippingSnapshot.freeShippingApplied,
  },
  shippingAddress: {
    name: order.shippingAddressSnapshot.name,
    phone: order.shippingAddressSnapshot.phone,
    alternatePhone: order.shippingAddressSnapshot.alternatePhone ?? null,
    line1: order.shippingAddressSnapshot.line1,
    line2: order.shippingAddressSnapshot.line2 ?? null,
    landmark: order.shippingAddressSnapshot.landmark ?? null,
    city: order.shippingAddressSnapshot.city,
    state: order.shippingAddressSnapshot.state,
    pincode: order.shippingAddressSnapshot.pincode,
    countryCode: order.shippingAddressSnapshot.countryCode,
    type: order.shippingAddressSnapshot.type,
  },
  policy: {
    allowCancellation: order.policySnapshot.allowCancellation,
    returnEnabled: order.policySnapshot.returnEnabled,
    returnWindowDays: order.policySnapshot.returnWindowDays,
    exchangeEnabled: order.policySnapshot.exchangeEnabled,
    exchangeWindowDays: order.policySnapshot.exchangeWindowDays,
    taxPricingMode: order.policySnapshot.taxPricingMode,
  },
  payment: formatAdminPaymentSummary(order, payment),
  shipment: formatAdminShipment(order.shipment),
  invoice:
    order.invoice && order.invoice.invoiceNumber && order.invoice.issuedAt
      ? {
          invoiceId: order.invoice.invoiceId ? order.invoice.invoiceId.toString() : null,
          invoiceNumber: order.invoice.invoiceNumber,
          issuedAt: order.invoice.issuedAt,
          downloadAvailable: true,
        }
      : null,
  taxSnapshot: order.taxSnapshot || null,
  cancellation:
    order.status === ORDER_STATUSES.CANCELLED
      ? {
          cancelledAt: order.cancellation?.cancelledAt || null,
          cancelledBy: order.cancellation?.cancelledBy
            ? order.cancellation.cancelledBy.toString()
            : null,
          cancelledByActorType: order.cancellation?.cancelledByActorType || null,
          previousStatus: order.cancellation?.previousStatus || null,
          reasonCode: order.cancellation?.reasonCode || null,
          reasonNote: order.cancellation?.reasonNote || null,
          reason: order.cancellation?.reason || null,
          source: order.cancellation?.source || null,
          inventoryRestorationId: order.cancellation?.inventoryRestorationId
            ? order.cancellation.inventoryRestorationId.toString()
            : null,
          refundObligationId: order.cancellation?.refundObligationId
            ? order.cancellation.refundObligationId.toString()
            : null,
        }
      : null,
  timeline: formatAdminOrderTimeline(order.statusHistory),
});

export const listAdminOrders = async ({
  page = ORDER_HISTORY_DEFAULT_PAGE,
  limit = ADMIN_ORDER_DEFAULT_LIMIT,
  status,
  paymentStatus,
  paymentMethod,
  customerId,
  search,
  startDate,
  endDate,
  sort = 'newest',
}) => {
  const filter = {};

  if (status) filter.status = status;
  if (paymentStatus) filter.paymentStatus = paymentStatus;
  if (paymentMethod) filter.paymentMethod = paymentMethod;
  if (customerId) filter.user = customerId;

  if (search) {
    const escaped = escapeRegex(search.trim());
    filter.$or = [
      { orderNumber: { $regex: escaped, $options: 'i' } },
      { 'customerSnapshot.name': { $regex: escaped, $options: 'i' } },
      { 'customerSnapshot.email': { $regex: escaped, $options: 'i' } },
      { 'customerSnapshot.phone': { $regex: escaped, $options: 'i' } },
    ];
  }

  if (startDate || endDate) {
    filter.createdAt = {};
    if (startDate) filter.createdAt.$gte = parseIstStartDate(startDate);
    if (endDate) {
      const endBoundary = parseIstEndDateExclusive(endDate);
      filter.createdAt[endBoundary.op] = endBoundary.date;
    }
  }

  const sortOrder = sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
  const skip = (page - 1) * limit;

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .select(ADMIN_ORDER_LIST_PROJECTION)
      .sort(sortOrder)
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map(formatAdminOrderSummary),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const getAdminOrderStats = async ({ startDate, endDate } = {}) => {
  const match = {};
  if (startDate || endDate) {
    match.createdAt = {};
    if (startDate) match.createdAt.$gte = parseIstStartDate(startDate);
    if (endDate) {
      const endBoundary = parseIstEndDateExclusive(endDate);
      match.createdAt[endBoundary.op] = endBoundary.date;
    }
  }

  const pipeline = [
    ...(Object.keys(match).length ? [{ $match: match }] : []),
    {
      $facet: {
        totals: [{ $count: 'count' }],
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        byPaymentStatus: [{ $group: { _id: '$paymentStatus', count: { $sum: 1 } } }],
        byPaymentMethod: [{ $group: { _id: '$paymentMethod', count: { $sum: 1 } } }],
        expiredOrders: [
          {
            $match: {
              status: ORDER_STATUSES.CANCELLED,
              'cancellation.reason': 'reservation_expired',
            },
          },
          { $count: 'count' },
        ],
        cancelledByActor: [
          {
            $match: {
              status: ORDER_STATUSES.CANCELLED,
            },
          },
          {
            $group: {
              _id: '$cancellation.cancelledByActorType',
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ];

  const [agg, pendingInventoryRestorations, pendingRefundObligations] = await Promise.all([
    Order.aggregate(pipeline).then((rows) => rows[0]),
    InventoryRestoration.countDocuments({
      status: INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION,
    }),
    RefundObligation.countDocuments({
      status: {
        $in: [
          REFUND_OBLIGATION_STATUSES.PENDING_INITIATION,
          REFUND_OBLIGATION_STATUSES.RECONCILIATION_REQUIRED,
        ],
      },
    }),
  ]);
  const byStatus = Object.fromEntries(ORDER_STATUS_VALUES.map((s) => [s, 0]));
  for (const row of agg?.byStatus || []) {
    if (row._id in byStatus) byStatus[row._id] = row.count;
  }

  const byPaymentStatus = Object.fromEntries(PAYMENT_STATUS_VALUES.map((s) => [s, 0]));
  for (const row of agg?.byPaymentStatus || []) {
    if (row._id in byPaymentStatus) byPaymentStatus[row._id] = row.count;
  }

  const byPaymentMethod = Object.fromEntries(PAYMENT_METHOD_VALUES.map((m) => [m, 0]));
  for (const row of agg?.byPaymentMethod || []) {
    if (row._id in byPaymentMethod) byPaymentMethod[row._id] = row.count;
  }

  const actorCounts = { customer: 0, admin: 0, system: 0 };
  for (const row of agg?.cancelledByActor || []) {
    if (row._id in actorCounts) actorCounts[row._id] = row.count;
  }

  return {
    totalOrders: agg?.totals?.[0]?.count || 0,
    byStatus,
    expiredOrders: agg?.expiredOrders?.[0]?.count || 0,
    cancellationStats: {
      customerCancelled: actorCounts.customer,
      adminCancelled: actorCounts.admin,
      systemCancelled: actorCounts.system,
      pendingInventoryRestorations,
      pendingRefundObligations,
    },
    byPaymentStatus,
    byPaymentMethod,
  };
};

export const getAdminOrderDetails = async ({ orderId }) => {
  const order = await Order.findById(orderId).lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  let payment = null;
  if (order.paymentMethod === PAYMENT_METHODS.ONLINE) {
    payment = await Payment.findOne({ order: order._id })
      .select(ADMIN_PAYMENT_PROJECTION)
      .sort({ createdAt: -1, _id: -1 })
      .lean();
  }

  return formatAdminOrderDetails(order, payment);
};

export const getAdminOrderTimeline = async ({ orderId }) => {
  const order = await Order.findById(orderId).select('orderNumber status statusHistory').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    currentStatus: order.status,
    timeline: formatAdminOrderTimeline(order.statusHistory),
  };
};

export const updateAdminOrderStatus = async ({
  orderId,
  status: targetStatus,
  reason = null,
  adminId,
  requestId = null,
  now = new Date(),
}) => {
  const existing = await Order.findById(orderId).lean();
  if (!existing) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  // Idempotent replay when already in target PROCESSING status
  if (existing.status === ORDER_STATUSES.PROCESSING && targetStatus === ORDER_STATUSES.PROCESSING) {
    const payment =
      existing.paymentMethod === PAYMENT_METHODS.ONLINE
        ? await Payment.findOne({ order: existing._id })
            .select(ADMIN_PAYMENT_PROJECTION)
            .sort({ createdAt: -1, _id: -1 })
            .lean()
        : null;

    return {
      order: formatAdminOrderDetails(existing, payment),
      alreadyInStatus: true,
    };
  }

  const allowedTargets = ADMIN_ALLOWED_STATUS_TRANSITIONS[existing.status] || [];
  if (!allowedTargets.includes(targetStatus)) {
    throw new AppError(
      `Admin cannot transition order from '${existing.status}' to '${targetStatus}'`,
      409,
      'INVALID_ORDER_TRANSITION',
    );
  }

  validateOrderStateTransition({
    currentStatus: existing.status,
    nextStatus: targetStatus,
    statusHistory: existing.statusHistory,
  });

  if (
    existing.paymentMethod === PAYMENT_METHODS.ONLINE &&
    existing.paymentStatus !== PAYMENT_STATUSES.PAID
  ) {
    throw new AppError(
      'Online order must be PAID before moving to PROCESSING',
      409,
      'ORDER_PAYMENT_NOT_PAID',
    );
  }

  const reservation = await InventoryReservation.findOne({ order: existing._id })
    .select('status')
    .lean();

  if (!reservation || reservation.status !== RESERVATION_STATUSES.COMMITTED) {
    throw new AppError(
      'Order inventory reservation must be COMMITTED before moving to PROCESSING',
      409,
      'INVENTORY_RESERVATION_NOT_COMMITTED',
    );
  }

  const sanitizedReason =
    typeof reason === 'string' && reason.trim()
      ? reason.trim().slice(0, 500)
      : 'admin_moved_to_processing';

  const updated = await Order.findOneAndUpdate(
    {
      _id: existing._id,
      status: ORDER_STATUSES.CONFIRMED,
      __v: existing.__v,
    },
    {
      $set: { status: ORDER_STATUSES.PROCESSING },
      $push: {
        statusHistory: {
          previousStatus: ORDER_STATUSES.CONFIRMED,
          newStatus: ORDER_STATUSES.PROCESSING,
          actorType: 'admin',
          actorId: adminId,
          reason: sanitizedReason,
          timestamp: now,
        },
      },
      $inc: { __v: 1 },
    },
    { returnDocument: 'after' },
  ).lean();

  if (!updated) {
    throw new AppError(
      'Order was modified concurrently; please refresh and retry',
      409,
      'ORDER_CONCURRENT_MODIFICATION',
    );
  }

  logger.info('Admin updated order status', {
    requestId,
    orderId: updated._id.toString(),
    orderNumber: updated.orderNumber,
    previousStatus: ORDER_STATUSES.CONFIRMED,
    newStatus: ORDER_STATUSES.PROCESSING,
    adminId: adminId.toString(),
  });

  const payment =
    updated.paymentMethod === PAYMENT_METHODS.ONLINE
      ? await Payment.findOne({ order: updated._id })
          .select(ADMIN_PAYMENT_PROJECTION)
          .sort({ createdAt: -1, _id: -1 })
          .lean()
      : null;

  return {
    order: formatAdminOrderDetails(updated, payment),
    alreadyInStatus: false,
  };
};

export default {
  formatAdminOrderSummary,
  formatAdminOrderTimeline,
  formatAdminPaymentSummary,
  formatAdminOrderDetails,
  listAdminOrders,
  getAdminOrderStats,
  getAdminOrderDetails,
  getAdminOrderTimeline,
  updateAdminOrderStatus,
};
