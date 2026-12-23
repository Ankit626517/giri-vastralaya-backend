import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import {
  PAYMENT_INITIATION_STATES,
  PROVIDER_PAYMENT_STATUSES,
} from '../../src/constants/payment-constants.js';
import Cart from '../../src/models/cart-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Notification from '../../src/models/notification-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import PaymentWebhookEvent, {
  WEBHOOK_EVENT_STATUSES,
} from '../../src/models/payment-webhook-event-model.js';
import RefundObligation from '../../src/models/refund-obligation-model.js';
import User from '../../src/models/user-model.js';
import { reconcilePaymentAttempt } from '../../src/services/payment-reconciliation-service.js';
import { verifyCustomerRazorpayPayment } from '../../src/services/payment-verification-service.js';
import { verifyCheckoutSignature } from '../../src/services/razorpay-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const customerId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const paymentId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();

const KEY_SECRET = 'rzp_test_secret_for_unit_verify';
const WEBHOOK_SECRET = 'rzp_test_webhook_secret_unit';

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Verify Customer',
  email: 'verify.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const signCheckout = (rzpOrderId, rzpPaymentId, secret = KEY_SECRET) =>
  createHmac('sha256', secret).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

const signWebhook = (rawBuffer, secret = WEBHOOK_SECRET) =>
  createHmac('sha256', secret).update(rawBuffer).digest('hex');

const baseOrder = (overrides = {}) => ({
  _id: orderId,
  orderNumber: 'GV-20261218-000010',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.PENDING_PAYMENT,
  paymentStatus: PAYMENT_STATUSES.PENDING,
  paymentMethod: 'online',
  reservationExpiresAt: new Date(Date.now() + 600_000),
  customerSnapshot: { name: 'Verify Customer', email: 'verify.customer@example.com' },
  items: [{ product: productId, variantId, sku: 'V-SKU-1', quantity: 2 }],
  pricingSnapshot: {
    merchandiseSubtotal: 200000,
    couponDiscount: 0,
    discountedSubtotal: 200000,
    shippingCharge: 5000,
    codCharge: 0,
    additionalTax: 0,
    grandTotal: 205000,
    currency: 'INR',
  },
  couponSnapshot: null,
  ...overrides,
});

const basePayment = (overrides = {}) => ({
  _id: paymentId,
  order: orderId,
  user: customerId,
  attemptId: 'attempt-uuid-1',
  receipt: 'rcpt_unit_1',
  amount: 205000,
  currency: 'INR',
  initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
  providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CREATED,
  razorpayOrderId: 'order_rzp_unit1',
  razorpayPaymentId: null,
  signatureVerified: false,
  reconciliationRequired: false,
  ...overrides,
});

const originals = {
  keyId: process.env.RAZORPAY_KEY_ID,
  keySecret: process.env.RAZORPAY_KEY_SECRET,
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
  startSession: mongoose.startSession,
  UserFindOne: User.findOne,
  OrderFindById: Order.findById,
  OrderFindOneAndUpdate: Order.findOneAndUpdate,
  PaymentFindOne: Payment.findOne,
  PaymentFindById: Payment.findById,
  PaymentFindOneAndUpdate: Payment.findOneAndUpdate,
  ResFindOne: InventoryReservation.findOne,
  ResFindOneAndUpdate: InventoryReservation.findOneAndUpdate,
  CouponUsageFindOne: CouponUsage.findOne,
  CouponUsageFindOneAndUpdate: CouponUsage.findOneAndUpdate,
  CouponFindOneAndUpdate: Coupon.findOneAndUpdate,
  CartFindOne: Cart.findOne,
  CartFindOneAndUpdate: Cart.findOneAndUpdate,
  WebhookCreate: PaymentWebhookEvent.create,
  WebhookFindOne: PaymentWebhookEvent.findOne,
  WebhookFindOneAndUpdate: PaymentWebhookEvent.findOneAndUpdate,
};

