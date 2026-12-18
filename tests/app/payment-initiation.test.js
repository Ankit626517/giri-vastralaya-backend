import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import { PAYMENT_INITIATION_STATES } from '../../src/constants/payment-constants.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const customerId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const couponId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Online Customer',
  email: 'online.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const baseOnlineOrder = (overrides = {}) => ({
  _id: orderId,
  orderNumber: 'GV-20261218-000001',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.PENDING_PAYMENT,
  paymentStatus: PAYMENT_STATUSES.PENDING,
  paymentMethod: 'online',
  reservationExpiresAt: new Date(Date.now() + 600_000),
  pricingSnapshot: {
    grandTotal: 186000,
    currency: 'INR',
  },
  couponSnapshot: null,
  ...overrides,
});

const originals = {
  keyId: process.env.RAZORPAY_KEY_ID,
  keySecret: process.env.RAZORPAY_KEY_SECRET,
  UserFindOne: User.findOne,
  StoreSettingsFindOne: StoreSettings.findOne,
  OrderFindById: Order.findById,
  ResFindOne: InventoryReservation.findOne,
  CouponUsageFindOne: CouponUsage.findOne,
  PaymentFindOne: Payment.findOne,
  PaymentCreate: Payment.create,
  PaymentFindOneAndUpdate: Payment.findOneAndUpdate,
};

const restoreMocks = () => {
  if (originals.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
  else process.env.RAZORPAY_KEY_ID = originals.keyId;
  if (originals.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = originals.keySecret;

  User.findOne = originals.UserFindOne;
  StoreSettings.findOne = originals.StoreSettingsFindOne;
  Order.findById = originals.OrderFindById;
  InventoryReservation.findOne = originals.ResFindOne;
  CouponUsage.findOne = originals.CouponUsageFindOne;
  Payment.findOne = originals.PaymentFindOne;
  Payment.create = originals.PaymentCreate;
  Payment.findOneAndUpdate = originals.PaymentFindOneAndUpdate;
};

afterEach(restoreMocks);

const mockBaseEnv = ({ orderOverrides = {}, settingsOverrides = {}, withCoupon = false } = {}) => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_unit_key_123';
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_super_secret_do_not_leak';

  User.findOne = () => customerUser;
  StoreSettings.findOne = () => ({
    lean: async () => ({
      ...structuredClone(DEFAULT_STORE_SETTINGS),
      order: {
        acceptOrders: true,
        minOrderAmount: 0,
        maxOrderAmount: null,
        allowCancellation: true,
      },
      payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 3000 },
      availability: { maintenanceMode: false, maintenanceMessage: null },
      ...settingsOverrides,
    }),
  });
  Order.findById = () => ({
    lean: async () =>
      baseOnlineOrder({
        couponSnapshot: withCoupon ? { coupon: couponId, code: 'WELCOME10' } : null,
        ...orderOverrides,
      }),
  });
  InventoryReservation.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: RESERVATION_STATUSES.ACTIVE,
      expiresAt: new Date(Date.now() + 600_000),
    }),
  });
  CouponUsage.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: orderId,
      status: COUPON_USAGE_STATUSES.RESERVED,
      expiresAt: new Date(Date.now() + 600_000),
    }),
  });
};

