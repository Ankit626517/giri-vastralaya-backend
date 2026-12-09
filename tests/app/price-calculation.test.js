import assert from 'node:assert/strict';
import test from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

const { default: app } = await import('../../src/app/app.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: Cart } = await import('../../src/models/cart-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: Coupon } = await import('../../src/models/coupon-model.js');
const { default: CouponUsage } = await import('../../src/models/coupon-usage-model.js');
const { default: StoreSettings } = await import('../../src/models/store-settings-model.js');
const { default: ShippingZone } = await import('../../src/models/shipping-zone-model.js');
const { default: ShippingPincode } = await import('../../src/models/shipping-pincode-model.js');
const { default: ShippingRate } = await import('../../src/models/shipping-rate-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { DEFAULT_STORE_SETTINGS } = await import('../../src/constants/store-settings-constants.js');
const { allocateCouponDiscountAcrossLines, safeAdd, safeMultiply } =
  await import('../../src/services/price-calculation-service.js');

const customerId = new mongoose.Types.ObjectId();
const addressId = new mongoose.Types.ObjectId();
const zoneId = new mongoose.Types.ObjectId();
const flatRateId = new mongoose.Types.ObjectId();
const weightRateId = new mongoose.Types.ObjectId();

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Checkout Tester',
  email: 'checkout.tester@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const customerAuth = `Bearer ${createAccessToken(customerUser)}`;

const originals = {
  UserFindOne: User.findOne,
  CartFindOne: Cart.findOne,
  ProductFind: Product.find,
  CouponFindOne: Coupon.findOne,
  CouponUsageCount: CouponUsage.countDocuments,
  CouponUsageCreate: CouponUsage.create,
  SettingsFindOne: StoreSettings.findOne,
  ZoneFindOne: ShippingZone.findOne,
  PincodeFindOne: ShippingPincode.findOne,
  RateFind: ShippingRate.find,
};

const restoreMocks = () => {
  User.findOne = originals.UserFindOne;
  Cart.findOne = originals.CartFindOne;
  Product.find = originals.ProductFind;
  Coupon.findOne = originals.CouponFindOne;
  CouponUsage.countDocuments = originals.CouponUsageCount;
  CouponUsage.create = originals.CouponUsageCreate;
  StoreSettings.findOne = originals.SettingsFindOne;
  ShippingZone.findOne = originals.ZoneFindOne;
  ShippingPincode.findOne = originals.PincodeFindOne;
  ShippingRate.find = originals.RateFind;
};

const mockAuthAndAddress = ({ addressExists = true } = {}) => {
  User.findOne = (query) => {
    if (query && Object.prototype.hasOwnProperty.call(query, 'addresses._id')) {
      if (!addressExists || query._id?.toString() !== customerId.toString()) return null;
      return {
        addresses: [{ _id: addressId, pincode: '221001', city: 'Varanasi', state: 'UP' }],
      };
    }
    if (query?._id?.toString() === customerId.toString()) return { ...customerUser };
    return null;
  };
};

const mockSettings = (overrides = {}) => {
  const base = structuredClone(DEFAULT_STORE_SETTINGS);
  const merged = {
    ...base,
    ...overrides,
    order: {
      ...base.order,
      acceptOrders: true,
      minOrderAmount: 0,
      maxOrderAmount: null,
      ...(overrides.order || {}),
    },
    payment: {
      ...base.payment,
      codEnabled: true,
      onlinePaymentEnabled: true,
      codExtraCharge: 4000,
      ...(overrides.payment || {}),
    },
    shipping: {
      ...base.shipping,
      standardShippingCharge: 6000,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
      ...(overrides.shipping || {}),
    },
    tax: { ...base.tax, ...(overrides.tax || {}) },
    availability: { ...base.availability, ...(overrides.availability || {}) },
  };
  StoreSettings.findOne = () => ({ lean: async () => merged });
};

const mockShipping = ({ codAvailable = true } = {}) => {
  ShippingPincode.findOne = () => ({
    lean: async () => ({
      pincode: '221001',
      isServiceable: true,
      codAvailable,
      isActive: true,
      shippingZone: zoneId,
    }),
  });
  ShippingZone.findOne = () => ({
    lean: async () => ({ _id: zoneId, code: 'UP', name: 'UP Zone' }),
  });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: flatRateId,
          name: 'Standard Flat',
          code: 'STD_FLAT',
          deliveryType: 'standard',
          calculationType: 'flat',
          baseCharge: 6000,
          freeShippingEligible: true,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
        {
          _id: weightRateId,
          name: 'Weight Express',
          code: 'W_EXP',
          deliveryType: 'express',
          calculationType: 'weight_based',
          baseCharge: 10000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 2000,
          maxSupportedWeightGrams: 3000,
          freeShippingEligible: false,
          codAvailable: false,
          minDeliveryDays: 1,
          maxDeliveryDays: 2,
        },
      ],
    }),
  });
};

