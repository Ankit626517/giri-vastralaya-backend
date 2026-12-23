import mongoose from 'mongoose';

import {
  ADMIN_CANCELLABLE_STATUSES,
  ADMIN_CANCELLATION_REASON_CODES,
  CANCELLATION_SCOPE,
  CANCELLATION_SOURCES,
  COMMITTED_INVENTORY_RESTORATION_STATUSES,
  CUSTOMER_CANCELLABLE_STATUSES,
  CUSTOMER_CANCELLATION_REASON_CODES,
  INVENTORY_RESTORATION_STATUSES,
  NOTIFICATION_RESOURCE_TYPES,
  NOTIFICATION_TYPES,
  PENDING_INVENTORY_RELEASE_STATUSES,
  REFUND_OBLIGATION_SOURCES,
  REFUND_OBLIGATION_TYPES,
  getCustomerSafeCancellationReason,
} from '../constants/cancellation-constants.js';
import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../constants/order-constants.js';
import { PAYMENT_PROVIDERS, PROVIDER_PAYMENT_STATUSES } from '../constants/payment-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import InventoryRestoration from '../models/inventory-restoration-model.js';
import Invoice from '../models/invoice-model.js';
import Order from '../models/order-model.js';
import Payment from '../models/payment-model.js';
import RefundObligation from '../models/refund-obligation-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { reverseCouponUsage } from './coupon-reservation-service.js';
import {
  sendAdminOrderCancellationEmail,
  sendInventoryRestorationPendingEmail,
  sendOrderCancellationEmail,
} from './email-service.js';
import { releaseInventoryReservation } from './inventory-reservation-service.js';
import { createInventoryRestorationObligation } from './inventory-restoration-service.js';
import { voidInvoicePreparationInSession } from './invoice-service.js';
import { persistAdminNotifications, persistCustomerNotification } from './notification-service.js';
import {
  createRefundObligation,
  formatAdminRefundObligation,
  formatCustomerRefundSummary,
} from './refund-obligation-service.js';
import { getStoreSettings } from './store-settings-service.js';

const requireTransactionSession = async () => {
  const isConnected = mongoose.connection?.readyState === 1;
  const isSessionOverridden = mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  if ((!isConnected && !isSessionOverridden) || typeof mongoose.startSession !== 'function') {
    throw new AppError(
      'MongoDB transaction support is required to cancel an order',
      503,
      'ORDER_TRANSACTION_REQUIRED',
    );
  }
  return mongoose.startSession();
};

const formatCustomerCancellationResponse = ({
  order,
  refundObligations = [],
  idempotentRetry,
}) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  cancelledAt: order.cancellation?.cancelledAt || null,
  reasonCode:
    order.cancellation?.cancelledByActorType === 'admin' &&
    (order.cancellation?.reasonCode === 'SUSPECTED_FRAUD' ||
      order.cancellation?.reasonCode === 'OPERATIONAL_ISSUE')
      ? null
      : order.cancellation?.reasonCode || null,
  reason: getCustomerSafeCancellationReason({
    reasonCode: order.cancellation?.reasonCode,
    legacyReason: order.cancellation?.reason,
    cancelledByActorType: order.cancellation?.cancelledByActorType,
  }),
  refund: formatCustomerRefundSummary(refundObligations),
  idempotentRetry: Boolean(idempotentRetry),
});

const formatAdminCancellationResponse = ({
  order,
  inventoryRestoration = null,
  couponRestorationStatus = null,
  refundObligations = [],
  invoiceVoidStatus = null,
  reconciliationRequired = false,
  idempotentRetry = false,
}) => ({
  orderId: order._id.toString(),
  orderNumber: order.orderNumber,
  status: order.status,
  cancellation: {
    cancelledAt: order.cancellation?.cancelledAt || null,
    cancelledBy: order.cancellation?.cancelledBy ? order.cancellation.cancelledBy.toString() : null,
    cancelledByActorType: order.cancellation?.cancelledByActorType || null,
    previousStatus: order.cancellation?.previousStatus || null,
    reasonCode: order.cancellation?.reasonCode || null,
    reasonNote: order.cancellation?.reasonNote || null,
    reason: order.cancellation?.reason || null,
    source: order.cancellation?.source || null,
  },
  inventoryRestoration: inventoryRestoration
    ? {
        id: inventoryRestoration._id.toString(),
        status: inventoryRestoration.status,
        itemCount: (inventoryRestoration.items || []).length,
      }
    : null,
  couponRestorationStatus,
  refundObligations: refundObligations.map(formatAdminRefundObligation),
  invoiceVoidStatus,
  reconciliationRequired: Boolean(reconciliationRequired),
  idempotentRetry: Boolean(idempotentRetry),
});

