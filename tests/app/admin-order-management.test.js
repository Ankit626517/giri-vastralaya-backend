import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import { PROVIDER_PAYMENT_STATUSES } from '../../src/constants/payment-constants.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import InventoryRestoration from '../../src/models/inventory-restoration-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import RefundObligation from '../../src/models/refund-obligation-model.js';
import User from '../../src/models/user-model.js';
import { updateAdminOrderStatus } from '../../src/services/admin-order-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Order Admin',
  email: 'admin.orders@example.com',
  role: 'admin',
  blocked: false,
  isDeleted: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Normal Customer',
  email: 'customer.orders@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const makeOrderDoc = (overrides = {}) => ({
  _id: orderId,
  __v: 1,
  orderNumber: 'GV-20261218-000201',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.CONFIRMED,
  paymentStatus: PAYMENT_STATUSES.PAID,
  paymentMethod: PAYMENT_METHODS.ONLINE,
  createdAt: new Date('2026-12-18T10:00:00.000Z'),
  updatedAt: new Date('2026-12-18T10:05:00.000Z'),
  reservationExpiresAt: null,
  customerSnapshot: {
    name: 'Asha Devi',
    email: 'asha@example.com',
    phone: '9876543210',
  },
  shippingAddressSnapshot: {
    name: 'Asha Devi',
    phone: '9876543210',
    alternatePhone: null,
    line1: '10 Dashashwamedh Road',
    line2: null,
    landmark: 'Near Ghat',
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221001',
    countryCode: 'IN',
    type: 'home',
  },
  items: [
    {
      _id: new mongoose.Types.ObjectId(),
      product: productId,
      variantId,
      title: 'Katan Silk Saree',
      slug: 'katan-silk-saree',
      sku: 'KSS-GLD-01',
      variantAttributes: { color: 'Gold', size: 'FREE', colorHex: '#D4AF37' },
      imageKey: 'products/prod-img-1-thumb.webp',
      quantity: 1,
      unitMrp: 300000,
      unitSalePrice: 250000,
      lineMrpTotal: 300000,
      lineMerchandiseSubtotal: 250000,
      productDiscount: 50000,
      allocatedCouponDiscount: 0,
      taxAmount: 0,
      gstPercent: 5,
      hsnCode: '5007',
      finalLineAmount: 250000,
    },
  ],
  pricingSnapshot: {
    mrpTotal: 300000,
    productDiscount: 50000,
    merchandiseSubtotal: 250000,
    couponDiscount: 0,
    discountedSubtotal: 250000,
    baseShippingCharge: 0,
    shippingDiscount: 0,
    shippingCharge: 0,
    codCharge: 0,
    additionalTax: 0,
    grandTotal: 250000,
    totalSavings: 50000,
    currency: 'INR',
    taxMode: 'inclusive',
  },
  couponSnapshot: null,
  shippingSnapshot: {
    shippingRate: new mongoose.Types.ObjectId(),
    shippingZone: new mongoose.Types.ObjectId(),
    zoneCode: 'UP_ZONE',
    rateCode: 'STD_UP',
    deliveryMethodName: 'Standard Delivery',
    deliveryType: 'standard',
    shippingCharge: 0,
    minDeliveryDays: 3,
    maxDeliveryDays: 5,
    freeShippingApplied: true,
  },
  policySnapshot: {
    allowCancellation: true,
    returnEnabled: true,
    returnWindowDays: 7,
    exchangeEnabled: true,
    exchangeWindowDays: 7,
    taxPricingMode: 'inclusive',
  },
  statusHistory: [
    {
      _id: new mongoose.Types.ObjectId(),
      previousStatus: null,
      newStatus: ORDER_STATUSES.PENDING_PAYMENT,
      actorType: 'customer',
      actorId: customerId,
      reason: 'order_placed_pending_payment',
      timestamp: new Date('2026-12-18T10:00:00.000Z'),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      previousStatus: ORDER_STATUSES.PENDING_PAYMENT,
      newStatus: ORDER_STATUSES.CONFIRMED,
      actorType: 'webhook',
      actorId: null,
      reason: 'online_payment_captured',
      timestamp: new Date('2026-12-18T10:02:00.000Z'),
    },
  ],
  ...overrides,
});

