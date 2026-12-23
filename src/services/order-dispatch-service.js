import mongoose from 'mongoose';

import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  SHIPMENT_CORRECTION_HISTORY_MAX,
} from '../constants/order-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import Invoice from '../models/invoice-model.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { formatAdminOrderDetails } from './admin-order-service.js';
import { sendOrderDispatchedEmail } from './email-service.js';
import { ensureInvoiceReadyForOrder } from './invoice-service.js';
import { validateOrderStateTransition } from './order-lifecycle-service.js';

const ADMIN_PAYMENT_PROJECTION =
  'providerPaymentStatus amount currency razorpayOrderId razorpayPaymentId capturedAt reconciliationRequired reconciliationReason';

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

export const formatAdminShipmentDetails = (order) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  shipment: formatAdminShipment(order.shipment),
});

const isMatchingShipment = (existingShipment, incoming) =>
  Boolean(existingShipment) &&
  existingShipment.courierName === incoming.courierName &&
  existingShipment.trackingNumber === incoming.trackingNumber &&
  (existingShipment.trackingUrl ?? null) === (incoming.trackingUrl ?? null) &&
  (existingShipment.estimatedDeliveryDate ?? null) === (incoming.estimatedDeliveryDate ?? null);

const loadOnlinePaymentForAdmin = async (order) => {
  if (order.paymentMethod !== PAYMENT_METHODS.ONLINE) return null;
  return Payment.findOne({ order: order._id })
    .select(ADMIN_PAYMENT_PROJECTION)
    .sort({ createdAt: -1, _id: -1 })
    .lean();
};