export const evaluateCustomerCancellationEligibility = (order) => {
  const currentStatus = order.status;
  const policyAllowCancellation = order.policySnapshot?.allowCancellation !== false;

  if (currentStatus === ORDER_STATUSES.CANCELLED) {
    return {
      canCancel: false,
      reason: 'ORDER_ALREADY_CANCELLED',
      currentStatus,
      allowedReasonCodes: [],
      cancellationScope: CANCELLATION_SCOPE,
      refundApplicable: false,
    };
  }

  if (
    currentStatus === ORDER_STATUSES.SHIPPED ||
    currentStatus === ORDER_STATUSES.OUT_FOR_DELIVERY
  ) {
    return {
      canCancel: false,
      reason: 'ORDER_ALREADY_SHIPPED',
      currentStatus,
      allowedReasonCodes: [],
      cancellationScope: CANCELLATION_SCOPE,
      refundApplicable: false,
    };
  }

  if (currentStatus === ORDER_STATUSES.DELIVERED) {
    return {
      canCancel: false,
      reason: 'ORDER_ALREADY_DELIVERED',
      currentStatus,
      allowedReasonCodes: [],
      cancellationScope: CANCELLATION_SCOPE,
      refundApplicable: false,
    };
  }

  if (!CUSTOMER_CANCELLABLE_STATUSES.includes(currentStatus)) {
    return {
      canCancel: false,
      reason: 'ORDER_CANCELLATION_NOT_ALLOWED',
      currentStatus,
      allowedReasonCodes: [],
      cancellationScope: CANCELLATION_SCOPE,
      refundApplicable: false,
    };
  }

  if (!policyAllowCancellation) {
    return {
      canCancel: false,
      reason: 'CUSTOMER_CANCELLATION_DISABLED',
      currentStatus,
      allowedReasonCodes: [],
      cancellationScope: CANCELLATION_SCOPE,
      refundApplicable: false,
    };
  }

  const refundApplicable =
    order.paymentMethod === PAYMENT_METHODS.ONLINE && order.paymentStatus === PAYMENT_STATUSES.PAID;

  return {
    canCancel: true,
    reason: null,
    currentStatus,
    allowedReasonCodes: CUSTOMER_CANCELLATION_REASON_CODES,
    cancellationScope: CANCELLATION_SCOPE,
    refundApplicable,
  };
};

export const getCustomerCancellationEligibility = async ({ orderId, userId }) => {
  const order = await Order.findOne({ _id: orderId, user: userId })
    .select('orderNumber status paymentMethod paymentStatus policySnapshot')
    .lean();

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    ...evaluateCustomerCancellationEligibility(order),
  };
};