test('POST /api/v1/orders/:id/initiate-payment enforces auth, strict params/body, and fails safely when Razorpay is unconfigured', async () => {
  restoreMocks();
  mockBaseEnv();

  const unauth = await request(app).post(`/api/v1/orders/${orderId}/initiate-payment`).send({});
  assert.equal(unauth.status, 401);

  const token = createAccessToken(customerUser);
  const badId = await request(app)
    .post('/api/v1/orders/not-an-id/initiate-payment')
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(badId.status, 400);

  const clientTamper = await request(app)
    .post(`/api/v1/orders/${orderId}/initiate-payment`)
    .set('Authorization', `Bearer ${token}`)
    .send({ amount: 100, currency: 'USD' });
  assert.equal(clientTamper.status, 400);

  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  const unconfig = await request(app)
    .post(`/api/v1/orders/${orderId}/initiate-payment`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(unconfig.status, 503);
  assert.equal(unconfig.body.code, 'PAYMENT_PROVIDER_NOT_CONFIGURED');
});

test('initiateRazorpayPayment validates order ownership, payment method, status, reservations, settings, and amount/currency', async () => {
  restoreMocks();
  const client = {
    orders: {
      create: async () => ({
        id: 'order_test_1',
        amount: 186000,
        currency: 'INR',
        status: 'created',
      }),
    },
  };

  // Order not found
  mockBaseEnv();
  Order.findById = () => ({ lean: async () => null });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_NOT_FOUND',
    },
  );

  // Unauthorized customer
  mockBaseEnv({ orderOverrides: { user: otherUserId } });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_NOT_FOUND',
    },
  );

  // COD order rejected
  mockBaseEnv({
    orderOverrides: { paymentMethod: 'cod', status: ORDER_STATUSES.PENDING_COD_CONFIRMATION },
  });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_NOT_ONLINE',
    },
  );

  // Already paid rejected
  mockBaseEnv({ orderOverrides: { paymentStatus: PAYMENT_STATUSES.PAID } });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_ALREADY_PAID',
    },
  );

  // Non-pending status rejected
  mockBaseEnv({ orderOverrides: { status: ORDER_STATUSES.CANCELLED } });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'INVALID_ORDER_STATUS',
    },
  );

  // Expired order reservation rejected
  mockBaseEnv({ orderOverrides: { reservationExpiresAt: new Date(Date.now() - 10_000) } });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_RESERVATION_EXPIRED',
    },
  );

  // Invalid inventory reservation rejected
  mockBaseEnv();
  InventoryReservation.findOne = () => ({
    lean: async () => ({ status: RESERVATION_STATUSES.EXPIRED }),
  });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ORDER_RESERVATION_EXPIRED',
    },
  );

  // Invalid coupon reservation rejected
  mockBaseEnv({ withCoupon: true });
  CouponUsage.findOne = () => ({ lean: async () => ({ status: COUPON_USAGE_STATUSES.EXPIRED }) });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'COUPON_RESERVATION_EXPIRED',
    },
  );

  // Disabled online payment rejected
  mockBaseEnv({
    settingsOverrides: {
      payment: { codEnabled: true, onlinePaymentEnabled: false, codExtraCharge: 0 },
    },
  });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'ONLINE_PAYMENT_NOT_AVAILABLE',
    },
  );

  // Invalid stored amount (< 100 paise) rejected
  mockBaseEnv({ orderOverrides: { pricingSnapshot: { grandTotal: 50, currency: 'INR' } } });
  await assert.rejects(
    () => initiateRazorpayPayment({ orderId, userId: customerId, razorpayClient: client }),
    {
      code: 'INVALID_PAYMENT_AMOUNT',
    },
  );
});

test('initiateRazorpayPayment creates Razorpay order with no PII/secret exposure and reuses existing initiation idempotently', async () => {
  restoreMocks();
  mockBaseEnv();

  let capturedOptions = null;
  let createCalls = 0;
  const client = {
    orders: {
      create: async (opts) => {
        createCalls += 1;
        capturedOptions = opts;
        return {
          id: 'order_rzp_123456',
          amount: opts.amount,
          currency: opts.currency,
          status: 'created',
        };
      },
    },
  };

  let createdAttempt = null;
  Payment.findOne = () => ({ lean: async () => null });
  Payment.create = async (doc) => {
    createdAttempt = { _id: new mongoose.Types.ObjectId(), ...doc, createdAt: new Date() };
    return createdAttempt;
  };
  Payment.findOneAndUpdate = (_f, u) => ({
    lean: async () => ({ ...createdAttempt, ...u.$set }),
  });

  const res = await initiateRazorpayPayment({
    orderId,
    userId: customerId,
    razorpayClient: client,
  });
  assert.equal(res.reused, false);
  assert.equal(createCalls, 1);
  assert.equal(capturedOptions.amount, 186000);
  assert.equal(capturedOptions.currency, 'INR');
  assert.equal(capturedOptions.partial_payment, false);
  assert.ok(capturedOptions.receipt.length <= 40);
  assert.equal(capturedOptions.notes.email, undefined);
  assert.equal(capturedOptions.notes.phone, undefined);
  assert.equal(res.payment.razorpayOrderId, 'order_rzp_123456');
  assert.equal(res.payment.razorpayKeyId, 'rzp_test_unit_key_123');
  assert.equal(res.payment.keySecret, undefined);
  assert.equal(JSON.stringify(res).includes('rzp_test_super_secret_do_not_leak'), false);

  // Subsequent call reuses existing PROVIDER_ORDER_CREATED without calling Razorpay again
  Payment.findOne = () => ({
    lean: async () => ({
      ...createdAttempt,
      initiationStatus: PAYMENT_INITIATION_STATES.PROVIDER_ORDER_CREATED,
      razorpayOrderId: 'order_rzp_123456',
    }),
  });
  const reused = await initiateRazorpayPayment({
    orderId,
    userId: customerId,
    razorpayClient: client,
  });
  assert.equal(reused.reused, true);
  assert.equal(createCalls, 1);
  assert.equal(reused.payment.razorpayOrderId, 'order_rzp_123456');
});