test('Monetary helpers reject unsafe integers and negative operands, and allocateCouponDiscountAcrossLines preserves exact paise sum', () => {
  assert.throws(() => safeAdd(100, -1), { code: 'PRICE_CALCULATION_INVALID' });
  assert.throws(() => safeMultiply(Number.MAX_SAFE_INTEGER, 2), {
    code: 'PRICE_CALCULATION_INVALID',
  });

  // 100 paise split across 3 equal lines of 3333 -> [34, 33, 33] = 100
  const lines = [
    { lineMerchandiseSubtotal: 3333 },
    { lineMerchandiseSubtotal: 3333 },
    { lineMerchandiseSubtotal: 3333 },
  ];
  const alloc = allocateCouponDiscountAcrossLines(lines, 100);
  assert.deepEqual(alloc, [34, 33, 33]);
  assert.equal(
    alloc.reduce((a, b) => a + b, 0),
    100,
  );
});

test('POST /api/v1/checkout/preview requires auth and rejects client-injected pricing fields', async () => {
  restoreMocks();
  mockAuthAndAddress();

  assert.equal((await request(app).post('/api/v1/checkout/preview').send({})).status, 401);

  const tamper = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
      grandTotal: 100,
    });
  assert.equal(tamper.status, 400);
  assert.equal(tamper.body.code, 'VALIDATION_ERROR');
});

test('POST /api/v1/checkout/preview computes full multi-item, coupon, shipping, COD, and online totals using a single cart snapshot', async () => {
  restoreMocks();
  mockAuthAndAddress();
  mockSettings();
  mockShipping();

  let cartReadCount = 0;
  let usageCreated = false;
  CouponUsage.create = async () => {
    usageCreated = true;
    return {};
  };

  const p1 = new mongoose.Types.ObjectId();
  const p2 = new mongoose.Types.ObjectId();
  Cart.findOne = () => {
    cartReadCount += 1;
    return {
      lean: async () => ({
        user: customerId,
        items: [
          { _id: new mongoose.Types.ObjectId(), product: p1, variantSku: 'SKU-1', quantity: 2 },
          { _id: new mongoose.Types.ObjectId(), product: p2, variantSku: 'SKU-2', quantity: 1 },
        ],
      }),
    };
  };

  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: p1,
          weightGrams: 500,
          gstPercent: 5,
          variants: [{ sku: 'SKU-1', weightGrams: 600 }],
        },
        { _id: p2, weightGrams: 300, gstPercent: 12, variants: [{ sku: 'SKU-2' }] },
      ],
    }),
    lean: async () => [
      {
        _id: p1,
        title: 'Kurta A',
        slug: 'kurta-a',
        basePrice: 80000,
        discountPrice: 60000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-1', size: 'M', color: 'Red', stock: 10 }],
      },
      {
        _id: p2,
        title: 'Kurta B',
        slug: 'kurta-b',
        basePrice: 90000,
        discountPrice: 80000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-2', size: 'L', color: 'Blue', stock: 10 }],
      },
    ],
  });

  Coupon.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      name: 'Save 10%',
      code: 'WELCOME10',
      type: 'percent',
      value: 10,
      minOrderAmount: 0,
      startsAt: new Date('2025-01-01T00:00:00Z'),
      expiresAt: new Date('2028-01-01T00:00:00Z'),
      totalUsageLimit: null,
      perUserLimit: null,
      usedCount: 0,
      isActive: true,
      isDeleted: false,
    }),
  });

  // 1. COD preview: mrpTotal = 2*80000 + 90000 = 250000; merchandise = 2*60000 + 80000 = 200000
  //    productDiscount = 50000; coupon = 20000; discounted = 180000; shipping = 6000; cod = 4000 -> grandTotal = 190000
  const codRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      couponCode: 'WELCOME10',
      paymentMethod: 'cod',
    });

  assert.equal(codRes.status, 200);
  assert.equal(cartReadCount, 1); // Single cart snapshot!
  assert.equal(usageCreated, false);

  const d = codRes.body.data;
  assert.equal(d.currency, 'INR');
  assert.equal(d.itemCount, 2);
  assert.equal(d.totalQuantity, 3);
  assert.deepEqual(d.pricing, {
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
  });
  assert.equal(d.checkoutReady, true);

  // 2. Online payment preview: codCharge = 0 -> grandTotal = 186000
  const onlineRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      couponCode: 'WELCOME10',
      paymentMethod: 'online',
    });

  assert.equal(onlineRes.status, 200);
  assert.equal(onlineRes.body.data.pricing.codCharge, 0);
  assert.equal(onlineRes.body.data.pricing.grandTotal, 186000);
});