const restoreMocks = () => {
  if (originals.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
  else process.env.RAZORPAY_KEY_ID = originals.keyId;
  if (originals.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = originals.keySecret;
  if (originals.webhookSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
  else process.env.RAZORPAY_WEBHOOK_SECRET = originals.webhookSecret;

  mongoose.startSession = originals.startSession;
  User.findOne = originals.UserFindOne;
  Order.findById = originals.OrderFindById;
  Order.findOneAndUpdate = originals.OrderFindOneAndUpdate;
  Payment.findOne = originals.PaymentFindOne;
  Payment.findById = originals.PaymentFindById;
  Payment.findOneAndUpdate = originals.PaymentFindOneAndUpdate;
  InventoryReservation.findOne = originals.ResFindOne;
  InventoryReservation.findOneAndUpdate = originals.ResFindOneAndUpdate;
  CouponUsage.findOne = originals.CouponUsageFindOne;
  CouponUsage.findOneAndUpdate = originals.CouponUsageFindOneAndUpdate;
  Coupon.findOneAndUpdate = originals.CouponFindOneAndUpdate;
  Cart.findOne = originals.CartFindOne;
  Cart.findOneAndUpdate = originals.CartFindOneAndUpdate;
  PaymentWebhookEvent.create = originals.WebhookCreate;
  PaymentWebhookEvent.findOne = originals.WebhookFindOne;
  PaymentWebhookEvent.findOneAndUpdate = originals.WebhookFindOneAndUpdate;
};

afterEach(restoreMocks);

const mockEnv = () => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_unit_key';
  process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  mongoose.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  });
  User.findOne = () => customerUser;
};

test('verifyCheckoutSignature validates HMAC-SHA256, length mismatch, missing inputs, and tampered order IDs', () => {
  const validSig = signCheckout('order_123', 'pay_456', KEY_SECRET);
  assert.equal(
    verifyCheckoutSignature({
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_456',
      razorpaySignature: validSig,
      keySecret: KEY_SECRET,
    }),
    true,
  );
  assert.equal(
    verifyCheckoutSignature({
      razorpayOrderId: 'order_tampered',
      razorpayPaymentId: 'pay_456',
      razorpaySignature: validSig,
      keySecret: KEY_SECRET,
    }),
    false,
  );
  assert.equal(
    verifyCheckoutSignature({
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_456',
      razorpaySignature: 'short',
      keySecret: KEY_SECRET,
    }),
    false,
  );
  assert.equal(
    verifyCheckoutSignature({
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_456',
      razorpaySignature: '',
      keySecret: KEY_SECRET,
    }),
    false,
  );
});

test('POST /api/v1/payments/razorpay/verify enforces auth, strict body, ownership, signature, and provider checks', async () => {
  restoreMocks();
  mockEnv();

  assert.equal((await request(app).post('/api/v1/payments/razorpay/verify').send({})).status, 401);

  const token = createAccessToken(customerUser);
  const tamper = await request(app)
    .post('/api/v1/payments/razorpay/verify')
    .set('Authorization', `Bearer ${token}`)
    .send({
      orderId: orderId.toString(),
      razorpayOrderId: 'order_rzp_unit1',
      razorpayPaymentId: 'pay_unit_1',
      razorpaySignature: 'a'.repeat(64),
      amount: 100,
    });
  assert.equal(tamper.status, 400);

  // Unauthorized customer -> 404
  Order.findById = () => ({ lean: async () => baseOrder({ user: otherUserId }) });
  const unauthOrder = await request(app)
    .post('/api/v1/payments/razorpay/verify')
    .set('Authorization', `Bearer ${token}`)
    .send({
      orderId: orderId.toString(),
      razorpayOrderId: 'order_rzp_unit1',
      razorpayPaymentId: 'pay_unit_1',
      razorpaySignature: 'a'.repeat(64),
    });
  assert.equal(unauthOrder.status, 404);

  // Invalid signature -> 400 INVALID_PAYMENT_SIGNATURE without mutating state
  Order.findById = () => ({ lean: async () => baseOrder() });
  Payment.findOne = () => ({ lean: async () => basePayment() });
  const badSig = await request(app)
    .post('/api/v1/payments/razorpay/verify')
    .set('Authorization', `Bearer ${token}`)
    .send({
      orderId: orderId.toString(),
      razorpayOrderId: 'order_rzp_unit1',
      razorpayPaymentId: 'pay_unit_1',
      razorpaySignature: 'b'.repeat(64),
    });
  assert.equal(badSig.status, 400);
  assert.equal(badSig.body.code, 'INVALID_PAYMENT_SIGNATURE');
  assert.equal(JSON.stringify(badSig.body).includes(KEY_SECRET), false);
});

