import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';

const { default: Counter } = await import('../../src/models/counter-model.js');
const { default: Order } = await import('../../src/models/order-model.js');
const { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } =
  await import('../../src/constants/order-constants.js');
const {
  buildOrderSnapshotPayload,
  buildStatusHistoryEntry,
  formatOrderDateIST,
  generateOrderNumber,
  validateOrderPricingSnapshot,
  validateOrderStateTransition,
  validatePaymentStateTransition,
} = await import('../../src/services/order-lifecycle-service.js');

const userId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();
const rateId = new mongoose.Types.ObjectId();
const zoneId = new mongoose.Types.ObjectId();

const makePricingPreview = (overrides = {}) => ({
  currency: 'INR',
  itemCount: 1,
  totalQuantity: 2,
  lines: [
    {
      productId: productId.toString(),
      variantSku: 'KURTA-M-BLK',
      title: 'Cotton Kurta',
      slug: 'cotton-kurta',
      quantity: 2,
      unitMrp: 125000,
      unitSalePrice: 100000,
      lineMrpTotal: 250000,
      lineMerchandiseSubtotal: 200000,
      lineProductDiscount: 50000,
      allocatedCouponDiscount: 20000,
      lineNetSubtotal: 180000,
    },
  ],
  pricing: {
    mrpTotal: 250000,
    productDiscount: 50000,
    merchandiseSubtotal: 200000,
    couponDiscount: 20000,
    discountedSubtotal: 180000,
    shippingCharge: 6000,
    shippingDiscount: 0,
    codCharge: 4000,
    additionalTax: 0,
    grandTotal: 190000,
    totalSavings: 70000,
  },
  tax: { mode: 'inclusive', gstRegistered: false, additionalTax: 0 },
  coupon: { code: 'WELCOME10', type: 'percent', value: 10, discount: 20000 },
  shipping: {
    zoneCode: 'UP_ZONE',
    zoneName: 'UP Zone',
    rateId: rateId.toString(),
    rateCode: 'STD_FLAT',
    rateName: 'Standard Flat',
    deliveryType: 'standard',
    freeShippingApplied: false,
    minDeliveryDays: 3,
    maxDeliveryDays: 5,
  },
  paymentMethod: PAYMENT_METHODS.COD,
  checkoutReady: true,
  readinessErrors: [],
  ...overrides,
});

const makeOrderPayload = (previewOverrides = {}) =>
  buildOrderSnapshotPayload({
    orderNumber: 'GV-20261208-000001',
    user: { _id: userId, name: 'Ankit', email: 'ankit@example.test', phone: '9876543210' },
    address: {
      name: 'Ankit',
      phone: '9876543210',
      line1: '10 Main Road',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
      type: 'home',
    },
    orderItemsMeta: [
      {
        productId: productId.toString(),
        variantSku: 'KURTA-M-BLK',
        variantId,
        color: 'Black',
        size: 'M',
        hsnCode: '6205',
      },
    ],
    shippingQuoteMethod: { rateId },
    shippingZoneId: zoneId,
    storeSettings: {
      order: { allowCancellation: true },
      returnPolicy: {
        returnEnabled: true,
        returnWindowDays: 7,
        exchangeEnabled: true,
        exchangeWindowDays: 7,
      },
      tax: { taxPricingMode: 'inclusive' },
    },
    pricingPreview: makePricingPreview(previewOverrides),
    couponDoc: { _id: new mongoose.Types.ObjectId() },
  });

test('Order model validates required fields, enums, monetary safety, and valid snapshot construction', () => {
  const payload = makeOrderPayload();
  const doc = new Order(payload);
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.status, ORDER_STATUSES.CONFIRMED);
  assert.equal(doc.paymentStatus, PAYMENT_STATUSES.PENDING);
  assert.equal(doc.statusHistory.length, 1);

  // Invalid currency, status, paymentStatus, paymentMethod
  const badCurrency = new Order({ ...payload, currency: 'USD' });
  assert.ok(badCurrency.validateSync());

  const badStatus = new Order({ ...payload, status: 'UNKNOWN' });
  assert.ok(badStatus.validateSync());

  const badPayStatus = new Order({ ...payload, paymentStatus: 'UNKNOWN' });
  assert.ok(badPayStatus.validateSync());

  const badMethod = new Order({ ...payload, paymentMethod: 'crypto' });
  assert.ok(badMethod.validateSync());

  // Negative & unsafe monetary values rejected
  const negGrand = new Order({
    ...payload,
    pricingSnapshot: { ...payload.pricingSnapshot, grandTotal: -100 },
  });
  assert.ok(negGrand.validateSync());

  const unsafeGrand = new Order({
    ...payload,
    pricingSnapshot: { ...payload.pricingSnapshot, grandTotal: Number.MAX_SAFE_INTEGER + 1 },
  });
  assert.ok(unsafeGrand.validateSync());
});

