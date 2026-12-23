import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

import app from '../../src/app/app.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import { PROVIDER_PAYMENT_STATUSES } from '../../src/constants/payment-constants.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import User from '../../src/models/user-model.js';
import {
  deriveCustomerActionEligibility,
  formatCustomerOrderDetails,
  formatCustomerOrderSummary,
  formatCustomerOrderTimeline,
  formatCustomerPaymentSummary,
  getCustomerOrderDetails,
  listCustomerOrders,
} from '../../src/services/order-query-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const customerId = new mongoose.Types.ObjectId();
const otherCustomerId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'History Customer',
  email: 'history.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const makeOrderDoc = (overrides = {}) => ({
  _id: orderId,
  orderNumber: 'GV-20261218-000101',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.CONFIRMED,
  paymentStatus: PAYMENT_STATUSES.PAID,
  paymentMethod: PAYMENT_METHODS.ONLINE,
  createdAt: new Date('2026-12-18T10:00:00.000Z'),
  updatedAt: new Date('2026-12-18T10:05:00.000Z'),
  reservationExpiresAt: null,
  customerSnapshot: {
    name: 'History Customer',
    email: 'history.customer@example.com',
    phone: '9876543210',
  },
  shippingAddressSnapshot: {
    name: 'History Customer',
    phone: '9876543210',
    alternatePhone: null,
    line1: '123 Silk Market',
    line2: 'Near Temple',
    landmark: 'Main Chowk',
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
      title: 'Banarasi Silk Saree',
      slug: 'banarasi-silk-saree',
      sku: 'BSS-RED-01',
      variantAttributes: { color: 'Red', size: 'Free Size', colorHex: '#B91C1C' },
      imageKey: 'products/prod-img-1-thumb.webp',
      quantity: 2,
      unitMrp: 250000,
      unitSalePrice: 200000,
      lineMrpTotal: 500000,
      lineMerchandiseSubtotal: 400000,
      productDiscount: 100000,
      allocatedCouponDiscount: 20000,
      taxAmount: 0,
      gstPercent: 5,
      hsnCode: '5007',
      finalLineAmount: 380000,
    },
  ],
  pricingSnapshot: {
    mrpTotal: 500000,
    productDiscount: 100000,
    merchandiseSubtotal: 400000,
    couponDiscount: 20000,
    discountedSubtotal: 380000,
    baseShippingCharge: 10000,
    shippingDiscount: 10000,
    shippingCharge: 0,
    codCharge: 0,
    additionalTax: 0,
    grandTotal: 380000,
    totalSavings: 130000,
    currency: 'INR',
    taxMode: 'inclusive',
  },
  couponSnapshot: {
    coupon: new mongoose.Types.ObjectId(),
    code: 'SILK200',
    type: 'flat',
    value: 20000,
    discountAmount: 20000,
  },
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
  orderFindOne: Order.findOne,
  orderFindOneAndUpdate: Order.findOneAndUpdate,
  orderUpdateOne: Order.updateOne,
  paymentFindOne: Payment.findOne,
};

afterEach(() => {
  User.findOne = originals.userFindOne;
  Order.find = originals.orderFind;
  Order.countDocuments = originals.orderCountDocuments;
  Order.findOne = originals.orderFindOne;
  Order.findOneAndUpdate = originals.orderFindOneAndUpdate;
  Order.updateOne = originals.orderUpdateOne;
  Payment.findOne = originals.paymentFindOne;
});

const mockAuthUser = (user = customerUser) => {
  User.findOne = async () => user;
};

