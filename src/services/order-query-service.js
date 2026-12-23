import {
  CUSTOMER_CANCELLABLE_STATUSES,
  getCustomerSafeCancellationReason,
} from '../constants/cancellation-constants.js';
import {
  ORDER_EXPIRED_TIMELINE_DESCRIPTION,
  ORDER_HISTORY_DEFAULT_LIMIT,
  ORDER_HISTORY_DEFAULT_PAGE,
  ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
  ORDER_STATUSES,
  ORDER_TIMELINE_DESCRIPTIONS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../constants/order-constants.js';
import { PROVIDER_PAYMENT_STATUSES } from '../constants/payment-constants.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import { AppError } from '../utils/app-error.js';

export const PENDING_ORDER_STATUSES = new Set([
  ORDER_STATUSES.PENDING_PAYMENT,
  ORDER_STATUSES.PENDING_COD_CONFIRMATION,
]);

const ORDER_HISTORY_PROJECTION =
  'orderNumber status paymentStatus paymentMethod currency pricingSnapshot.grandTotal items.product items.title items.imageKey items.variantAttributes.size items.variantAttributes.color items.quantity reservationExpiresAt shipment.courierName shipment.trackingNumber shipment.estimatedDeliveryDate invoice createdAt';

export const formatCompactOrderInvoice = (invoice) => {
  if (!invoice || !invoice.invoiceNumber || !invoice.issuedAt) return null;
  return {
    invoiceNumber: invoice.invoiceNumber,
    issuedAt: invoice.issuedAt,
    downloadAvailable: true,
  };
};

export const formatCustomerShipment = (shipment) => {
  if (!shipment) return null;
  return {
    courierName: shipment.courierName,
    trackingNumber: shipment.trackingNumber,
    trackingUrl: shipment.trackingUrl ?? null,
    estimatedDeliveryDate: shipment.estimatedDeliveryDate ?? null,
    shippedAt: shipment.shippedAt,
  };
};

export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const parseIstStartDate = (value) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00.000+05:30`);
  }
  return new Date(value);
};

export const parseIstEndDateExclusive = (value) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
    const nextDateStr = nextUtc.toISOString().slice(0, 10);
    return { op: '$lt', date: new Date(`${nextDateStr}T00:00:00.000+05:30`) };
  }
  return { op: '$lte', date: new Date(value) };
};

export const deriveCustomerActionEligibility = (order, now = new Date()) => {
  const isPending = PENDING_ORDER_STATUSES.has(order.status);
  const isReservationExpired = Boolean(
    isPending && order.reservationExpiresAt && now >= new Date(order.reservationExpiresAt),
  );

  const canConfirmCod = Boolean(
    order.paymentMethod === PAYMENT_METHODS.COD &&
    order.status === ORDER_STATUSES.PENDING_COD_CONFIRMATION &&
    order.paymentStatus === PAYMENT_STATUSES.PENDING &&
    !isReservationExpired,
  );

  const canInitiatePayment = Boolean(
    order.paymentMethod === PAYMENT_METHODS.ONLINE &&
    order.status === ORDER_STATUSES.PENDING_PAYMENT &&
    order.paymentStatus === PAYMENT_STATUSES.PENDING &&
    !isReservationExpired,
  );

  const canCancel = Boolean(
    CUSTOMER_CANCELLABLE_STATUSES.includes(order.status) &&
    order.policySnapshot?.allowCancellation !== false,
  );

  return {
    canConfirmCod,
    canInitiatePayment,
    canCancel,
    isReservationExpired,
  };
};

export const formatCustomerOrderTimeline = (statusHistory = []) => {
  const sorted = [...statusHistory].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  return sorted.map((entry) => {
    const isExpiredTransition =
      entry.newStatus === ORDER_STATUSES.CANCELLED && entry.reason === 'reservation_expired';
    return {
      status: entry.newStatus,
      previousStatus: entry.previousStatus ?? null,
      description: isExpiredTransition
        ? ORDER_EXPIRED_TIMELINE_DESCRIPTION
        : ORDER_TIMELINE_DESCRIPTIONS[entry.newStatus] || entry.newStatus,
      timestamp: entry.timestamp,
    };
  });
};

export const formatCustomerOrderSummary = (order) => {
  const items = Array.isArray(order.items) ? order.items : [];
  const totalQuantity = items.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const itemsPreview = items.slice(0, ORDER_HISTORY_ITEM_PREVIEW_LIMIT).map((item) => ({
    productId: item.product ? item.product.toString() : null,
    title: item.title,
    imageKey: item.imageKey ?? null,
    size: item.variantAttributes?.size ?? null,
    color: item.variantAttributes?.color ?? null,
    quantity: item.quantity,
  }));

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    grandTotal: order.pricingSnapshot?.grandTotal ?? 0,
    currency: order.currency,
    totalQuantity,
    itemCount: items.length,
    itemPreviewLimit: ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
    hasMoreItems: items.length > ORDER_HISTORY_ITEM_PREVIEW_LIMIT,
    itemsPreview,
    shipment: order.shipment
      ? {
          courierName: order.shipment.courierName,
          trackingNumber: order.shipment.trackingNumber,
          estimatedDeliveryDate: order.shipment.estimatedDeliveryDate ?? null,
        }
      : null,
    invoice: formatCompactOrderInvoice(order.invoice),
    reservationExpiresAt: PENDING_ORDER_STATUSES.has(order.status)
      ? order.reservationExpiresAt || null
      : null,
  };
};

export const formatCustomerPaymentSummary = (order, payment = null) => ({
  method: order.paymentMethod,
  status: order.paymentStatus,
  amount: order.pricingSnapshot?.grandTotal ?? 0,
  currency: order.currency,
  capturedAmount:
    payment && payment.providerPaymentStatus === PROVIDER_PAYMENT_STATUSES.CAPTURED
      ? payment.amount
      : 0,
  paidAt: payment?.capturedAt || null,
});

export const formatCustomerOrderDetails = (order, payment = null, now = new Date()) => ({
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
        code: order.couponSnapshot.code,
        type: order.couponSnapshot.type,
        value: order.couponSnapshot.value,
        discountAmount: order.couponSnapshot.discountAmount,
      }
    : null,
  shipping: {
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
  payment: formatCustomerPaymentSummary(order, payment),
  shipment: formatCustomerShipment(order.shipment),
  invoice: formatCompactOrderInvoice(order.invoice),
  billingAddress: order.billingAddressSnapshot
    ? {
        name: order.billingAddressSnapshot.name,
        phone: order.billingAddressSnapshot.phone,
        line1: order.billingAddressSnapshot.line1,
        line2: order.billingAddressSnapshot.line2 ?? null,
        landmark: order.billingAddressSnapshot.landmark ?? null,
        city: order.billingAddressSnapshot.city,
        state: order.billingAddressSnapshot.state,
        pincode: order.billingAddressSnapshot.pincode,
        countryCode: order.billingAddressSnapshot.countryCode,
        type: order.billingAddressSnapshot.type,
      }
    : null,
  timeline: formatCustomerOrderTimeline(order.statusHistory),
  cancellation:
    order.status === ORDER_STATUSES.CANCELLED && order.cancellation?.cancelledAt
      ? {
          cancelledAt: order.cancellation.cancelledAt,
          reason: getCustomerSafeCancellationReason({
            reasonCode: order.cancellation.reasonCode,
            legacyReason: order.cancellation.reason,
            cancelledByActorType: order.cancellation.cancelledByActorType,
          }),
        }
      : null,
  eligibility: deriveCustomerActionEligibility(order, now),
});

export const listCustomerOrders = async ({
  userId,
  page = ORDER_HISTORY_DEFAULT_PAGE,
  limit = ORDER_HISTORY_DEFAULT_LIMIT,
  status,
  paymentStatus,
  paymentMethod,
  search,
  startDate,
  endDate,
  sort = 'newest',
}) => {
  const filter = { user: userId };

  if (status) {
    filter.status = status;
  }
  if (paymentStatus) {
    filter.paymentStatus = paymentStatus;
  }
  if (paymentMethod) {
    filter.paymentMethod = paymentMethod;
  }
  if (search) {
    filter.orderNumber = { $regex: escapeRegex(search.trim()), $options: 'i' };
  }
  if (startDate || endDate) {
    filter.createdAt = {};
    if (startDate) {
      filter.createdAt.$gte = parseIstStartDate(startDate);
    }
    if (endDate) {
      const endBoundary = parseIstEndDateExclusive(endDate);
      filter.createdAt[endBoundary.op] = endBoundary.date;
    }
  }

  const sortOrder = sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
  const skip = (page - 1) * limit;

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .select(ORDER_HISTORY_PROJECTION)
      .sort(sortOrder)
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  return {
    orders: orders.map(formatCustomerOrderSummary),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
};

export const getCustomerOrderDetails = async ({ orderId, userId, now = new Date() }) => {
  const order = await Order.findOne({ _id: orderId, user: userId }).lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  let payment = null;
  if (order.paymentMethod === PAYMENT_METHODS.ONLINE) {
    payment = await Payment.findOne({ order: order._id, user: userId })
      .select('providerPaymentStatus amount capturedAt')
      .sort({ createdAt: -1, _id: -1 })
      .lean();
  }

  return formatCustomerOrderDetails(order, payment, now);
};

export const getCustomerOrderTimeline = async ({ orderId, userId }) => {
  const order = await Order.findOne({ _id: orderId, user: userId })
    .select('orderNumber status statusHistory')
    .lean();

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    currentStatus: order.status,
    timeline: formatCustomerOrderTimeline(order.statusHistory),
  };
};

export default {
  deriveCustomerActionEligibility,
  formatCustomerOrderTimeline,
  formatCustomerOrderSummary,
  formatCustomerPaymentSummary,
  formatCustomerOrderDetails,
  listCustomerOrders,
  getCustomerOrderDetails,
  getCustomerOrderTimeline,
};