export const getAdminCancellationDetails = async ({ orderId }) => {
  const order = await Order.findById(orderId)
    .select('orderNumber status paymentMethod paymentStatus cancellation')
    .lean();

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.status !== ORDER_STATUSES.CANCELLED) {
    throw new AppError('Order is not cancelled', 409, 'ORDER_CANCELLATION_NOT_ALLOWED');
  }

  const [inventoryRestoration, refundObligations, invoice, payment] = await Promise.all([
    InventoryRestoration.findOne({ order: order._id }).lean(),
    RefundObligation.find({ order: order._id }).sort({ createdAt: -1 }).lean(),
    Invoice.findOne({ order: order._id }).select('isVoided issuedAt generationStatus').lean(),
    Payment.findOne({ order: order._id })
      .sort({ createdAt: -1 })
      .select('reconciliationRequired')
      .lean(),
  ]);

  let invoiceVoidStatus = 'NONE';
  if (invoice) {
    invoiceVoidStatus = invoice.isVoided ? 'VOIDED' : invoice.issuedAt ? 'ISSUED' : 'UNISSUED';
  }

  return formatAdminCancellationResponse({
    order,
    inventoryRestoration,
    couponRestorationStatus: null,
    refundObligations,
    invoiceVoidStatus,
    reconciliationRequired: Boolean(
      payment?.reconciliationRequired || refundObligations.some((ob) => ob.reconciliationRequired),
    ),
    idempotentRetry: false,
  });
};

const assertValidCancellationReason = ({ actorType, reasonCode, reasonNote }) => {
  const allowedCodes =
    actorType === 'admin' ? ADMIN_CANCELLATION_REASON_CODES : CUSTOMER_CANCELLATION_REASON_CODES;
  if (!allowedCodes.includes(reasonCode)) {
    throw new AppError(
      `Invalid cancellation reason code '${reasonCode}'`,
      400,
      'INVALID_CANCELLATION_REASON',
    );
  }
  const normalizedNote =
    typeof reasonNote === 'string' && reasonNote.trim() ? reasonNote.trim() : null;
  if (reasonCode === 'OTHER' && !normalizedNote) {
    throw new AppError(
      'reasonNote is required when reasonCode is OTHER',
      400,
      'INVALID_CANCELLATION_REASON',
    );
  }
  return normalizedNote;
};

const buildCancellationErrorForStatus = (status) => {
  if (status === ORDER_STATUSES.SHIPPED || status === ORDER_STATUSES.OUT_FOR_DELIVERY) {
    return new AppError(
      `Order in status '${status}' has already been shipped and cannot be cancelled`,
      409,
      'ORDER_ALREADY_SHIPPED',
    );
  }
  return new AppError(
    `Order in status '${status}' cannot be cancelled`,
    409,
    'ORDER_CANCELLATION_NOT_ALLOWED',
  );
};