const originals = {
  userFindOne: User.findOne,
  orderFind: Order.find,
  orderCountDocuments: Order.countDocuments,
  orderAggregate: Order.aggregate,
  orderFindById: Order.findById,
  orderFindOneAndUpdate: Order.findOneAndUpdate,
  orderUpdateOne: Order.updateOne,
  paymentFindOne: Payment.findOne,
  reservationFindOne: InventoryReservation.findOne,
  restorationCountDocuments: InventoryRestoration.countDocuments,
  refundCountDocuments: RefundObligation.countDocuments,
};

afterEach(() => {
  User.findOne = originals.userFindOne;
  Order.find = originals.orderFind;
  Order.countDocuments = originals.orderCountDocuments;
  Order.aggregate = originals.orderAggregate;
  Order.findById = originals.orderFindById;
  Order.findOneAndUpdate = originals.orderFindOneAndUpdate;
  Order.updateOne = originals.orderUpdateOne;
  InventoryRestoration.countDocuments = originals.restorationCountDocuments;
  RefundObligation.countDocuments = originals.refundCountDocuments;
  Payment.findOne = originals.paymentFindOne;
  InventoryReservation.findOne = originals.reservationFindOne;
});

const mockAuthUser = (user = adminUser) => {
  User.findOne = async () => user;
};

const mockOrderFindChain = (docs) => {
  const captured = {};
  Order.find = (filter) => {
    captured.filter = filter;
    return {
      select: (proj) => {
        captured.select = proj;
        return {
          sort: (s) => {
            captured.sort = s;
            return {
              skip: (sk) => {
                captured.skip = sk;
                return {
                  limit: (lim) => {
                    captured.limit = lim;
                    return { lean: async () => docs };
                  },
                };
              },
            };
          },
        };
      },
    };
  };
  Order.countDocuments = async () => docs.length;
  return captured;
};

test('Admin order endpoints enforce authentication and admin role (rejecting unauthenticated and customer tokens)', async () => {
  const unauthRes = await request(app).get('/api/v1/admin/orders');
  assert.equal(unauthRes.status, 401);

  mockAuthUser(customerUser);
  const custToken = createAccessToken(customerUser);
  const custListRes = await request(app)
    .get('/api/v1/admin/orders')
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custListRes.status, 403);

  const custStatsRes = await request(app)
    .get('/api/v1/admin/orders/stats')
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custStatsRes.status, 403);

  const custPatchRes = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${custToken}`)
    .send({ status: 'PROCESSING' });
  assert.equal(custPatchRes.status, 403);
});

test('GET /api/v1/admin/orders supports empty/populated listing, pagination, filters, search escaping, IST dates, and rejects injection', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  mockOrderFindChain([]);
  const emptyRes = await request(app)
    .get('/api/v1/admin/orders')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.body.data.orders, []);
  assert.equal(emptyRes.body.data.pagination.limit, 20);

  const doc = makeOrderDoc();
  const captured = mockOrderFindChain([doc]);
  const res = await request(app)
    .get(
      `/api/v1/admin/orders?page=2&limit=100&status=CONFIRMED&paymentStatus=PAID&paymentMethod=online&customerId=${customerId.toString()}&search=asha.devi%2B1&startDate=2026-12-01&endDate=2026-12-18&sort=oldest`,
    )
    .set('Authorization', `Bearer ${adminToken}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.data.orders.length, 1);
  assert.equal(res.body.data.orders[0].customer.email, 'asha@example.com');
  assert.equal(captured.skip, 100);
  assert.equal(captured.limit, 100);
  assert.deepEqual(captured.sort, { createdAt: 1, _id: 1 });
  assert.equal(captured.filter.user, customerId.toString());
  assert.equal(captured.filter.$or.length, 4);
  assert.equal(captured.filter.$or[0].orderNumber.$regex, 'asha\\.devi\\+1');
  assert.equal(
    captured.filter.createdAt.$gte.toISOString(),
    new Date('2026-12-01T00:00:00.000+05:30').toISOString(),
  );
  assert.equal(
    captured.filter.createdAt.$lt.toISOString(),
    new Date('2026-12-19T00:00:00.000+05:30').toISOString(),
  );

  // Invalid pagination, invalid date range, unknown param, operator injection
  assert.equal(
    (
      await request(app)
        .get('/api/v1/admin/orders?limit=101')
        .set('Authorization', `Bearer ${adminToken}`)
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .get('/api/v1/admin/orders?startDate=2026-12-20&endDate=2026-12-10')
        .set('Authorization', `Bearer ${adminToken}`)
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .get('/api/v1/admin/orders?unknownField=1')
        .set('Authorization', `Bearer ${adminToken}`)
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .get('/api/v1/admin/orders?status[$ne]=CANCELLED')
        .set('Authorization', `Bearer ${adminToken}`)
    ).status,
    400,
  );
});

