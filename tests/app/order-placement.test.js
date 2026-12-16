import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import Counter from '../../src/models/counter-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import OrderIdempotency from '../../src/models/order-idempotency-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import Cart from '../../src/models/cart-model.js';
import { createAccessToken } from '../../src/utils/token.js';

const customerId = new mongoose.Types.ObjectId();
const addressId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();
const zoneId = new mongoose.Types.ObjectId();
const rateId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Order Customer',
  email: 'order.customer@example.com',
  phone: '9876543210',
  role: 'user',
  blocked: false,
  isDeleted: false,
  addresses: [
    {
      _id: addressId,
      fullName: 'Order Customer',
      phone: '9876543210',
      line1: '12 MG Road',
      line2: 'Near Temple',
      landmark: 'Clock Tower',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
      country: 'IN',
      type: 'home',
      isDefault: true,
    },
  ],
};

const originals = {
  startSession: mongoose.startSession,
  UserFindById: User.findById,
  UserFindOne: User.findOne,
  StoreSettingsFindOne: StoreSettings.findOne,
  CartFindOne: Cart.findOne,
  ProductFind: Product.find,
  ProductFindOneAndUpdate: Product.findOneAndUpdate,
  ShippingPincodeFindOne: ShippingPincode.findOne,
  ShippingZoneFindOne: ShippingZone.findOne,
  ShippingRateFind: ShippingRate.find,
  ShippingRateFindById: ShippingRate.findById,
  CouponFindOne: Coupon.findOne,
  OrderIdempotencyFindOne: OrderIdempotency.findOne,
  OrderIdempotencyCreate: OrderIdempotency.create,
  OrderFindById: Order.findById,
  OrderCreate: Order.create,
  CounterFindOneAndUpdate: Counter.findOneAndUpdate,
  InventoryReservationFindOne: InventoryReservation.findOne,
  InventoryReservationCreate: InventoryReservation.create,
  InventoryLogCreate: InventoryLog.create,
};

const restoreMocks = () => {
  mongoose.startSession = originals.startSession;
  User.findById = originals.UserFindById;
  User.findOne = originals.UserFindOne;
  StoreSettings.findOne = originals.StoreSettingsFindOne;
  Cart.findOne = originals.CartFindOne;
  Product.find = originals.ProductFind;
  Product.findOneAndUpdate = originals.ProductFindOneAndUpdate;
  ShippingPincode.findOne = originals.ShippingPincodeFindOne;
  ShippingZone.findOne = originals.ShippingZoneFindOne;
  ShippingRate.find = originals.ShippingRateFind;
  ShippingRate.findById = originals.ShippingRateFindById;
  Coupon.findOne = originals.CouponFindOne;
  OrderIdempotency.findOne = originals.OrderIdempotencyFindOne;
  OrderIdempotency.create = originals.OrderIdempotencyCreate;
  Order.findById = originals.OrderFindById;
  Order.create = originals.OrderCreate;
  Counter.findOneAndUpdate = originals.CounterFindOneAndUpdate;
  InventoryReservation.findOne = originals.InventoryReservationFindOne;
  InventoryReservation.create = originals.InventoryReservationCreate;
  InventoryLog.create = originals.InventoryLogCreate;
};

afterEach(restoreMocks);

const mockHappyCheckoutEnv = () => {
  mongoose.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  });

  User.findById = () => ({ select: async () => customerUser });
  User.findOne = (query) => {
    if (query && Object.prototype.hasOwnProperty.call(query, 'addresses._id')) {
      return { addresses: customerUser.addresses };
    }
    return {
      ...customerUser,
      lean: async () => customerUser,
    };
  };
  StoreSettings.findOne = () => ({
    lean: async () => ({
      ...structuredClone(DEFAULT_STORE_SETTINGS),
      singletonKey: 'default',
      order: {
        acceptOrders: true,
        minOrderAmount: 0,
        maxOrderAmount: null,
        allowCancellation: true,
      },
      shipping: {
        standardShippingCharge: 5000,
        freeShippingEnabled: false,
        freeShippingThreshold: null,
      },
      payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 3000 },
      tax: {
        legalBusinessName: 'Giri',
        gstRegistered: false,
        gstin: null,
        taxPricingMode: 'inclusive',
      },
      availability: { maintenanceMode: false, maintenanceMessage: null },
    }),
  });
  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        {
          _id: new mongoose.Types.ObjectId(),
          product: productId,
          variantSku: 'KURTA-M',
          quantity: 2,
        },
      ],
    }),
  });
  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: productId,
          category: new mongoose.Types.ObjectId(),
          title: 'Silk Kurta',
          slug: 'silk-kurta',
          isActive: true,
          isDeleted: false,
          basePrice: 120000,
          discountPrice: 100000,
          primaryImageKey: 'products/kurta-large.webp',
          variants: [
            {
              _id: variantId,
              sku: 'KURTA-M',
              color: 'Red',
              size: 'M',
              stock: 10,
              weightGrams: 300,
            },
          ],
        },
      ],
    }),
    lean: async () => [
      {
        _id: productId,
        category: new mongoose.Types.ObjectId(),
        title: 'Silk Kurta',
        slug: 'silk-kurta',
        isActive: true,
        isDeleted: false,
        basePrice: 120000,
        discountPrice: 100000,
        primaryImageKey: 'products/kurta-large.webp',
        variants: [
          { _id: variantId, sku: 'KURTA-M', color: 'Red', size: 'M', stock: 10, weightGrams: 300 },
        ],
      },
    ],
  });
  ShippingPincode.findOne = () => ({
    lean: async () => ({
      pincode: '221001',
      state: 'Uttar Pradesh',
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      shippingZone: zoneId,
    }),
  });
  ShippingZone.findOne = () => ({
    lean: async () => ({ _id: zoneId, code: 'UP', isActive: true, isDeleted: false }),
  });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: rateId,
          shippingZone: zoneId,
          name: 'Standard',
          code: 'STD',
          deliveryType: 'standard',
          calculationType: 'flat',
          baseCharge: 5000,
          freeShippingEligible: false,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
      ],
    }),
  });
  ShippingRate.findById = () => ({
    select: () => ({ lean: async () => ({ _id: rateId, shippingZone: zoneId }) }),
  });
};