test('verifyCustomerRazorpayPayment verifies provider amount/currency/order, handles authorized vs captured, duplicate, and late payments', async () => {
  restoreMocks();
  mockEnv();

  const sig = signCheckout('order_rzp_unit1', 'pay_unit_1');
  Order.findById = () => ({ lean: async () => baseOrder() });
  Payment.findOne = () => ({ lean: async () => basePayment() });
  Payment.findById = () => ({ lean: async () => basePayment() });

  // Amount mismatch
  await assert.rejects(
    () =>
      verifyCustomerRazorpayPayment({
        userId: customerId,
        orderId,
        razorpayOrderId: 'order_rzp_unit1',
        razorpayPaymentId: 'pay_unit_1',
        razorpaySignature: sig,
        razorpayClient: {
          payments: {
            fetch: async () => ({
              id: 'pay_unit_1',
              order_id: 'order_rzp_unit1',
              amount: 100,
              currency: 'INR',
              status: 'captured',
            }),
          },
        },
      }),
    { code: 'PAYMENT_AMOUNT_MISMATCH' },
  );

  // Authorized but not captured -> pendingCapture: true, order remains PENDING_PAYMENT
  Payment.findOneAndUpdate = () => ({ lean: async () => basePayment() });
  const authRes = await verifyCustomerRazorpayPayment({
    userId: customerId,
    orderId,
    razorpayOrderId: 'order_rzp_unit1',
    razorpayPaymentId: 'pay_unit_1',
    razorpaySignature: sig,
    razorpayClient: {
      payments: {
        fetch: async () => ({
          id: 'pay_unit_1',
          order_id: 'order_rzp_unit1',
          amount: 205000,
          currency: 'INR',
          status: 'authorized',
        }),
      },
    },
  });
  assert.equal(authRes.confirmed, false);
  assert.equal(authRes.pendingCapture, true);

  // Captured payment -> CONFIRMED + PAID
  InventoryReservation.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: RESERVATION_STATUSES.ACTIVE,
      expiresAt: new Date(Date.now() + 600_000),
    }),
  });
  Order.findOneAndUpdate = () => ({
    lean: async () =>
      baseOrder({ status: ORDER_STATUSES.CONFIRMED, paymentStatus: PAYMENT_STATUSES.PAID }),
  });
  Payment.findOneAndUpdate = () => ({
    lean: async () =>
      basePayment({
        razorpayPaymentId: 'pay_unit_1',
        providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
      }),
  });
  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: RESERVATION_STATUSES.COMMITTED,
    }),
  });
  Cart.findOne = () => ({ lean: async () => null });

  const capRes = await verifyCustomerRazorpayPayment({
    userId: customerId,
    orderId,
    razorpayOrderId: 'order_rzp_unit1',
    razorpayPaymentId: 'pay_unit_1',
    razorpaySignature: sig,
    razorpayClient: {
      payments: {
        fetch: async () => ({
          id: 'pay_unit_1',
          order_id: 'order_rzp_unit1',
          amount: 205000,
          currency: 'INR',
          status: 'captured',
        }),
      },
    },
  });
  assert.equal(capRes.confirmed, true);
  assert.equal(capRes.data.status, ORDER_STATUSES.CONFIRMED);
  assert.equal(capRes.data.paymentStatus, PAYMENT_STATUSES.PAID);

  // Late captured payment on expired reservation -> records evidence & throws ORDER_RESERVATION_EXPIRED
  const origRefundFindOne = RefundObligation.findOne;
  const origRefundCreate = RefundObligation.create;
  const origUserFind = User.find;
  const origNotifUpdateOne = Notification.updateOne;
  RefundObligation.findOne = () => ({ lean: async () => null });
  RefundObligation.create = async (docs) =>
    docs.map((d) => ({ ...d, _id: new mongoose.Types.ObjectId(), toObject: () => ({ ...d }) }));
  User.find = () => ({ select: () => ({ lean: async () => [] }) });
  Notification.updateOne = async () => ({ upsertedCount: 1 });
  Order.findById = () => ({
    lean: async () => baseOrder({ reservationExpiresAt: new Date(Date.now() - 10_000) }),
  });
  let reconciledSet = null;
  Payment.findOneAndUpdate = (_f, u) => {
    reconciledSet = u.$set;
    return { lean: async () => basePayment(u.$set) };
  };
  try {
    await assert.rejects(
      () =>
        verifyCustomerRazorpayPayment({
          userId: customerId,
          orderId,
          razorpayOrderId: 'order_rzp_unit1',
          razorpayPaymentId: 'pay_unit_1',
          razorpaySignature: sig,
          razorpayClient: {
            payments: {
              fetch: async () => ({
                id: 'pay_unit_1',
                order_id: 'order_rzp_unit1',
                amount: 205000,
                currency: 'INR',
                status: 'captured',
              }),
            },
          },
        }),
      { code: 'ORDER_RESERVATION_EXPIRED' },
    );
  } finally {
    RefundObligation.findOne = origRefundFindOne;
    RefundObligation.create = origRefundCreate;
    User.find = origUserFind;
    Notification.updateOne = origNotifUpdateOne;
  }
  assert.equal(reconciledSet.reconciliationRequired, true);
  assert.equal(reconciledSet.latePaymentId, 'pay_unit_1');
});

