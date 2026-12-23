import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import nodemailer from 'nodemailer';
import request from 'supertest';

import app from '../../src/app/app.js';
import {
  ADMIN_CANCELLATION_REASON_CODES,
  CUSTOMER_CANCELLATION_REASON_CODES,
  INVENTORY_RESTORATION_STATUSES,
  REFUND_OBLIGATION_STATUSES,
  REFUND_OBLIGATION_TYPES,
  getCustomerSafeCancellationReason,
} from '../../src/constants/cancellation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import {
  sendAdminOrderCancellationEmail,
  sendInventoryRestorationPendingEmail,
  sendLatePaymentRefundPendingEmail,
  sendOrderCancellationEmail,
} from '../../src/services/email-service.js';
import { validateRestorationResolutionItems } from '../../src/services/inventory-restoration-service.js';
import { buildPrivateInvoiceKey } from '../../src/services/invoice-service.js';
import { formatNotificationResponse } from '../../src/services/notification-service.js';
import { evaluateCustomerCancellationEligibility } from '../../src/services/order-cancellation-service.js';
import {
  buildRefundObligationDedupKey,
  calculateRefundObligationAmounts,
  formatCustomerRefundSummary,
} from '../../src/services/refund-obligation-service.js';
import {
  adminCancelOrderRequestSchema,
  customerCancelOrderRequestSchema,
  resolveInventoryRestorationRequestSchema,
} from '../../src/validators/cancellation-schema.js';
import { listNotificationsQuerySchema } from '../../src/validators/notification-schema.js';

const VALID_ID = '507f1f77bcf86cd799439011';
const VALID_ID_2 = '507f1f77bcf86cd799439012';