test('GET /api/v1/admin/orders/stats routes cleanly before /:id, computes counts, and remains read-only', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  let capturedPipeline = null;
  InventoryRestoration.countDocuments = async () => 2;
  RefundObligation.countDocuments = async () => 1;
  Order.aggregate = async (pipeline) => {
    capturedPipeline = pipeline;
    return [
      {
        totals: [{ count: 5 }],
        byStatus: [
          { _id: ORDER_STATUSES.CONFIRMED, count: 2 },
          { _id: ORDER_STATUSES.CANCELLED, count: 1 },
        ],
        byPaymentStatus: [{ _id: PAYMENT_STATUSES.PAID, count: 3 }],
        byPaymentMethod: [
          { _id: PAYMENT_METHODS.ONLINE, count: 3 },
          { _id: PAYMENT_METHODS.COD, count: 2 },
        ],
        expiredOrders: [{ count: 1 }],
      },
    ];
  };

  const res = await request(app)
    .get('/api/v1/admin/orders/stats?startDate=2026-12-01&endDate=2026-12-18')
    .set('Authorization', `Bearer ${adminToken}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.data.totalOrders, 5);
  assert.equal(res.body.data.byStatus.CONFIRMED, 2);
  assert.equal(res.body.data.expiredOrders, 1);
  assert.equal(res.body.data.byPaymentStatus.PAID, 3);
  assert.equal(res.body.data.byPaymentMethod.online, 3);
  assert.ok(capturedPipeline[0].$match.createdAt);
});

test('GET /api/v1/admin/orders/:id and /timeline return operational details, redact secrets/signatures, and are read-only', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  let writeCalled = false;
  Order.findOneAndUpdate = () => {
    writeCalled = true;
    throw new Error('Unexpected write');
  };
  Order.updateOne = () => {
    writeCalled = true;
    throw new Error('Unexpected write');
  };

  assert.equal(
    (
      await request(app)
        .get('/api/v1/admin/orders/invalid-id')
        .set('Authorization', `Bearer ${adminToken}`)
    ).status,
    400,
  );

  Order.findById = () => ({
    select: () => ({ lean: async () => null }),
    lean: async () => null,
  });
  const missingRes = await request(app)
    .get(`/api/v1/admin/orders/${orderId.toString()}`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(missingRes.status, 404);
  assert.equal(missingRes.body.code, 'ORDER_NOT_FOUND');

  const doc = makeOrderDoc();
  Order.findById = () => ({
    select: () => ({ lean: async () => doc }),
    lean: async () => doc,
  });
  Payment.findOne = () => ({
    select: () => ({
      sort: () => ({
        lean: async () => ({
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
          amount: 250000,
          currency: 'INR',
          razorpayOrderId: 'order_rzp_admin1',
          razorpayPaymentId: 'pay_rzp_admin1',
          capturedAt: new Date('2026-12-18T10:02:00.000Z'),
          reconciliationRequired: false,
          reconciliationReason: null,
          receipt: 'rcpt_secret_should_not_leak',
        }),
      }),
    }),
  });

  const detailRes = await request(app)
    .get(`/api/v1/admin/orders/${orderId.toString()}`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.body.data.customer.email, 'asha@example.com');
  assert.equal(detailRes.body.data.payment.razorpayOrderId, 'order_rzp_admin1');
  assert.equal(detailRes.body.data.payment.razorpayPaymentId, 'pay_rzp_admin1');
  assert.equal(detailRes.body.data.payment.receipt, undefined);
  assert.equal(detailRes.body.data.timeline.length, 2);
  assert.equal(detailRes.body.data.timeline[1].actorType, 'webhook');

  const timelineRes = await request(app)
    .get(`/api/v1/admin/orders/${orderId.toString()}/timeline`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(timelineRes.status, 200);
  assert.equal(timelineRes.body.data.timeline[0].newStatus, ORDER_STATUSES.PENDING_PAYMENT);
  assert.equal(writeCalled, false);
});

test('PATCH /api/v1/admin/orders/:id/status transitions CONFIRMED -> PROCESSING for paid online & confirmed COD, handles idempotency, and blocks invalid transitions', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  // 1. Confirmed online (PAID) -> PROCESSING
  const onlineConfirmed = makeOrderDoc();
  Order.findById = () => ({ lean: async () => onlineConfirmed });
  InventoryReservation.findOne = () => ({
    select: () => ({ lean: async () => ({ status: RESERVATION_STATUSES.COMMITTED }) }),
  });
  let pushedHistory = null;
  Order.findOneAndUpdate = (_filter, update) => {
    pushedHistory = update.$push.statusHistory;
    return {
      lean: async () => ({
        ...onlineConfirmed,
        status: ORDER_STATUSES.PROCESSING,
        __v: 2,
        statusHistory: [...onlineConfirmed.statusHistory, pushedHistory],
      }),
    };
  };
  Payment.findOne = () => ({
    select: () => ({
      sort: () => ({
        lean: async () => ({
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
          amount: 250000,
          currency: 'INR',
          razorpayOrderId: 'order_1',
          razorpayPaymentId: 'pay_1',
          capturedAt: new Date(),
        }),
      }),
    }),
  });

  const okOnline = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'PROCESSING', reason: 'Ready for packing' });
  assert.equal(okOnline.status, 200);
  assert.equal(okOnline.body.data.status, 'PROCESSING');
  assert.equal(pushedHistory.actorType, 'admin');
  assert.equal(pushedHistory.actorId.toString(), adminId.toString());
  assert.equal(pushedHistory.reason, 'Ready for packing');

  // 2. Confirmed COD (PENDING paymentStatus) -> PROCESSING
  const codConfirmed = makeOrderDoc({
    paymentMethod: PAYMENT_METHODS.COD,
    paymentStatus: PAYMENT_STATUSES.PENDING,
  });
  Order.findById = () => ({ lean: async () => codConfirmed });
  Order.findOneAndUpdate = (_filter, update) => ({
    lean: async () => ({
      ...codConfirmed,
      status: ORDER_STATUSES.PROCESSING,
      __v: 2,
      statusHistory: [...codConfirmed.statusHistory, update.$push.statusHistory],
    }),
  });
  const okCod = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'PROCESSING' });
  assert.equal(okCod.status, 200);
  assert.equal(okCod.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);

  // 3. Duplicate PROCESSING request is idempotent (no duplicate history)
  const alreadyProcessing = makeOrderDoc({ status: ORDER_STATUSES.PROCESSING });
  Order.findById = () => ({ lean: async () => alreadyProcessing });
  let updateCalledOnDup = false;
  Order.findOneAndUpdate = () => {
    updateCalledOnDup = true;
    return { lean: async () => alreadyProcessing };
  };
  const dupRes = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'PROCESSING' });
  assert.equal(dupRes.status, 200);
  assert.equal(updateCalledOnDup, false);

  // 4. Reject invalid target status (e.g. DELIVERED, CANCELLED, SHIPPED)
  Order.findById = () => ({ lean: async () => onlineConfirmed });
  const badTarget = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'DELIVERED' });
  assert.equal(badTarget.status, 409);
  assert.equal(badTarget.body.code, 'INVALID_ORDER_TRANSITION');

  // 5. Reject unpaid online order even if status were CONFIRMED
  const unpaidOnline = makeOrderDoc({ paymentStatus: PAYMENT_STATUSES.PENDING });
  Order.findById = () => ({ lean: async () => unpaidOnline });
  const unpaidRes = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'PROCESSING' });
  assert.equal(unpaidRes.status, 409);
  assert.equal(unpaidRes.body.code, 'ORDER_PAYMENT_NOT_PAID');

  // 6. Concurrent modification conflict returns 409
  Order.findById = () => ({ lean: async () => onlineConfirmed });
  Order.findOneAndUpdate = () => ({ lean: async () => null });
  await assert.rejects(
    () =>
      updateAdminOrderStatus({
        orderId: orderId.toString(),
        status: ORDER_STATUSES.PROCESSING,
        adminId,
      }),
    (err) => err.statusCode === 409 && err.code === 'ORDER_CONCURRENT_MODIFICATION',
  );
});