export const dispatchOrder = async ({
  orderId,
  courierName,
  trackingNumber,
  trackingUrl = null,
  estimatedDeliveryDate = null,
  adminId,
  requestId = null,
  now = new Date(),
  s3ClientOverride = undefined,
  pdfGeneratorOverride = null,
}) => {
  const existing = await Order.findById(orderId).lean();
  if (!existing) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const normalizedIncoming = {
    courierName: courierName.trim(),
    trackingNumber: trackingNumber.trim(),
    trackingUrl: trackingUrl ? trackingUrl.trim() : null,
    estimatedDeliveryDate: estimatedDeliveryDate ? estimatedDeliveryDate.trim() : null,
  };

  if (existing.status === ORDER_STATUSES.SHIPPED && existing.shipment) {
    if (isMatchingShipment(existing.shipment, normalizedIncoming)) {
      const payment = await loadOnlinePaymentForAdmin(existing);
      return {
        order: formatAdminOrderDetails(existing, payment),
        idempotentReplay: true,
      };
    }

    throw new AppError(
      'Order is already dispatched with different shipment details; use the shipment correction endpoint',
      409,
      'ORDER_ALREADY_DISPATCHED',
    );
  }

  if (existing.status !== ORDER_STATUSES.PROCESSING) {
    throw new AppError(
      `Order in status '${existing.status}' cannot be dispatched; order must be PROCESSING`,
      409,
      'INVALID_ORDER_TRANSITION',
    );
  }

  validateOrderStateTransition({
    currentStatus: existing.status,
    nextStatus: ORDER_STATUSES.SHIPPED,
    statusHistory: existing.statusHistory,
  });

  if (
    existing.paymentMethod === PAYMENT_METHODS.ONLINE &&
    existing.paymentStatus !== PAYMENT_STATUSES.PAID
  ) {
    throw new AppError('Online order must be PAID before dispatch', 409, 'ORDER_PAYMENT_NOT_PAID');
  }

  const reservation = await InventoryReservation.findOne({ order: existing._id })
    .select('status')
    .lean();

  if (!reservation || reservation.status !== RESERVATION_STATUSES.COMMITTED) {
    throw new AppError(
      'Order inventory reservation must be COMMITTED before dispatch',
      409,
      'INVENTORY_RESERVATION_NOT_COMMITTED',
    );
  }

  // Automatic invoice generation before marking order SHIPPED (Option A)
  const readyInvoice = await ensureInvoiceReadyForOrder({
    order: existing,
    now,
    s3ClientOverride,
    pdfGeneratorOverride,
  });

  const issuedAt = readyInvoice.issuedAt || now;
  const shipmentPayload = {
    ...normalizedIncoming,
    shippedAt: now,
    shippedBy: adminId,
    updatedAt: now,
    updatedBy: adminId,
    correctionHistory: [],
  };

  let updated = null;
  let idempotentFromTx = false;

  const isConnected = mongoose.connection?.readyState === 1;
  const isSessionOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  if ((isConnected || isSessionOverridden) && typeof mongoose.startSession === 'function') {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const freshInvoice = await Invoice.findById(readyInvoice._id, null, { session })
          .select('isVoided generationStatus issuedAt')
          .lean();
        if (freshInvoice && freshInvoice.isVoided) {
          throw new AppError(
            'Order was cancelled and invoice preparation was voided before dispatch completed',
            409,
            'INVOICE_PREPARATION_VOIDED',
          );
        }

        updated = await Order.findOneAndUpdate(
          {
            _id: existing._id,
            status: ORDER_STATUSES.PROCESSING,
            __v: existing.__v,
            shipment: null,
          },
          {
            $set: {
              status: ORDER_STATUSES.SHIPPED,
              shipment: shipmentPayload,
              invoice: {
                invoiceId: readyInvoice._id,
                invoiceNumber: readyInvoice.invoiceNumber,
                issuedAt,
              },
            },
            $push: {
              statusHistory: {
                previousStatus: ORDER_STATUSES.PROCESSING,
                newStatus: ORDER_STATUSES.SHIPPED,
                actorType: 'admin',
                actorId: adminId,
                reason: 'order_dispatched',
                timestamp: now,
              },
            },
            $inc: { __v: 1 },
          },
          { returnDocument: 'after', session },
        ).lean();

        if (!updated) {
          const latest = await Order.findById(existing._id, null, { session }).lean();
          if (latest && latest.status === ORDER_STATUSES.SHIPPED && latest.shipment) {
            if (isMatchingShipment(latest.shipment, normalizedIncoming)) {
              updated = latest;
              idempotentFromTx = true;
              return;
            }
            throw new AppError(
              'Order is already dispatched with different shipment details; use the shipment correction endpoint',
              409,
              'ORDER_ALREADY_DISPATCHED',
            );
          }
          throw new AppError(
            'Order was modified concurrently; please refresh and retry',
            409,
            'ORDER_CONCURRENT_MODIFICATION',
          );
        }

        if (!freshInvoice?.issuedAt) {
          await Invoice.findOneAndUpdate(
            { _id: readyInvoice._id, issuedAt: null, isVoided: { $ne: true } },
            { $set: { issuedAt } },
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }
  } else {
    updated = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        status: ORDER_STATUSES.PROCESSING,
        __v: existing.__v,
        shipment: null,
      },
      {
        $set: {
          status: ORDER_STATUSES.SHIPPED,
          shipment: shipmentPayload,
          invoice: {
            invoiceId: readyInvoice._id,
            invoiceNumber: readyInvoice.invoiceNumber,
            issuedAt,
          },
        },
        $push: {
          statusHistory: {
            previousStatus: ORDER_STATUSES.PROCESSING,
            newStatus: ORDER_STATUSES.SHIPPED,
            actorType: 'admin',
            actorId: adminId,
            reason: 'order_dispatched',
            timestamp: now,
          },
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after' },
    ).lean();

    if (!updated) {
      const latest = await Order.findById(existing._id).lean();
      if (latest && latest.status === ORDER_STATUSES.SHIPPED && latest.shipment) {
        if (isMatchingShipment(latest.shipment, normalizedIncoming)) {
          const payment = await loadOnlinePaymentForAdmin(latest);
          return {
            order: formatAdminOrderDetails(latest, payment),
            idempotentReplay: true,
          };
        }
        throw new AppError(
          'Order is already dispatched with different shipment details; use the shipment correction endpoint',
          409,
          'ORDER_ALREADY_DISPATCHED',
        );
      }

      throw new AppError(
        'Order was modified concurrently; please refresh and retry',
        409,
        'ORDER_CONCURRENT_MODIFICATION',
      );
    }

    if (!readyInvoice.issuedAt) {
      await Invoice.findOneAndUpdate(
        { _id: readyInvoice._id, issuedAt: null, isVoided: { $ne: true } },
        { $set: { issuedAt } },
      );
    }
  }

  if (idempotentFromTx) {
    const payment = await loadOnlinePaymentForAdmin(updated);
    return {
      order: formatAdminOrderDetails(updated, payment),
      idempotentReplay: true,
    };
  }

  logger.info('Admin dispatched order', {
    requestId,
    orderId: updated._id.toString(),
    orderNumber: updated.orderNumber,
    invoiceNumber: readyInvoice.invoiceNumber,
    courierName: normalizedIncoming.courierName,
    adminId: adminId.toString(),
  });

  // Best-effort post-commit notification email; failures must never roll back dispatch
  if (updated.customerSnapshot?.email) {
    try {
      await sendOrderDispatchedEmail({
        recipient: updated.customerSnapshot.email,
        name: updated.customerSnapshot.name,
        orderNumber: updated.orderNumber,
        courierName: normalizedIncoming.courierName,
        trackingNumber: normalizedIncoming.trackingNumber,
        trackingUrl: normalizedIncoming.trackingUrl,
        estimatedDeliveryDate: normalizedIncoming.estimatedDeliveryDate,
        shippedAt: updated.shipment.shippedAt,
        invoiceNumber: readyInvoice.invoiceNumber,
      });
    } catch (err) {
      logger.warn('Failed to send order dispatch email', {
        requestId,
        orderId: updated._id.toString(),
        error: err.message,
      });
    }
  }

  const payment = await loadOnlinePaymentForAdmin(updated);
  return {
    order: formatAdminOrderDetails(updated, payment),
    idempotentReplay: false,
  };
};

export const correctOrderShipment = async ({
  orderId,
  courierName,
  trackingNumber,
  trackingUrl,
  estimatedDeliveryDate,
  reason,
  adminId,
  requestId = null,
  now = new Date(),
}) => {
  const existing = await Order.findById(orderId).lean();
  if (!existing) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (existing.status !== ORDER_STATUSES.SHIPPED) {
    throw new AppError(
      `Shipment can only be corrected while order is SHIPPED (current status: '${existing.status}')`,
      409,
      'SHIPMENT_UPDATE_NOT_ALLOWED',
    );
  }

  if (!existing.shipment) {
    throw new AppError('Shipment details not found for order', 404, 'SHIPMENT_NOT_FOUND');
  }

  const setFields = {};
  const changedFields = [];

  if (courierName !== undefined) {
    const val = courierName.trim();
    if (val !== existing.shipment.courierName) {
      setFields['shipment.courierName'] = val;
      changedFields.push('courierName');
    }
  }
  if (trackingNumber !== undefined) {
    const val = trackingNumber.trim();
    if (val !== existing.shipment.trackingNumber) {
      setFields['shipment.trackingNumber'] = val;
      changedFields.push('trackingNumber');
    }
  }
  if (trackingUrl !== undefined) {
    const val = trackingUrl ? trackingUrl.trim() : null;
    if (val !== (existing.shipment.trackingUrl ?? null)) {
      setFields['shipment.trackingUrl'] = val;
      changedFields.push('trackingUrl');
    }
  }
  if (estimatedDeliveryDate !== undefined) {
    const val = estimatedDeliveryDate ? estimatedDeliveryDate.trim() : null;
    if (val !== (existing.shipment.estimatedDeliveryDate ?? null)) {
      setFields['shipment.estimatedDeliveryDate'] = val;
      changedFields.push('estimatedDeliveryDate');
    }
  }

  if (changedFields.length === 0) {
    return {
      shipment: formatAdminShipmentDetails(existing),
      noOp: true,
    };
  }

  setFields['shipment.updatedAt'] = now;
  setFields['shipment.updatedBy'] = adminId;

  const updated = await Order.findOneAndUpdate(
    {
      _id: existing._id,
      status: ORDER_STATUSES.SHIPPED,
      __v: existing.__v,
    },
    {
      $set: setFields,
      $push: {
        'shipment.correctionHistory': {
          $each: [
            {
              changedFields,
              reason: reason.trim(),
              updatedBy: adminId,
              updatedAt: now,
            },
          ],
          $slice: -SHIPMENT_CORRECTION_HISTORY_MAX,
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

  logger.info('Admin corrected order shipment', {
    requestId,
    orderId: updated._id.toString(),
    orderNumber: updated.orderNumber,
    changedFields,
    adminId: adminId.toString(),
  });

  return {
    shipment: formatAdminShipmentDetails(updated),
    noOp: false,
  };
};

export const getAdminOrderShipment = async ({ orderId }) => {
  const order = await Order.findById(orderId).select('orderNumber status shipment').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return formatAdminShipmentDetails(order);
};

export const getCustomerOrderTracking = async ({ orderId, userId }) => {
  const order = await Order.findOne({ _id: orderId, user: userId })
    .select('orderNumber status shipment')
    .lean();

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    status: order.status,
    shipment: formatCustomerShipment(order.shipment),
  };
};

export default {
  formatCustomerShipment,
  formatAdminShipment,
  formatAdminShipmentDetails,
  dispatchOrder,
  correctOrderShipment,
  getAdminOrderShipment,
  getCustomerOrderTracking,
};