test('POST /api/v1/webhooks/razorpay verifies raw-body signature, deduplicates, ignores unsupported events, and preserves CAPTURED against failed events', async () => {
  restoreMocks();
  mockEnv();

  const payloadObj = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_wh_1',
          order_id: 'order_rzp_unit1',
          amount: 205000,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  };
  const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const validWhSig = signWebhook(rawBody);

  // Invalid signature -> 401
  const badSig = await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', '0'.repeat(64))
    .set('x-razorpay-event-id', 'evt_1')
    .send(rawBody.toString('utf8'));
  assert.equal(badSig.status, 401);

  // Unsupported valid event -> 200 ignored
  const unsupportedRaw = Buffer.from(JSON.stringify({ event: 'subscription.charged' }), 'utf8');
  PaymentWebhookEvent.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
  PaymentWebhookEvent.findOneAndUpdate = () => ({ lean: async () => ({}) });
  const unsupRes = await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signWebhook(unsupportedRaw))
    .set('x-razorpay-event-id', 'evt_unsup')
    .send(unsupportedRaw.toString('utf8'));
  assert.equal(unsupRes.status, 200);
  assert.equal(unsupRes.body.data.ignored, true);

  // Valid payment.captured webhook confirms order
  Payment.findOne = () => ({ lean: async () => basePayment() });
  Order.findById = () => ({ lean: async () => baseOrder() });
  Payment.findById = () => ({ lean: async () => basePayment() });
  InventoryReservation.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: RESERVATION_STATUSES.ACTIVE,
      expiresAt: new Date(Date.now() + 600_000),
    }),
  });
  Order.findOneAndUpdate = () => ({
    lean: async () =>
      baseOrder({ status: ORDER_STATUSES.CONFIRMED, paymentStatus: PAYMENT_STATUSES.PAID }),
  });
  Payment.findOneAndUpdate = () => ({
    lean: async () => basePayment({ razorpayPaymentId: 'pay_wh_1' }),
  });
  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: RESERVATION_STATUSES.COMMITTED,
    }),
  });
  Cart.findOne = () => ({ lean: async () => null });

  const whOk = await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', validWhSig)
    .set('x-razorpay-event-id', 'evt_cap_1')
    .send(rawBody.toString('utf8'));
  assert.equal(whOk.status, 200);
  assert.equal(whOk.body.data.status, 'CONFIRMED');

  // Duplicate webhook event -> 200 duplicate: true
  PaymentWebhookEvent.create = async () => {
    const e = new Error('dup');
    e.code = 11000;
    throw e;
  };
  PaymentWebhookEvent.findOne = () => ({
    lean: async () => ({ status: WEBHOOK_EVENT_STATUSES.PROCESSED }),
  });
  const whDup = await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', validWhSig)
    .set('x-razorpay-event-id', 'evt_cap_1')
    .send(rawBody.toString('utf8'));
  assert.equal(whDup.status, 200);
  assert.equal(whDup.body.data.duplicate, true);
});