export const cancelOrder = async ({
  orderId,
  actorType,
  actorId,
  reasonCode,
  reasonNote = null,
  requestId = null,
  now = new Date(),
}) => {
  const normalizedNote = assertValidCancellationReason({ actorType, reasonCode, reasonNote });
  const source =
    actorType === 'admin' ? CANCELLATION_SOURCES.ADMIN_API : CANCELLATION_SOURCES.CUSTOMER_API;

  const lookupQuery = actorType === 'admin' ? { _id: orderId } : { _id: orderId, user: actorId };

  const preloaded = await Order.findOne(lookupQuery).lean();
  if (!preloaded) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  // Fast idempotent retrieval for already-cancelled orders
  if (preloaded.status === ORDER_STATUSES.CANCELLED) {
    const [refundObligations, inventoryRestoration, invoice] = await Promise.all([
      RefundObligation.find({ order: preloaded._id }).sort({ createdAt: -1 }).lean(),
      actorType === 'admin'
        ? InventoryRestoration.findOne({ order: preloaded._id }).lean()
        : Promise.resolve(null),
      actorType === 'admin'
        ? Invoice.findOne({ order: preloaded._id }).select('isVoided issuedAt').lean()
        : Promise.resolve(null),
    ]);

    return actorType === 'admin'
      ? {
          result: formatAdminCancellationResponse({
            order: preloaded,
            inventoryRestoration,
            refundObligations,
            invoiceVoidStatus: invoice
              ? invoice.isVoided
                ? 'VOIDED'
                : invoice.issuedAt
                  ? 'ISSUED'
                  : 'UNISSUED'
              : 'NONE',
            reconciliationRequired: refundObligations.some((ob) => ob.reconciliationRequired),
            idempotentRetry: true,
          }),
          idempotentRetry: true,
        }
      : {
          result: formatCustomerCancellationResponse({
            order: preloaded,
            refundObligations,
            idempotentRetry: true,
          }),
          idempotentRetry: true,
        };
  }

  const allowedStatuses =
    actorType === 'admin' ? ADMIN_CANCELLABLE_STATUSES : CUSTOMER_CANCELLABLE_STATUSES;
  if (!allowedStatuses.includes(preloaded.status)) {
    throw buildCancellationErrorForStatus(preloaded.status);
  }

  if (actorType === 'customer' && preloaded.policySnapshot?.allowCancellation === false) {
    throw new AppError(
      'Customer cancellation is not enabled for this order',
      409,
      'CUSTOMER_CANCELLATION_DISABLED',
    );
  }

  const session = await requireTransactionSession();
  let txOutcome = null;

  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne(lookupQuery, null, { session }).lean();
      if (!order) {
        throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      if (order.status === ORDER_STATUSES.CANCELLED) {
        const obligations = await RefundObligation.find({ order: order._id }, null, { session })
          .sort({ createdAt: -1 })
          .lean();
        const restoration =
          actorType === 'admin'
            ? await InventoryRestoration.findOne({ order: order._id }, null, { session }).lean()
            : null;
        txOutcome = {
          newlyCancelled: false,
          order,
          refundObligations: obligations,
          inventoryRestoration: restoration,
          couponRestorationStatus: null,
          invoiceVoidStatus: 'NONE',
          reconciliationRequired: obligations.some((ob) => ob.reconciliationRequired),
        };
        return;
      }

      if (!allowedStatuses.includes(order.status)) {
        throw buildCancellationErrorForStatus(order.status);
      }

      if (actorType === 'customer' && order.policySnapshot?.allowCancellation === false) {
        throw new AppError(
          'Customer cancellation is not enabled for this order',
          409,
          'CUSTOMER_CANCELLATION_DISABLED',
        );
      }

      // Check for already-issued invoice before mutating order state
      const existingInvoice = await Invoice.findOne({ order: order._id }, null, { session })
        .select('issuedAt isVoided generationStatus')
        .lean();

      if (existingInvoice && existingInvoice.issuedAt) {
        throw new AppError(
          'Order already has a legally issued invoice and requires manual reconciliation',
          409,
          'INVOICE_ALREADY_ISSUED',
        );
      }

      const previousStatus = order.status;

      // 1. Atomically transition Order to CANCELLED with immutable cancellation metadata
      const cancelledOrder = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: previousStatus,
          __v: order.__v,
        },
        {
          $set: {
            status: ORDER_STATUSES.CANCELLED,
            'cancellation.reason': reasonCode,
            'cancellation.reasonCode': reasonCode,
            'cancellation.reasonNote': normalizedNote,
            'cancellation.previousStatus': previousStatus,
            'cancellation.source': source,
            'cancellation.cancelledBy': actorId,
            'cancellation.cancelledByActorType': actorType,
            'cancellation.cancelledAt': now,
          },
          $push: {
            statusHistory: {
              previousStatus,
              newStatus: ORDER_STATUSES.CANCELLED,
              actorType,
              actorId,
              reason: reasonCode,
              timestamp: now,
            },
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', session },
      ).lean();

      if (!cancelledOrder) {
        throw new AppError(
          'Order was modified concurrently; please refresh and retry',
          409,
          'ORDER_CONCURRENT_MODIFICATION',
        );
      }

      // 2. Hybrid Inventory Restoration
      let inventoryRestoration = null;
      if (PENDING_INVENTORY_RELEASE_STATUSES.includes(previousStatus)) {
        try {
          await releaseInventoryReservation({
            orderId: order._id,
            reason: 'order_cancelled',
            targetStatus: RESERVATION_STATUSES.RELEASED,
            actorType,
            actorId,
            session,
          });
        } catch (err) {
          if (
            err.code === 'RESERVATION_NOT_FOUND' ||
            err.code === 'RESERVATION_ALREADY_COMMITTED'
          ) {
            throw new AppError(
              'Inventory reservation state is inconsistent for pending order cancellation',
              409,
              'INVENTORY_RESTORATION_INCONSISTENT',
            );
          }
          throw err;
        }
      } else if (COMMITTED_INVENTORY_RESTORATION_STATUSES.includes(previousStatus)) {
        const reservation = await InventoryReservation.findOne({ order: order._id }, null, {
          session,
        }).lean();
        if (!reservation || reservation.status !== RESERVATION_STATUSES.COMMITTED) {
          throw new AppError(
            'Committed inventory reservation is missing or inconsistent for order cancellation',
            409,
            'INVENTORY_RESTORATION_INCONSISTENT',
          );
        }
        const restRes = await createInventoryRestorationObligation({
          order: cancelledOrder,
          reservation,
          actorType,
          actorId,
          now,
          session,
        });
        inventoryRestoration = restRes.restoration;
        await Order.findOneAndUpdate(
          { _id: order._id },
          { $set: { 'cancellation.inventoryRestorationId': inventoryRestoration._id } },
          { session },
        );
        cancelledOrder.cancellation.inventoryRestorationId = inventoryRestoration._id;
      }

      // 3. Automatic Coupon Restoration (RESERVED -> RELEASED, REDEEMED -> REVERSED)
      let couponRestorationStatus = 'NOT_APPLICABLE';
      if (order.couponSnapshot?.coupon) {
        const couponRes = await reverseCouponUsage({
          orderId: order._id,
          reason: 'order_cancelled',
          now,
          session,
        });
        couponRestorationStatus = couponRes.couponUsage?.status || 'RESTORED';
      }

      // 4. Refund Obligation Creation (Option C: record obligation now; process actual refund in C4.14)
      const refundObligations = [];
      let reconciliationRequired = false;

      if (order.paymentMethod === PAYMENT_METHODS.ONLINE) {
        const payment = await Payment.findOne({ order: order._id }, null, { session })
          .sort({ createdAt: -1, _id: -1 })
          .lean();

        const isCaptured =
          Boolean(
            payment && payment.providerPaymentStatus === PROVIDER_PAYMENT_STATUSES.CAPTURED,
          ) || order.paymentStatus === PAYMENT_STATUSES.PAID;

        if (isCaptured) {
          const capturedAmount =
            payment && Number.isSafeInteger(payment.amount)
              ? payment.amount
              : (order.pricingSnapshot?.grandTotal ?? 0);
          const previouslyRefunded = Number.isSafeInteger(order.refundedAmount)
            ? order.refundedAmount
            : 0;
          const missingProviderPaymentId = !payment?.razorpayPaymentId;

          const obRes = await createRefundObligation({
            order: cancelledOrder,
            payment,
            provider: payment?.provider || PAYMENT_PROVIDERS.RAZORPAY,
            providerPaymentId: payment?.razorpayPaymentId || null,
            currency: payment?.currency || order.currency,
            capturedAmount,
            previouslyRefundedAmount: previouslyRefunded,
            obligationType: REFUND_OBLIGATION_TYPES.ORDER_CANCELLATION,
            source:
              actorType === 'admin'
                ? REFUND_OBLIGATION_SOURCES.ADMIN_CANCELLATION
                : REFUND_OBLIGATION_SOURCES.CUSTOMER_CANCELLATION,
            reconciliationRequired: missingProviderPaymentId,
            reconciliationReason: missingProviderPaymentId
              ? 'MISSING_PROVIDER_PAYMENT_REFERENCE'
              : null,
            session,
          });
          refundObligations.push(obRes.obligation);
          if (obRes.obligation.reconciliationRequired) reconciliationRequired = true;

          await Order.findOneAndUpdate(
            { _id: order._id },
            { $set: { 'cancellation.refundObligationId': obRes.obligation._id } },
            { session },
          );
          cancelledOrder.cancellation.refundObligationId = obRes.obligation._id;
        } else if (
          payment &&
          payment.providerPaymentStatus === PROVIDER_PAYMENT_STATUSES.AUTHORIZED
        ) {
          reconciliationRequired = true;
          await Payment.findOneAndUpdate(
            { _id: payment._id },
            {
              $set: {
                reconciliationRequired: true,
                reconciliationReason: 'ORDER_CANCELLED_WITH_AUTHORIZED_PAYMENT',
              },
            },
            { session },
          );
        }
      }

      // 5. Void unissued invoice preparation if present
      const voidRes = await voidInvoicePreparationInSession({
        orderId: order._id,
        actorType,
        actorId,
        reason: reasonCode,
        source,
        now,
        session,
      });

      // 6. Transactional in-app notifications
      const safeReasonText = getCustomerSafeCancellationReason({
        reasonCode,
        cancelledByActorType: actorType,
      });

      await persistCustomerNotification({
        userId: cancelledOrder.user,
        type: NOTIFICATION_TYPES.ORDER_CANCELLED,
        title: 'Order cancelled',
        message: `Your order ${cancelledOrder.orderNumber} has been cancelled. ${safeReasonText}.`,
        resourceType: NOTIFICATION_RESOURCE_TYPES.ORDER,
        resourceId: cancelledOrder._id,
        metadata: {
          orderNumber: cancelledOrder.orderNumber,
          previousStatus,
          refundApplicable: refundObligations.length > 0,
        },
        eventKey: `order-cancelled:${cancelledOrder._id.toString()}`,
        session,
      });

      await persistAdminNotifications({
        type: NOTIFICATION_TYPES.ADMIN_ORDER_CANCELLATION_ALERT,
        title: 'Order cancelled',
        message: `Order ${cancelledOrder.orderNumber} was cancelled by ${actorType} (${reasonCode}).`,
        resourceType: NOTIFICATION_RESOURCE_TYPES.ORDER,
        resourceId: cancelledOrder._id,
        metadata: {
          orderNumber: cancelledOrder.orderNumber,
          previousStatus,
          actorType,
          reasonCode,
        },
        eventKey: `admin-order-cancelled:${cancelledOrder._id.toString()}`,
        session,
      });

      if (
        inventoryRestoration &&
        inventoryRestoration.status === INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION
      ) {
        await persistAdminNotifications({
          type: NOTIFICATION_TYPES.INVENTORY_RESTORATION_PENDING,
          title: 'Inventory restoration verification needed',
          message: `Cancelled order ${cancelledOrder.orderNumber} has committed inventory awaiting physical verification.`,
          resourceType: NOTIFICATION_RESOURCE_TYPES.INVENTORY_RESTORATION,
          resourceId: inventoryRestoration._id,
          metadata: {
            orderId: cancelledOrder._id.toString(),
            orderNumber: cancelledOrder.orderNumber,
          },
          eventKey: `inventory-restoration-pending:${inventoryRestoration._id.toString()}`,
          session,
        });
      }

      if (refundObligations.length > 0) {
        const primaryOb = refundObligations[0];
        await persistCustomerNotification({
          userId: cancelledOrder.user,
          type: NOTIFICATION_TYPES.REFUND_OBLIGATION_CREATED,
          title: 'Refund recorded',
          message: `A refund obligation for order ${cancelledOrder.orderNumber} has been recorded and is pending initiation.`,
          resourceType: NOTIFICATION_RESOURCE_TYPES.REFUND_OBLIGATION,
          resourceId: primaryOb._id,
          metadata: {
            orderNumber: cancelledOrder.orderNumber,
            outstandingRefundAmount: primaryOb.outstandingRefundAmount,
            currency: primaryOb.currency,
          },
          eventKey: `refund-obligation-created:${primaryOb._id.toString()}`,
          session,
        });
      }

      txOutcome = {
        newlyCancelled: true,
        order: cancelledOrder,
        refundObligations,
        inventoryRestoration,
        couponRestorationStatus,
        invoiceVoidStatus: voidRes.status,
        reconciliationRequired,
      };
    });
  } finally {
    await session.endSession();
  }

  // Strictly post-commit best-effort email delivery (never inside transaction, never on retry)
  if (txOutcome?.newlyCancelled) {
    const { order: cancelledOrder, refundObligations, inventoryRestoration } = txOutcome;
    const primaryRefund = refundObligations[0] || null;
    const safeReason = getCustomerSafeCancellationReason({
      reasonCode: cancelledOrder.cancellation?.reasonCode,
      cancelledByActorType: actorType,
    });

    if (cancelledOrder.customerSnapshot?.email) {
      try {
        await sendOrderCancellationEmail({
          recipient: cancelledOrder.customerSnapshot.email,
          name: cancelledOrder.customerSnapshot.name,
          orderNumber: cancelledOrder.orderNumber,
          safeReason,
          reasonNote: actorType === 'customer' ? normalizedNote : null,
          paymentMethod: cancelledOrder.paymentMethod,
          refundableAmountPaise: primaryRefund ? primaryRefund.outstandingRefundAmount : 0,
          refundStatus: primaryRefund ? primaryRefund.status : null,
        });
      } catch (err) {
        logger.warn('Failed to send customer order cancellation email', {
          requestId,
          orderId: cancelledOrder._id.toString(),
          error: err.message,
        });
      }
    }

    // Admin notification email only if trusted recipient is configured
    let adminEmail = process.env.ADMIN_NOTIFICATION_EMAIL?.trim() || null;
    if (!adminEmail) {
      try {
        const settings = await getStoreSettings();
        adminEmail = settings?.general?.supportEmail || null;
      } catch {
        adminEmail = null;
      }
    }

    if (adminEmail) {
      try {
        await sendAdminOrderCancellationEmail({
          recipient: adminEmail,
          orderNumber: cancelledOrder.orderNumber,
          previousStatus: cancelledOrder.cancellation?.previousStatus,
          actorType,
          reasonCode,
          hasRefundObligation: Boolean(primaryRefund),
          hasPendingInventoryVerification: Boolean(inventoryRestoration),
        });
      } catch (err) {
        logger.warn('Failed to send admin order cancellation email', {
          requestId,
          orderId: cancelledOrder._id.toString(),
          error: err.message,
        });
      }

      if (inventoryRestoration) {
        try {
          await sendInventoryRestorationPendingEmail({
            recipient: adminEmail,
            orderNumber: cancelledOrder.orderNumber,
            restorationId: inventoryRestoration._id.toString(),
            itemCount: (inventoryRestoration.items || []).length,
          });
        } catch (err) {
          logger.warn('Failed to send inventory restoration pending email', {
            requestId,
            orderId: cancelledOrder._id.toString(),
            error: err.message,
          });
        }
      }
    }

    logger.info('Order cancelled successfully', {
      requestId,
      orderId: cancelledOrder._id.toString(),
      orderNumber: cancelledOrder.orderNumber,
      actorType,
      previousStatus: cancelledOrder.cancellation?.previousStatus,
      reasonCode,
      hasInventoryRestoration: Boolean(inventoryRestoration),
      hasRefundObligation: refundObligations.length > 0,
      invoiceVoidStatus: txOutcome.invoiceVoidStatus,
    });
  }

  return actorType === 'admin'
    ? {
        result: formatAdminCancellationResponse({
          order: txOutcome.order,
          inventoryRestoration: txOutcome.inventoryRestoration,
          couponRestorationStatus: txOutcome.couponRestorationStatus,
          refundObligations: txOutcome.refundObligations,
          invoiceVoidStatus: txOutcome.invoiceVoidStatus,
          reconciliationRequired: txOutcome.reconciliationRequired,
          idempotentRetry: !txOutcome.newlyCancelled,
        }),
        idempotentRetry: !txOutcome.newlyCancelled,
      }
    : {
        result: formatCustomerCancellationResponse({
          order: txOutcome.order,
          refundObligations: txOutcome.refundObligations,
          idempotentRetry: !txOutcome.newlyCancelled,
        }),
        idempotentRetry: !txOutcome.newlyCancelled,
      };
};

export default {
  evaluateCustomerCancellationEligibility,
  getCustomerCancellationEligibility,
  getAdminCancellationDetails,
  cancelOrder,
};