test('POST /api/v1/orders requires auth, strict body, and valid Idempotency-Key', async () => {
  restoreMocks();
  mockHappyCheckoutEnv();

  const unauthRes = await request(app).post('/api/v1/orders').send({});
  assert.equal(unauthRes.status, 401);

  const token = createAccessToken(customerUser);
  const missingKeyRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${token}`)
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'online',
      checkoutFingerprint: 'a'.repeat(64),
    });
  assert.equal(missingKeyRes.status, 400);

  const extraFieldRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'idem-order-12345')
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'online',
      checkoutFingerprint: 'a'.repeat(64),
      grandTotal: 100,
    });
  assert.equal(extraFieldRes.status, 400);
});

test('POST /api/v1/orders creates PENDING_PAYMENT / PENDING_COD_CONFIRMATION orders and handles idempotency & conflicts', async () => {
  restoreMocks();
  mockHappyCheckoutEnv();
  const token = createAccessToken(customerUser);

  // Get real preview fingerprint first
  const previewRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', `Bearer ${token}`)
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'online',
    });
  assert.equal(previewRes.status, 200, JSON.stringify(previewRes.body));
  const fingerprint = previewRes.body.data.checkoutFingerprint;

  let persistedOrder = null;
  let persistedIdempotency = null;

  OrderIdempotency.findOne = () => ({
    lean: async () => persistedIdempotency,
  });
  InventoryReservation.findOne = () => ({ lean: async () => null });
  Product.findOneAndUpdate = () => ({
    _id: productId,
    variants: [{ _id: variantId, sku: 'KURTA-M', stock: 8 }],
  });
  InventoryLog.create = async () => ({});
  InventoryReservation.create = async (docs) => docs;
  Counter.findOneAndUpdate = () => ({ lean: async () => ({ seq: 1 }) });
  Order.create = async (docs) => {
    persistedOrder = { ...docs[0], orderNumber: docs[0].orderNumber };
    return [persistedOrder];
  };
  OrderIdempotency.create = async (docs) => {
    persistedIdempotency = docs[0];
    return docs;
  };
  Order.findById = () => ({ lean: async () => persistedOrder });

  // 1. Fresh online order -> 201 PENDING_PAYMENT
  const createRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'idem-order-10001')
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'online',
      checkoutFingerprint: fingerprint,
    });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.body.data.status, ORDER_STATUSES.PENDING_PAYMENT);
  assert.equal(createRes.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);
  assert.equal(createRes.body.data.pricing.grandTotal, 205000);
  assert.equal(createRes.body.data.paymentInitiated, false);

  // 2. Idempotent retry -> 200 same order
  const retryRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'idem-order-10001')
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'online',
      checkoutFingerprint: fingerprint,
    });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.body.data.orderNumber, createRes.body.data.orderNumber);

  // 3. Same key with different payload -> 409 ORDER_IDEMPOTENCY_CONFLICT
  const conflictRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'idem-order-10001')
    .send({
      addressId: addressId.toString(),
      shippingRateId: rateId.toString(),
      paymentMethod: 'cod',
      checkoutFingerprint: fingerprint,
    });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.code, 'ORDER_IDEMPOTENCY_CONFLICT');
});

test('expirePendingOrders coordinates Order, InventoryReservation, and CouponUsage expiry atomically', async () => {
  restoreMocks();
  const expOrderId = new mongoose.Types.ObjectId();
  const expCouponId = new mongoose.Types.ObjectId();

  mongoose.startSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  });

  Order.find = () => ({
    sort: () => ({
      limit: () => ({
        select: () => ({
          lean: async () => [{ _id: expOrderId }],
        }),
      }),
    }),
  });
  Order.findOne = () => ({
    select: () => ({
      lean: async () => ({ _id: expOrderId, status: ORDER_STATUSES.PENDING_PAYMENT }),
    }),
  });
  Order.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: expOrderId,
      status: ORDER_STATUSES.CANCELLED,
      couponSnapshot: { coupon: expCouponId },
    }),
  });
  InventoryReservation.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      order: expOrderId,
      status: 'EXPIRED',
      items: [{ product: productId, variantId, sku: 'KURTA-M', quantity: 2 }],
    }),
  });
  Product.findOneAndUpdate = () => ({
    _id: productId,
    variants: [{ _id: variantId, sku: 'KURTA-M', stock: 10 }],
  });
  InventoryLog.create = async () => ({});

  CouponUsage.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      coupon: expCouponId,
      user: customerId,
      order: expOrderId,
      status: 'EXPIRED',
    }),
  });
  Coupon.findOneAndUpdate = () => ({});
  CouponUserCounter.findOneAndUpdate = () => ({});

  const { expirePendingOrders } = await import('../../src/services/order-placement-service.js');
  const summary = await expirePendingOrders({ now: new Date() });
  assert.deepEqual(summary, { scanned: 1, expired: 1, skipped: 0, failed: 0 });
});