const mockOrderFindChain = (docs) => {
  let capturedFilter = null;
  let capturedSort = null;
  let capturedSkip = null;
  let capturedLimit = null;
  let capturedSelect = null;

  Order.find = (filter) => {
    capturedFilter = filter;
    return {
      select: (proj) => {
        capturedSelect = proj;
        return {
          sort: (s) => {
            capturedSort = s;
            return {
              skip: (sk) => {
                capturedSkip = sk;
                return {
                  limit: (lim) => {
                    capturedLimit = lim;
                    return {
                      lean: async () => docs,
                    };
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

  return {
    get filter() {
      return capturedFilter;
    },
    get sort() {
      return capturedSort;
    },
    get skip() {
      return capturedSkip;
    },
    get limit() {
      return capturedLimit;
    },
    get select() {
      return capturedSelect;
    },
  };
};

test('GET /api/v1/orders rejects unauthenticated requests', async () => {
  const res = await request(app).get('/api/v1/orders');
  assert.equal(res.status, 401);
});

test('GET /api/v1/orders returns authenticated customer order history and empty history safely', async () => {
  mockAuthUser();
  const token = createAccessToken(customerUser);

  const emptyCapture = mockOrderFindChain([]);
  const emptyRes = await request(app).get('/api/v1/orders').set('Authorization', `Bearer ${token}`);
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.body.data.orders, []);
  assert.deepEqual(emptyRes.body.data.pagination, {
    total: 0,
    page: 1,
    limit: 10,
    totalPages: 1,
  });
  assert.equal(emptyCapture.filter.user.toString(), customerId.toString());

  const doc = makeOrderDoc();
  mockOrderFindChain([doc]);
  const res = await request(app).get('/api/v1/orders').set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.orders.length, 1);
  assert.equal(res.body.data.orders[0].orderNumber, 'GV-20261218-000101');
  assert.equal(res.body.data.orders[0].grandTotal, 380000);
  assert.equal(res.body.data.orders[0].totalQuantity, 2);
});

test('GET /api/v1/orders validates pagination, sorting, filters, search escaping, IST dates, and rejects injection', async () => {
  mockAuthUser();
  const token = createAccessToken(customerUser);

  const capture = mockOrderFindChain([]);
  const res = await request(app)
    .get(
      '/api/v1/orders?page=2&limit=50&status=CONFIRMED&paymentStatus=PAID&paymentMethod=online&search=GV-2026.1&startDate=2026-12-01&endDate=2026-12-18&sort=oldest',
    )
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.equal(capture.skip, 50);
  assert.equal(capture.limit, 50);
  assert.deepEqual(capture.sort, { createdAt: 1, _id: 1 });
  assert.equal(capture.filter.status, 'CONFIRMED');
  assert.equal(capture.filter.paymentStatus, 'PAID');
  assert.equal(capture.filter.paymentMethod, 'online');
  assert.equal(capture.filter.orderNumber.$regex, 'GV-2026\\.1');
  assert.equal(
    capture.filter.createdAt.$gte.toISOString(),
    new Date('2026-12-01T00:00:00.000+05:30').toISOString(),
  );
  assert.equal(
    capture.filter.createdAt.$lt.toISOString(),
    new Date('2026-12-19T00:00:00.000+05:30').toISOString(),
  );

  // Invalid pagination (>50, <=0), invalid date range, unexpected field, MongoDB operator injection
  const badLimit = await request(app)
    .get('/api/v1/orders?limit=51')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(badLimit.status, 400);

  const badPage = await request(app)
    .get('/api/v1/orders?page=0')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(badPage.status, 400);

  const badDates = await request(app)
    .get('/api/v1/orders?startDate=2026-12-20&endDate=2026-12-10')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(badDates.status, 400);

  const unknownParam = await request(app)
    .get(`/api/v1/orders?userId=${otherCustomerId.toString()}`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(unknownParam.status, 400);

  const operatorInjection = await request(app)
    .get('/api/v1/orders?status[$ne]=CANCELLED')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(operatorInjection.status, 400);
});

test('GET /api/v1/orders/:id and /timeline enforce ObjectId validation, ownership isolation, and read-only behavior', async () => {
  mockAuthUser();
  const token = createAccessToken(customerUser);

  let writeCalled = false;
  Order.findOneAndUpdate = () => {
    writeCalled = true;
    throw new Error('Unexpected write');
  };
  Order.updateOne = () => {
    writeCalled = true;
    throw new Error('Unexpected write');
  };

  const invalidIdRes = await request(app)
    .get('/api/v1/orders/not-an-objectid')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(invalidIdRes.status, 400);

  let capturedOrderQuery = null;
  Order.findOne = (q) => {
    capturedOrderQuery = q;
    return {
      select: () => ({ lean: async () => null }),
      lean: async () => null,
    };
  };

  const missingRes = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(missingRes.status, 404);
  assert.equal(missingRes.body.code, 'ORDER_NOT_FOUND');
  assert.equal(capturedOrderQuery.user.toString(), customerId.toString());

  const orderDoc = makeOrderDoc();
  Order.findOne = () => ({
    select: () => ({ lean: async () => orderDoc }),
    lean: async () => orderDoc,
  });
  Payment.findOne = () => ({
    select: () => ({
      sort: () => ({
        lean: async () => ({
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
          amount: 380000,
          capturedAt: new Date('2026-12-18T10:02:00.000Z'),
          razorpayPaymentId: 'pay_secret_should_not_leak',
          receipt: 'rcpt_internal_1',
          reconciliationReason: 'internal_note',
        }),
      }),
    }),
  });

  const detailRes = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.body.data.orderNumber, 'GV-20261218-000101');
  assert.equal(detailRes.body.data.payment.capturedAmount, 380000);
  assert.equal(detailRes.body.data.payment.razorpayPaymentId, undefined);
  assert.equal(detailRes.body.data.payment.receipt, undefined);
  assert.equal(detailRes.body.data.payment.reconciliationReason, undefined);
  assert.equal(detailRes.body.data.timeline.length, 2);
  assert.equal(detailRes.body.data.timeline[0].actorId, undefined);
  assert.equal(detailRes.body.data.timeline[0].actorType, undefined);

  const timelineRes = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/timeline`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(timelineRes.status, 200);
  assert.equal(timelineRes.body.data.timeline.length, 2);
  assert.equal(timelineRes.body.data.timeline[1].status, ORDER_STATUSES.CONFIRMED);
  assert.equal(writeCalled, false);
});

test('Serializers handle item preview limits, pending COD/online, expired orders, timeline sorting, and redaction', () => {
  const manyItems = [1, 2, 3, 4].map((n) => ({
    ...makeOrderDoc().items[0],
    title: `Saree ${n}`,
    quantity: n,
  }));
  const summary = formatCustomerOrderSummary(makeOrderDoc({ items: manyItems }));
  assert.equal(summary.itemCount, 4);
  assert.equal(summary.totalQuantity, 10);
  assert.equal(summary.itemsPreview.length, 3);
  assert.equal(summary.hasMoreItems, true);

  const future = new Date(Date.now() + 600_000);
  const past = new Date(Date.now() - 600_000);

  const pendingCod = makeOrderDoc({
    status: ORDER_STATUSES.PENDING_COD_CONFIRMATION,
    paymentStatus: PAYMENT_STATUSES.PENDING,
    paymentMethod: PAYMENT_METHODS.COD,
    reservationExpiresAt: future,
  });
  assert.deepEqual(deriveCustomerActionEligibility(pendingCod), {
    canConfirmCod: true,
    canInitiatePayment: false,
    canCancel: true,
    isReservationExpired: false,
  });

  const pendingOnline = makeOrderDoc({
    status: ORDER_STATUSES.PENDING_PAYMENT,
    paymentStatus: PAYMENT_STATUSES.PENDING,
    paymentMethod: PAYMENT_METHODS.ONLINE,
    reservationExpiresAt: future,
  });
  assert.deepEqual(deriveCustomerActionEligibility(pendingOnline), {
    canConfirmCod: false,
    canInitiatePayment: true,
    canCancel: true,
    isReservationExpired: false,
  });

  const expiredOnline = makeOrderDoc({
    status: ORDER_STATUSES.PENDING_PAYMENT,
    paymentStatus: PAYMENT_STATUSES.PENDING,
    paymentMethod: PAYMENT_METHODS.ONLINE,
    reservationExpiresAt: past,
  });
  assert.deepEqual(deriveCustomerActionEligibility(expiredOnline), {
    canConfirmCod: false,
    canInitiatePayment: false,
    canCancel: true,
    isReservationExpired: true,
  });

  // Out-of-order statusHistory is sorted chronologically and redacts internal fields
  const timeline = formatCustomerOrderTimeline([
    {
      previousStatus: ORDER_STATUSES.PENDING_PAYMENT,
      newStatus: ORDER_STATUSES.CANCELLED,
      actorType: 'system',
      actorId: otherCustomerId,
      reason: 'reservation_expired',
      timestamp: new Date('2026-12-18T10:15:00.000Z'),
    },
    {
      previousStatus: null,
      newStatus: ORDER_STATUSES.PENDING_PAYMENT,
      actorType: 'customer',
      actorId: customerId,
      reason: 'internal_secret_reason',
      timestamp: new Date('2026-12-18T10:00:00.000Z'),
    },
  ]);
  assert.equal(timeline[0].status, ORDER_STATUSES.PENDING_PAYMENT);
  assert.equal(timeline[1].status, ORDER_STATUSES.CANCELLED);
  assert.match(timeline[1].description, /expired/i);
  assert.equal(timeline[0].actorId, undefined);
  assert.equal(timeline[0].reason, undefined);

  const safePayment = formatCustomerPaymentSummary(pendingOnline, {
    providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CREATED,
    amount: 380000,
    capturedAt: null,
  });
  assert.equal(safePayment.capturedAmount, 0);
  assert.equal(safePayment.paidAt, null);

  const details = formatCustomerOrderDetails(makeOrderDoc());
  assert.equal(details.eligibility.canCancel, true);
  assert.equal(details.eligibility.canReturn, undefined);
  assert.equal(details.eligibility.canRefund, undefined);
});

test('listCustomerOrders and getCustomerOrderDetails work cleanly when called directly', async () => {
  mockOrderFindChain([makeOrderDoc()]);
  const listRes = await listCustomerOrders({ userId: customerId });
  assert.equal(listRes.orders.length, 1);

  Order.findOne = () => ({
    lean: async () => makeOrderDoc({ paymentMethod: PAYMENT_METHODS.COD }),
  });
  const detailRes = await getCustomerOrderDetails({ orderId, userId: customerId });
  assert.equal(detailRes.payment.method, PAYMENT_METHODS.COD);
});