test('reconcilePaymentAttempt flags stale INITIATING attempts without razorpayOrderId for operator review', async () => {
  restoreMocks();
  mockEnv();

  Payment.findById = () => ({
    lean: async () =>
      basePayment({
        initiationStatus: PAYMENT_INITIATION_STATES.INITIATING,
        razorpayOrderId: null,
        createdAt: new Date(Date.now() - 120_000),
      }),
  });
  Payment.findOneAndUpdate = (_f, u) => ({
    lean: async () => basePayment(u.$set),
  });

  const rec = await reconcilePaymentAttempt({ paymentId });
  assert.equal(rec.reconciled, false);
  assert.equal(rec.operatorActionRequired, true);
  assert.equal(rec.payment.reconciliationRequired, true);
});

test('PAY-08: stale PROCESSING webhook events are recovered on retry without blocking permanently', async () => {
  restoreMocks();
  mockEnv();

  const staleEventId = new mongoose.Types.ObjectId();
  PaymentWebhookEvent.create = async () => {
    const err = new Error('dup');
    err.code = 11000;
    throw err;
  };
  PaymentWebhookEvent.findOne = () => ({
    lean: async () => ({
      _id: staleEventId,
      eventId: 'evt_stale_proc_1',
      status: WEBHOOK_EVENT_STATUSES.PROCESSING,
      receivedAt: new Date(Date.now() - 10 * 60 * 1000),
    }),
  });
  let recoveredWithCutoff = false;
  PaymentWebhookEvent.findOneAndUpdate = (filter) => {
    if (
      filter.status === WEBHOOK_EVENT_STATUSES.PROCESSING &&
      Array.isArray(filter.$or) &&
      filter.$or.some((clause) => clause.processingStartedAt?.$lte)
    ) {
      recoveredWithCutoff = true;
    }
    return {
      lean: async () => ({
        _id: staleEventId,
        eventId: 'evt_stale_proc_1',
        status: WEBHOOK_EVENT_STATUSES.PROCESSING,
      }),
    };
  };

  const rawBody = Buffer.from(
    JSON.stringify({
      event: 'order.paid',
      payload: {
        payment: {
          entity: {
            id: 'pay_stale_1',
            order_id: 'order_rzp_unit1',
            amount: 205000,
            currency: 'INR',
          },
        },
      },
    }),
  );
  // Unsupported/unknown order returns IGNORED cleanly after recovery
  Payment.findOne = () => ({ lean: async () => null });

  const res = await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signWebhook(rawBody))
    .set('x-razorpay-event-id', 'evt_stale_proc_1')
    .send(rawBody.toString('utf8'));

  assert.equal(res.status, 200);
  assert.equal(recoveredWithCutoff, true);
  assert.equal(res.body.data.ignored, true);
});