describe('C4.12 Unit Tests: Cancellation, Restoration, Refunds, Invoice Fencing & Notifications', () => {
  it('enforces customer cancellation eligibility across order statuses and immutable policy snapshot', () => {
    for (const status of [
      ORDER_STATUSES.PENDING_PAYMENT,
      ORDER_STATUSES.PENDING_COD_CONFIRMATION,
      ORDER_STATUSES.CONFIRMED,
      ORDER_STATUSES.PROCESSING,
    ]) {
      const res = evaluateCustomerCancellationEligibility({
        status,
        paymentMethod: PAYMENT_METHODS.COD,
        paymentStatus: PAYMENT_STATUSES.PENDING,
        policySnapshot: { allowCancellation: true },
      });
      assert.equal(res.canCancel, true);
      assert.equal(res.cancellationScope, 'FULL_ORDER');
      assert.deepEqual(res.allowedReasonCodes, CUSTOMER_CANCELLATION_REASON_CODES);
    }

    const paidConfirmed = evaluateCustomerCancellationEligibility({
      status: ORDER_STATUSES.CONFIRMED,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      paymentStatus: PAYMENT_STATUSES.PAID,
      policySnapshot: { allowCancellation: true },
    });
    assert.equal(paidConfirmed.canCancel, true);
    assert.equal(paidConfirmed.refundApplicable, true);

    assert.equal(
      evaluateCustomerCancellationEligibility({
        status: ORDER_STATUSES.SHIPPED,
        policySnapshot: { allowCancellation: true },
      }).reason,
      'ORDER_ALREADY_SHIPPED',
    );
    assert.equal(
      evaluateCustomerCancellationEligibility({
        status: ORDER_STATUSES.DELIVERED,
        policySnapshot: { allowCancellation: true },
      }).reason,
      'ORDER_ALREADY_DELIVERED',
    );
    assert.equal(
      evaluateCustomerCancellationEligibility({
        status: ORDER_STATUSES.CANCELLED,
        policySnapshot: { allowCancellation: true },
      }).reason,
      'ORDER_ALREADY_CANCELLED',
    );
    assert.equal(
      evaluateCustomerCancellationEligibility({
        status: ORDER_STATUSES.CONFIRMED,
        policySnapshot: { allowCancellation: false },
      }).reason,
      'CUSTOMER_CANCELLATION_DISABLED',
    );
  });

  it('validates actor-specific cancellation reasons, OTHER note requirement, and rejects unknown fields', () => {
    assert.equal(
      customerCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: { reasonCode: 'CHANGED_MIND', reasonNote: '  Changed my mind  ' },
      }).success,
      true,
    );

    // Customer cannot use admin-only reason codes
    assert.equal(
      customerCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: { reasonCode: 'SUSPECTED_FRAUD' },
      }).success,
      false,
    );

    // OTHER requires non-empty reasonNote
    assert.equal(
      customerCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: { reasonCode: 'OTHER', reasonNote: '   ' },
      }).success,
      false,
    );

    assert.equal(
      customerCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: { reasonCode: 'OTHER', reasonNote: 'Ordered incorrect festival outfit' },
      }).success,
      true,
    );

    // Reject client-supplied refundAmount or partial items
    assert.equal(
      customerCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: { reasonCode: 'CHANGED_MIND', refundAmount: 1000 },
      }).success,
      false,
    );

    // Admin reason codes accepted
    for (const code of ADMIN_CANCELLATION_REASON_CODES) {
      const res = adminCancelOrderRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body:
          code === 'OTHER'
            ? { reasonCode: code, reasonNote: 'Manual check' }
            : { reasonCode: code },
      });
      assert.equal(res.success, true, `Expected admin reason ${code} to pass`);
    }
  });

  it('redacts internal fraud and operational reasons from customer-safe descriptions', () => {
    assert.equal(
      getCustomerSafeCancellationReason({
        reasonCode: 'SUSPECTED_FRAUD',
        cancelledByActorType: 'admin',
      }),
      'Order was cancelled by the store',
    );
    assert.equal(
      getCustomerSafeCancellationReason({
        reasonCode: 'OPERATIONAL_ISSUE',
        cancelledByActorType: 'admin',
      }),
      'Order was cancelled by the store',
    );
    assert.equal(
      getCustomerSafeCancellationReason({
        legacyReason: 'reservation_expired',
        cancelledByActorType: 'system',
      }),
      'Order expired because payment or confirmation was not completed in time',
    );
  });

  it('validates inventory restoration resolution quantities strictly (complete match, no partial)', () => {
    const obligationItems = [
      { product: VALID_ID, variantId: VALID_ID_2, sku: 'GV-KURTA-M', committedQuantity: 3 },
    ];

    const restored = validateRestorationResolutionItems(obligationItems, [
      { variantId: VALID_ID_2, resellableQuantity: 3, nonResellableQuantity: 0 },
    ]);
    assert.equal(restored.targetStatus, INVENTORY_RESTORATION_STATUSES.RESTORED);

    const adjusted = validateRestorationResolutionItems(obligationItems, [
      {
        variantId: VALID_ID_2,
        resellableQuantity: 2,
        nonResellableQuantity: 1,
        dispositionNote: 'Torn seam',
      },
    ]);
    assert.equal(adjusted.targetStatus, INVENTORY_RESTORATION_STATUSES.RESOLVED_WITH_ADJUSTMENT);

    assert.throws(
      () =>
        validateRestorationResolutionItems(obligationItems, [
          { variantId: VALID_ID_2, resellableQuantity: 1, nonResellableQuantity: 1 },
        ]),
      (err) => err.code === 'INVENTORY_RESTORATION_INCONSISTENT',
    );

    assert.equal(
      resolveInventoryRestorationRequestSchema.safeParse({
        params: { id: VALID_ID },
        query: {},
        body: {
          items: [{ variantId: VALID_ID_2, resellableQuantity: -1, nonResellableQuantity: 1 }],
          reasonNote: 'Bad input',
        },
      }).success,
      false,
    );
  });

  it('calculates integer paise refund obligations, builds unique capture dedup keys, and formats customer-safe summaries', () => {
    const amounts = calculateRefundObligationAmounts({
      capturedAmount: 149900,
      previouslyRefundedAmount: 20000,
    });
    assert.deepEqual(amounts, {
      capturedAmount: 149900,
      previouslyRefundedAmount: 20000,
      outstandingRefundAmount: 129900,
    });

    assert.throws(
      () =>
        calculateRefundObligationAmounts({ capturedAmount: 1000, previouslyRefundedAmount: 1001 }),
      (err) => err.code === 'REFUND_RECONCILIATION_REQUIRED',
    );

    assert.equal(
      buildRefundObligationDedupKey({
        provider: 'razorpay',
        providerPaymentId: 'pay_ABC123',
        orderId: VALID_ID,
        obligationType: REFUND_OBLIGATION_TYPES.ORDER_CANCELLATION,
      }),
      'capture:razorpay:pay_ABC123:ORDER_CANCELLATION',
    );

    const summary = formatCustomerRefundSummary([
      {
        outstandingRefundAmount: 149900,
        currency: 'INR',
        status: REFUND_OBLIGATION_STATUSES.PENDING_INITIATION,
        providerPaymentId: 'pay_secret_ref',
        reconciliationReason: 'INTERNAL_ONLY',
      },
    ]);
    assert.equal(summary.applicable, true);
    assert.equal(summary.refundableAmount, 149900);
    assert.equal('providerPaymentId' in summary, false);
    assert.equal('reconciliationReason' in summary, false);
  });

  it('generates attempt-specific immutable private S3 invoice keys for INV-01 fencing', () => {
    const key1 = buildPrivateInvoiceKey({
      financialYear: '26-27',
      invoiceId: VALID_ID,
      workerLockId: 'lock-aaa',
    });
    const key2 = buildPrivateInvoiceKey({
      financialYear: '26-27',
      invoiceId: VALID_ID,
      workerLockId: 'lock-bbb',
    });
    assert.notEqual(key1, key2);
    assert.match(key1, /^private\/invoices\/26-27\/[a-f0-9]+-lock-aaa\.pdf$/);
  });

  it('formats notification responses without leaking internal eventKey or recipientId and validates list queries', () => {
    const formatted = formatNotificationResponse({
      _id: VALID_ID,
      type: 'ORDER_CANCELLED',
      title: 'Order cancelled',
      message: 'Your order was cancelled.',
      resourceType: 'ORDER',
      resourceId: VALID_ID_2,
      readAt: null,
      eventKey: 'order-cancelled:secret',
      recipientId: VALID_ID,
      createdAt: new Date('2026-12-23T00:00:00.000Z'),
    });
    assert.equal(formatted.isRead, false);
    assert.equal('eventKey' in formatted, false);
    assert.equal('recipientId' in formatted, false);

    assert.equal(
      listNotificationsQuerySchema.safeParse({
        params: {},
        body: {},
        query: { page: '1', limit: '20', readStatus: 'unread' },
      }).success,
      true,
    );
    assert.equal(
      listNotificationsQuerySchema.safeParse({
        params: {},
        body: {},
        query: { recipientId: VALID_ID },
      }).success,
      false,
    );
  });

  it('HTML-escapes untrusted reason notes and names in cancellation emails', async () => {
    const sent = [];
    const origCreateTransport = nodemailer.createTransport;
    nodemailer.createTransport = () => ({
      sendMail: async (payload) => {
        sent.push(payload);
        return { messageId: 'mock-id' };
      },
    });
    process.env.EMAIL_HOST = 'smtp.test.local';
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_USERNAME = 'user';
    process.env.EMAIL_PASSWORD = 'pass';
    process.env.EMAIL_FROM = 'no-reply@example.test';

    try {
      await sendOrderCancellationEmail({
        recipient: 'cust@example.test',
        name: '<script>alert(1)</script>',
        orderNumber: 'GV-20261223-000001',
        safeReason: 'Cancelled',
        reasonNote: '<img src=x onerror=alert(1)>',
        paymentMethod: 'online',
        refundableAmountPaise: 50000,
        refundStatus: 'PENDING_INITIATION',
      });
      await sendAdminOrderCancellationEmail({
        recipient: 'admin@example.test',
        orderNumber: 'GV-20261223-000001',
        previousStatus: 'CONFIRMED',
        actorType: 'customer',
        reasonCode: 'CHANGED_MIND',
        hasRefundObligation: true,
        hasPendingInventoryVerification: true,
      });
      await sendInventoryRestorationPendingEmail({
        recipient: 'admin@example.test',
        orderNumber: 'GV-20261223-000001',
        restorationId: VALID_ID,
        itemCount: 2,
      });
      await sendLatePaymentRefundPendingEmail({
        recipient: 'cust@example.test',
        name: 'Asha',
        orderNumber: 'GV-20261223-000001',
        capturedAmountPaise: 50000,
      });

      assert.equal(sent.length, 4);
      assert.equal(sent[0].html.includes('<script>'), false);
      assert.equal(sent[0].html.includes('&lt;script&gt;'), true);
      assert.equal(sent[0].html.includes('<img src=x'), false);
      assert.equal(sent[0].html.includes('&lt;img src=x'), true);
      assert.match(sent[0].html, /has not been initiated yet/i);
    } finally {
      nodemailer.createTransport = origCreateTransport;
    }
  });

  it('rejects unauthenticated requests to all new C4.12 cancellation, restoration, and notification routes', async () => {
    const endpoints = [
      ['get', `/api/v1/orders/${VALID_ID}/cancellation-eligibility`],
      ['post', `/api/v1/orders/${VALID_ID}/cancel`],
      ['get', `/api/v1/admin/orders/${VALID_ID}/cancellation`],
      ['post', `/api/v1/admin/orders/${VALID_ID}/cancel`],
      ['get', '/api/v1/admin/inventory-restorations'],
      ['get', `/api/v1/admin/inventory-restorations/${VALID_ID}`],
      ['post', `/api/v1/admin/inventory-restorations/${VALID_ID}/resolve`],
      ['get', '/api/v1/notifications'],
      ['get', '/api/v1/notifications/unread-count'],
      ['patch', `/api/v1/notifications/${VALID_ID}/read`],
      ['patch', '/api/v1/notifications/read-all'],
      ['get', '/api/v1/admin/notifications'],
      ['get', '/api/v1/admin/notifications/unread-count'],
      ['patch', `/api/v1/admin/notifications/${VALID_ID}/read`],
      ['patch', '/api/v1/admin/notifications/read-all'],
    ];

    for (const [method, url] of endpoints) {
      const res = await request(app)[method](url).send({});
      assert.equal(
        res.status,
        401,
        `Expected 401 for ${method.toUpperCase()} ${url}, got ${res.status}`,
      );
    }
  });
});