test('POST /api/v1/checkout/preview enforces order limits, maintenance, payment availability, and tax-exclusive readiness', async () => {
  restoreMocks();
  mockAuthAndAddress();
  mockShipping();

  const p1 = new mongoose.Types.ObjectId();
  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        { _id: new mongoose.Types.ObjectId(), product: p1, variantSku: 'SKU-1', quantity: 1 },
      ],
    }),
  });
  Product.find = () => ({
    select: () => ({
      lean: async () => [
        { _id: p1, weightGrams: 400, gstPercent: 5, variants: [{ sku: 'SKU-1' }] },
      ],
    }),
    lean: async () => [
      {
        _id: p1,
        title: 'Kurta',
        slug: 'kurta',
        basePrice: 100000,
        discountPrice: 100000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-1', size: 'M', color: 'Red', stock: 5 }],
      },
    ],
  });

  // 1. Min order amount not met
  mockSettings({ order: { acceptOrders: true, minOrderAmount: 150000 } });
  const minRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
    });
  assert.equal(minRes.status, 400);
  assert.equal(minRes.body.code, 'MIN_ORDER_AMOUNT_NOT_MET');

  // 2. Maintenance mode -> CHECKOUT_NOT_AVAILABLE
  mockSettings({ availability: { maintenanceMode: true, maintenanceMessage: 'Maintenance' } });
  const maintRes = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
    });
  assert.equal(maintRes.status, 400);
  assert.equal(maintRes.body.code, 'CHECKOUT_NOT_AVAILABLE');

  // 3. COD unavailable on weightRateId (rate.codAvailable=false) -> PAYMENT_METHOD_UNAVAILABLE
  mockSettings();
  const codUnavail = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: weightRateId.toString(),
      paymentMethod: 'cod',
    });
  assert.equal(codUnavail.status, 400);
  assert.equal(codUnavail.body.code, 'PAYMENT_METHOD_UNAVAILABLE');

  // 4. Tax-exclusive complete config (free shipping -> shippingCharge=0, online -> codCharge=0, gstRegistered + gstin + explicit gstPercent=5)
  mockSettings({
    shipping: { freeShippingEnabled: true, freeShippingThreshold: 50000 },
    tax: { gstRegistered: true, gstin: '09AAACG1234A1Z5', taxPricingMode: 'exclusive' },
  });
  const exclOk = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
    });
  assert.equal(exclOk.status, 200);
  assert.equal(exclOk.body.data.checkoutReady, true);
  assert.equal(exclOk.body.data.pricing.additionalTax, 5000);
  assert.equal(exclOk.body.data.pricing.grandTotal, 105000);

  // 5. Tax-exclusive incomplete config (gstRegistered: false / missing gstin) -> checkoutReady: false, TAX_CONFIGURATION_INCOMPLETE
  mockSettings({
    shipping: { freeShippingEnabled: true, freeShippingThreshold: 50000 },
    tax: { gstRegistered: false, gstin: null, taxPricingMode: 'exclusive' },
  });
  const exclIncomplete = await request(app)
    .post('/api/v1/checkout/preview')
    .set('Authorization', customerAuth)
    .send({
      addressId: addressId.toString(),
      shippingRateId: flatRateId.toString(),
      paymentMethod: 'online',
    });
  assert.equal(exclIncomplete.status, 200);
  assert.equal(exclIncomplete.body.data.checkoutReady, false);
  assert.deepEqual(exclIncomplete.body.data.readinessErrors, ['TAX_CONFIGURATION_INCOMPLETE']);
  assert.equal(exclIncomplete.body.data.pricing.grandTotal, null);
});
