import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import Cart from '../../src/models/cart-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Order from '../../src/models/order-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { createAccessToken } from '../../src/utils/token.js';

const customerId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const unrelatedProductId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();
const couponId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'COD Customer',
  email: 'cod.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const baseOrder = () => ({
  _id: orderId,
  orderNumber: 'GV-20261216-000001',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.PENDING_COD_CONFIRMATION,
  paymentStatus: PAYMENT_STATUSES.PENDING,
  paymentMethod: 'cod',
  reservationExpiresAt: new Date(Date.now() + 600_000),
  customerSnapshot: {
    name: 'COD Customer',
    email: 'cod.customer@example.com',
    phone: '9876543210',
  },
  items: [
    {
      product: productId,
      variantId,
      sku: 'COD-SKU-1',
      quantity: 2,
    },
  ],
  pricingSnapshot: {
    merchandiseSubtotal: 200000,
    couponDiscount: 20000,
    discountedSubtotal: 180000,
    shippingCharge: 5000,
    codCharge: 3000,
    additionalTax: 0,
    grandTotal: 188000,
  },
  couponSnapshot: {
    coupon: couponId,
    code: 'WELCOME10',
  },
  statusHistory: [
    {
      previousStatus: null,
      newStatus: ORDER_STATUSES.PENDING_COD_CONFIRMATION,
      actorType: 'customer',
      actorId: customerId,
      reason: 'order_placed',
    },
  ],
});

const originals = {
  startSession: mongoose.startSession,
  UserFindOne: User.findOne,
  StoreSettingsFindOne: StoreSettings.findOne,
  OrderFindOne: Order.findOne,
  OrderFindById: Order.findById,
  OrderFindOneAndUpdate: Order.findOneAndUpdate,
  ResFindOneAndUpdate: InventoryReservation.findOneAndUpdate,
  ResFindOne: InventoryReservation.findOne,
  CouponUsageFindOneAndUpdate: CouponUsage.findOneAndUpdate,
  CouponUsageFindOne: CouponUsage.findOne,
  CouponFindOneAndUpdate: Coupon.findOneAndUpdate,
  CartFindOne: Cart.findOne,
  CartFindOneAndUpdate: Cart.findOneAndUpdate,
};

const restoreMocks = () => {
  mongoose.startSession = originals.startSession;
  User.findOne = originals.UserFindOne;
  StoreSettings.findOne = originals.StoreSettingsFindOne;
  Order.findOne = originals.OrderFindOne;
  Order.findById = originals.OrderFindById;
  Order.findOneAndUpdate = originals.OrderFindOneAndUpdate;
  InventoryReservation.findOneAndUpdate = originals.ResFindOneAndUpdate;
  InventoryReservation.findOne = originals.ResFindOne;
  CouponUsage.findOneAndUpdate = originals.CouponUsageFindOneAndUpdate;
  CouponUsage.findOne = originals.CouponUsageFindOne;
  Coupon.findOneAndUpdate = originals.CouponFindOneAndUpdate;
  Cart.findOne = originals.CartFindOne;
  Cart.findOneAndUpdate = originals.CartFindOneAndUpdate;
};

afterEach(restoreMocks);

const mockEnv = () => {
  mongoose.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  });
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
    }),
  });
};

test('POST /api/v1/orders/:id/confirm-cod requires auth and rejects unknown body fields', async () => {
  restoreMocks();
  mockEnv();

  const unauth = await request(app).post(`/api/v1/orders/${orderId}/confirm-cod`).send({});
  assert.equal(unauth.status, 401);

  const token = createAccessToken(customerUser);
  const badBody = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({ paymentStatus: 'PAID' });
  assert.equal(badBody.status, 400);
});

test('POST /api/v1/orders/:id/confirm-cod confirms COD order, commits reservations, cleans only purchased cart qty, and is idempotent', async () => {
  restoreMocks();
  mockEnv();
  const token = createAccessToken(customerUser);

  const orderState = baseOrder();
  let committedInventory = 0;
  let committedCoupon = 0;
  let updatedCartItems = null;

  Order.findOne = () => ({ lean: async () => orderState });
  Order.findOneAndUpdate = () => ({
    lean: async () => {
      orderState.status = ORDER_STATUSES.CONFIRMED;
      return orderState;
    },
  });
  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => {
      committedInventory += 1;
      return {
        _id: new mongoose.Types.ObjectId(),
        order: orderId,
        status: RESERVATION_STATUSES.COMMITTED,
      };
    },
  });
  CouponUsage.findOneAndUpdate = () => ({
    lean: async () => {
      committedCoupon += 1;
      return {
        _id: new mongoose.Types.ObjectId(),
        coupon: couponId,
        order: orderId,
        status: COUPON_USAGE_STATUSES.REDEEMED,
      };
    },
  });
  Coupon.findOneAndUpdate = () => ({});
  Cart.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      user: customerId,
      items: [
        { product: productId, variantSku: 'COD-SKU-1', quantity: 3 }, // 2 purchased + 1 added later
        { product: unrelatedProductId, variantSku: 'OTHER-1', quantity: 1 },
      ],
    }),
  });
  Cart.findOneAndUpdate = (_f, u) => {
    updatedCartItems = u.$set.items;
    return {};
  };

  const res = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});

  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, ORDER_STATUSES.CONFIRMED);
  assert.equal(res.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);
  assert.equal(committedInventory, 1);
  assert.equal(committedCoupon, 1);
  assert.equal(updatedCartItems.length, 2);
  assert.equal(updatedCartItems[0].quantity, 1);
  assert.equal(updatedCartItems[1].variantSku, 'OTHER-1');

  // Duplicate confirmation returns 200 without repeating side effects
  const retry = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(retry.status, 200);
  assert.equal(retry.body.data.status, ORDER_STATUSES.CONFIRMED);
  assert.equal(committedInventory, 1);
  assert.equal(committedCoupon, 1);
});

test('POST /api/v1/orders/:id/confirm-cod rejects unauthorized, online, cancelled, and expired orders', async () => {
  restoreMocks();
  mockEnv();
  const token = createAccessToken(customerUser);

  // Other user order -> 404
  Order.findOne = () => ({ lean: async () => ({ ...baseOrder(), user: otherUserId }) });
  const unauthOrder = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(unauthOrder.status, 404);

  // Online order -> 400 ORDER_NOT_COD
  Order.findOne = () => ({ lean: async () => ({ ...baseOrder(), paymentMethod: 'online' }) });
  const onlineRes = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(onlineRes.status, 400);
  assert.equal(onlineRes.body.code, 'ORDER_NOT_COD');

  // Expired reservation deadline -> 409 ORDER_RESERVATION_EXPIRED
  Order.findOne = () => ({
    lean: async () => ({ ...baseOrder(), reservationExpiresAt: new Date(Date.now() - 10_000) }),
  });
  const expiredRes = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(expiredRes.status, 409);
  assert.equal(expiredRes.body.code, 'ORDER_RESERVATION_EXPIRED');

  // Cancelled order -> 409 ORDER_ALREADY_CANCELLED
  Order.findOne = () => ({
    lean: async () => ({ ...baseOrder(), status: ORDER_STATUSES.CANCELLED }),
  });
  const cancelledRes = await request(app)
    .post(`/api/v1/orders/${orderId}/confirm-cod`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(cancelledRes.status, 409);
  assert.equal(cancelledRes.body.code, 'ORDER_ALREADY_CANCELLED');
});