test('generateOrderNumber formats IST date and retries safely on E11000 race', async () => {
  assert.equal(formatOrderDateIST(new Date('2026-12-08T19:00:00.000Z')), '20261209');

  const origFindOneAndUpdate = Counter.findOneAndUpdate;
  let attempts = 0;
  Counter.findOneAndUpdate = () => ({
    lean: async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('E11000 duplicate key');
        err.code = 11000;
        throw err;
      }
      return { _id: 'order_number:20261208', seq: 42 };
    },
  });

  try {
    const num = await generateOrderNumber({ date: new Date('2026-12-08T10:00:00+05:30') });
    assert.equal(num, 'GV-20261208-000042');
    assert.equal(attempts, 2);
  } finally {
    Counter.findOneAndUpdate = origFindOneAndUpdate;
  }
});

test('validateOrderStateTransition & validatePaymentStateTransition enforce state machine and COD rules', () => {
  // Valid forward transitions
  assert.equal(
    validateOrderStateTransition({
      currentStatus: ORDER_STATUSES.PENDING_PAYMENT,
      nextStatus: ORDER_STATUSES.CONFIRMED,
    }),
    true,
  );
  assert.equal(
    validateOrderStateTransition({
      currentStatus: ORDER_STATUSES.SHIPPED,
      nextStatus: ORDER_STATUSES.OUT_FOR_DELIVERY,
    }),
    true,
  );

  // Invalid / terminal / duplicate transitions rejected
  assert.throws(
    () =>
      validateOrderStateTransition({
        currentStatus: ORDER_STATUSES.DELIVERED,
        nextStatus: ORDER_STATUSES.PENDING_PAYMENT,
      }),
    { code: 'INVALID_ORDER_TRANSITION' },
  );
  assert.throws(
    () =>
      validateOrderStateTransition({
        currentStatus: ORDER_STATUSES.CANCELLED,
        nextStatus: ORDER_STATUSES.CONFIRMED,
      }),
    { code: 'INVALID_ORDER_TRANSITION' },
  );
  assert.throws(
    () =>
      validateOrderStateTransition({
        currentStatus: ORDER_STATUSES.CONFIRMED,
        nextStatus: ORDER_STATUSES.DELIVERED,
      }),
    { code: 'INVALID_ORDER_TRANSITION' },
  );
  assert.throws(
    () =>
      validateOrderStateTransition({
        currentStatus: ORDER_STATUSES.CONFIRMED,
        nextStatus: ORDER_STATUSES.PROCESSING,
        statusHistory: [buildStatusHistoryEntry({ newStatus: ORDER_STATUSES.PROCESSING })],
      }),
    { code: 'DUPLICATE_ORDER_TRANSITION' },
  );

  // COD cannot be marked PAID before DELIVERED
  assert.throws(
    () =>
      validatePaymentStateTransition({
        currentStatus: PAYMENT_STATUSES.PENDING,
        nextStatus: PAYMENT_STATUSES.PAID,
        paymentMethod: PAYMENT_METHODS.COD,
        orderStatus: ORDER_STATUSES.CONFIRMED,
      }),
    { code: 'INVALID_PAYMENT_TRANSITION' },
  );

  assert.equal(
    validatePaymentStateTransition({
      currentStatus: PAYMENT_STATUSES.PENDING,
      nextStatus: PAYMENT_STATUSES.PAID,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      orderStatus: ORDER_STATUSES.CONFIRMED,
    }),
    true,
  );
});

test('validateOrderPricingSnapshot rejects incomplete, mismatched, or tampered pricing', () => {
  assert.equal(validateOrderPricingSnapshot(makePricingPreview()), true);

  assert.throws(
    () =>
      validateOrderPricingSnapshot(
        makePricingPreview({
          checkoutReady: false,
          readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE'],
        }),
      ),
    { code: 'PRICE_CALCULATION_INVALID' },
  );

  const badTotal = makePricingPreview();
  badTotal.pricing.grandTotal = 1;
  assert.throws(() => validateOrderPricingSnapshot(badTotal), {
    code: 'PRICE_CALCULATION_INVALID',
  });

  const badAlloc = makePricingPreview();
  badAlloc.lines[0].allocatedCouponDiscount = 5000;
  assert.throws(() => validateOrderPricingSnapshot(badAlloc), {
    code: 'PRICE_CALCULATION_INVALID',
  });

  const onlineWithCodFee = makePricingPreview({ paymentMethod: PAYMENT_METHODS.ONLINE });
  assert.throws(() => validateOrderPricingSnapshot(onlineWithCodFee), {
    code: 'PRICE_CALCULATION_INVALID',
  });
});

test('Order pre-update hook rejects mutation of immutable purchase snapshot fields', async () => {
  const origExec = mongoose.Query.prototype.exec;
  let hookError = null;
  try {
    await Order.updateOne(
      { _id: new mongoose.Types.ObjectId() },
      { $set: { orderNumber: 'GV-X' } },
    );
  } catch (err) {
    hookError = err;
  } finally {
    mongoose.Query.prototype.exec = origExec;
  }
  assert.ok(hookError);
  assert.equal(hookError.code, 'IMMUTABLE_ORDER_FIELD');
});