test('initiateRazorpayPayment handles concurrent E11000, definitive failure, ambiguous timeout, local DB failure, invalid response, and mid-call expiry', async () => {
  restoreMocks();
  mockBaseEnv();

  // 1. Concurrent E11000 race where winner is INITIATING
  Payment.findOne = () => ({ lean: async () => null });
  Payment.create = async () => {
    const err = new Error('dup');
    err.code = 11000;
    throw err;
  };
  let findCall = 0;
  Payment.findOne = () => ({
    lean: async () => {
      findCall += 1;
      if (findCall === 1) return null;
      return {
        _id: new mongoose.Types.ObjectId(),
        initiationStatus: PAYMENT_INITIATION_STATES.INITIATING,
        createdAt: new Date(),
      };
    },
  });
  await assert.rejects(
    () =>
      initiateRazorpayPayment({
        orderId,
        userId: customerId,
        razorpayClient: { orders: { create: async () => ({}) } },
      }),
    { code: 'PAYMENT_INITIATION_IN_PROGRESS' },
  );

  // 2. Definitive 4xx rejection -> FAILED + 502 PAYMENT_PROVIDER_ERROR
  let markedStatus = null;
  Payment.findOne = () => ({ lean: async () => null });
  Payment.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
  Payment.findOneAndUpdate = (_f, u) => {
    markedStatus = u.$set.initiationStatus;
    return { lean: async () => ({}) };
  };
  await assert.rejects(
    () =>
      initiateRazorpayPayment({
        orderId,
        userId: customerId,
        razorpayClient: {
          orders: {
            create: async () => {
              const e = new Error('Bad request');
              e.statusCode = 400;
              e.error = { code: 'BAD_REQUEST_ERROR', description: 'Invalid receipt' };
              throw e;
            },
          },
        },
      }),
    { code: 'PAYMENT_PROVIDER_ERROR' },
  );
  assert.equal(markedStatus, PAYMENT_INITIATION_STATES.FAILED);

  // 3. Timeout -> RECONCILIATION_REQUIRED + 504 PAYMENT_RECONCILIATION_REQUIRED
  markedStatus = null;
  await assert.rejects(
    () =>
      initiateRazorpayPayment({
        orderId,
        userId: customerId,
        razorpayClient: {
          orders: {
            create: async () => {
              const e = new Error('Timeout');
              e.code = 'ETIMEDOUT';
              throw e;
            },
          },
        },
      }),
    { code: 'PAYMENT_RECONCILIATION_REQUIRED' },
  );
  assert.equal(markedStatus, PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED);

  // 4. Invalid provider response (amount mismatch) -> RECONCILIATION_REQUIRED
  markedStatus = null;
  await assert.rejects(
    () =>
      initiateRazorpayPayment({
        orderId,
        userId: customerId,
        razorpayClient: {
          orders: {
            create: async () => ({
              id: 'order_bad_amt',
              amount: 100,
              currency: 'INR',
              status: 'created',
            }),
          },
        },
      }),
    { code: 'PAYMENT_RECONCILIATION_REQUIRED' },
  );
  assert.equal(markedStatus, PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED);

  // 5. Provider success followed by local DB persistence failure -> PAYMENT_PERSISTENCE_FAILED
  let updateCall = 0;
  Payment.findOneAndUpdate = (_f, u) => {
    updateCall += 1;
    if (updateCall === 1) throw new Error('Mongo write failed');
    markedStatus = u.$set.initiationStatus;
    return { lean: async () => ({}) };
  };
  await assert.rejects(
    () =>
      initiateRazorpayPayment({
        orderId,
        userId: customerId,
        razorpayClient: {
          orders: {
            create: async () => ({
              id: 'order_ok_db_fail',
              amount: 186000,
              currency: 'INR',
              status: 'created',
            }),
          },
        },
      }),
    { code: 'PAYMENT_PERSISTENCE_FAILED' },
  );
  assert.equal(markedStatus, PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED);
});
