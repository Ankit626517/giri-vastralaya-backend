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
const { calculateWeightBasedShippingCharge } =
  await import('../../src/services/shipping-quote-service.js');

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();
const addressId = new mongoose.Types.ObjectId();
const zoneId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Admin Tester',
  email: 'admin.ship@example.test',
  role: 'admin',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Customer Tester',
  email: 'customer.ship@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const adminAuth = `Bearer ${createAccessToken(adminUser)}`;
const customerAuth = `Bearer ${createAccessToken(customerUser)}`;

const originals = {
  UserFindOne: User.findOne,
  CartFindOne: Cart.findOne,
  ProductFind: Product.find,
  CouponFindOne: Coupon.findOne,
  CouponUsageCount: CouponUsage.countDocuments,
  SettingsFindOne: StoreSettings.findOne,
  ZoneCreate: ShippingZone.create,
  ZoneFind: ShippingZone.find,
  ZoneFindOne: ShippingZone.findOne,
  ZoneFindOneAndUpdate: ShippingZone.findOneAndUpdate,
  ZoneCount: ShippingZone.countDocuments,
  PincodeCreate: ShippingPincode.create,
  PincodeFind: ShippingPincode.find,
  PincodeFindOne: ShippingPincode.findOne,
  PincodeCount: ShippingPincode.countDocuments,
  PincodeInsertMany: ShippingPincode.insertMany,
  RateCreate: ShippingRate.create,
  RateFind: ShippingRate.find,
  RateFindOne: ShippingRate.findOne,
  RateCount: ShippingRate.countDocuments,
};

const restoreMocks = () => {
  User.findOne = originals.UserFindOne;
  Cart.findOne = originals.CartFindOne;
  Product.find = originals.ProductFind;
  Coupon.findOne = originals.CouponFindOne;
  CouponUsage.countDocuments = originals.CouponUsageCount;
  StoreSettings.findOne = originals.SettingsFindOne;
  ShippingZone.create = originals.ZoneCreate;
  ShippingZone.find = originals.ZoneFind;
  ShippingZone.findOne = originals.ZoneFindOne;
  ShippingZone.findOneAndUpdate = originals.ZoneFindOneAndUpdate;
  ShippingZone.countDocuments = originals.ZoneCount;
  ShippingPincode.create = originals.PincodeCreate;
  ShippingPincode.find = originals.PincodeFind;
  ShippingPincode.findOne = originals.PincodeFindOne;
  ShippingPincode.countDocuments = originals.PincodeCount;
  ShippingPincode.insertMany = originals.PincodeInsertMany;
  ShippingRate.create = originals.RateCreate;
  ShippingRate.find = originals.RateFind;
  ShippingRate.findOne = originals.RateFindOne;
  ShippingRate.countDocuments = originals.RateCount;
};

const mockAuthAndAddress = ({
  addressExists = true,
  pincode = '221001',
  state = 'Uttar Pradesh',
} = {}) => {
  User.findOne = (query) => {
    const id = query?._id?.toString();
    if (query && Object.prototype.hasOwnProperty.call(query, 'addresses._id')) {
      if (!addressExists || id !== customerId.toString()) return null;
      return {
        addresses: [
          {
            _id: addressId,
            pincode,
            city: 'Varanasi',
            state,
          },
        ],
      };
    }
    if (id === adminId.toString()) return { ...adminUser };
    if (id === customerId.toString()) return { ...customerUser };
    return null;
  };
};

const mockSettings = (overrides = {}) => {
  const base = structuredClone(DEFAULT_STORE_SETTINGS);
  const merged = {
    ...base,
    ...overrides,
    order: { ...base.order, acceptOrders: true, ...(overrides.order || {}) },
    payment: {
      ...base.payment,
      codEnabled: true,
      onlinePaymentEnabled: true,
      codExtraCharge: 4900,
      ...(overrides.payment || {}),
    },
    shipping: {
      ...base.shipping,
      standardShippingCharge: 7900,
      freeShippingEnabled: true,
      freeShippingThreshold: 150000,
      ...(overrides.shipping || {}),
    },
  };
  StoreSettings.findOne = () => ({ lean: async () => merged });
};

const mockCartAndProducts = ({
  subtotalPaise = 160000,
  quantity = 1,
  weightGrams = null,
  stock = 10,
} = {}) => {
  const productId = new mongoose.Types.ObjectId();
  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        {
          _id: new mongoose.Types.ObjectId(),
          product: productId,
          variantSku: 'KURTA-L-NVY',
          quantity,
          addedAt: new Date(),
        },
      ],
    }),
  });
  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: productId,
          title: 'Silk Kurta',
          slug: 'silk-kurta',
          basePrice: subtotalPaise,
          discountPrice: subtotalPaise,
          isActive: true,
          isDeleted: false,
          weightGrams,
          variants: [{ sku: 'KURTA-L-NVY', size: 'L', color: 'Navy', stock, weightGrams }],
        },
      ],
    }),
    lean: async () => [
      {
        _id: productId,
        title: 'Silk Kurta',
        slug: 'silk-kurta',
        basePrice: subtotalPaise,
        discountPrice: subtotalPaise,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        weightGrams,
        variants: [{ sku: 'KURTA-L-NVY', size: 'L', color: 'Navy', stock, weightGrams }],
      },
    ],
  });
};

test('Admin shipping routes require admin auth and reject customer/unauthenticated callers', async () => {
  restoreMocks();
  mockAuthAndAddress();

  assert.equal((await request(app).get('/api/v1/admin/shipping/zones')).status, 401);
  assert.equal((await request(app).post('/api/v1/shipping/quote').send({})).status, 401);

  assert.equal(
    (await request(app).get('/api/v1/admin/shipping/zones').set('Authorization', customerAuth))
      .status,
    403,
  );
  assert.equal(
    (await request(app).get('/api/v1/admin/shipping/pincodes').set('Authorization', customerAuth))
      .status,
    403,
  );
  assert.equal(
    (await request(app).get('/api/v1/admin/shipping/rates').set('Authorization', customerAuth))
      .status,
    403,
  );
});

test('Shipping Zone CRUD validates states scope, prevents duplicate codes, and blocks delete when dependencies exist', async () => {
  restoreMocks();
  mockAuthAndAddress();

  // States scope without states array -> 400
  const noStates = await request(app)
    .post('/api/v1/admin/shipping/zones')
    .set('Authorization', adminAuth)
    .send({ name: 'North', code: 'NORTH', scope: 'states', states: [] });
  assert.equal(noStates.status, 400);

  // Duplicate zone code -> 409
  ShippingZone.create = async () => {
    const err = new Error('E11000');
    err.code = 11000;
    throw err;
  };
  const dupRes = await request(app)
    .post('/api/v1/admin/shipping/zones')
    .set('Authorization', adminAuth)
    .send({ name: 'North', code: 'north_in', scope: 'national' });
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.body.code, 'SHIPPING_ZONE_ALREADY_EXISTS');

  // Cannot delete zone with active pincodes/rates
  ShippingZone.findOne = () => ({ lean: async () => ({ _id: zoneId, isDeleted: false }) });
  ShippingPincode.countDocuments = async () => 2;
  ShippingRate.countDocuments = async () => 0;
  const depDel = await request(app)
    .delete(`/api/v1/admin/shipping/zones/${zoneId}`)
    .set('Authorization', adminAuth);
  assert.equal(depDel.status, 400);
  assert.equal(depDel.body.code, 'SHIPPING_ZONE_HAS_DEPENDENCIES');
});

test('Shipping Pincode validation rejects invalid Indian pincodes and bulk-import dry-run reports duplicates/errors', async () => {
  restoreMocks();
  mockAuthAndAddress();

  for (const badPin of ['012345', '12345', '1234567', 'ABC123']) {
    const res = await request(app)
      .post('/api/v1/admin/shipping/pincodes')
      .set('Authorization', adminAuth)
      .send({ pincode: badPin, city: 'X', state: 'Y', shippingZone: zoneId.toString() });
    assert.equal(res.status, 400);
  }

  // Bulk import dry-run with duplicate CSV rows & invalid pincode
  ShippingZone.find = () => ({
    select: () => ({ lean: async () => [{ _id: zoneId, code: 'NORTH_IN' }] }),
  });
  ShippingPincode.find = () => ({
    select: () => ({ lean: async () => [] }),
  });

  let insertCalled = false;
  ShippingPincode.insertMany = async () => {
    insertCalled = true;
    return [];
  };

  const csv = [
    'pincode,city,district,state,shippingZoneCode,isServiceable,codAvailable,isActive',
    '221001,Varanasi,Varanasi,Uttar Pradesh,NORTH_IN,true,true,true',
    '221001,Varanasi,Varanasi,Uttar Pradesh,NORTH_IN,true,true,true',
    '012345,BadCity,,UP,UNKNOWN_ZONE,true,true,true',
  ].join('\n');

  const dryRes = await request(app)
    .post('/api/v1/admin/shipping/pincodes/bulk-import')
    .set('Authorization', adminAuth)
    .send({ dryRun: true, csv });

  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.body.data.dryRun, true);
  assert.equal(dryRes.body.data.summary.totalRows, 3);
  assert.equal(dryRes.body.data.summary.errorCount, 2);
  assert.equal(insertCalled, false);
});

test('Shipping Rate validation rejects invalid delivery days and missing weight_based parameters', async () => {
  restoreMocks();
  mockAuthAndAddress();

  // maxDeliveryDays < minDeliveryDays
  const badDays = await request(app)
    .post('/api/v1/admin/shipping/rates')
    .set('Authorization', adminAuth)
    .send({
      shippingZone: zoneId.toString(),
      name: 'Standard',
      code: 'STD',
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 5000,
      minDeliveryDays: 5,
      maxDeliveryDays: 2,
    });
  assert.equal(badDays.status, 400);

  // weight_based missing baseWeightGrams
  const badWeight = await request(app)
    .post('/api/v1/admin/shipping/rates')
    .set('Authorization', adminAuth)
    .send({
      shippingZone: zoneId.toString(),
      name: 'Weight Standard',
      code: 'W_STD',
      deliveryType: 'standard',
      calculationType: 'weight_based',
      baseCharge: 5000,
      minDeliveryDays: 3,
      maxDeliveryDays: 5,
    });
  assert.equal(badWeight.status, 400);
});

test('calculateWeightBasedShippingCharge computes exact ceiling step rounding', () => {
  const rate = {
    baseCharge: 5000,
    baseWeightGrams: 500,
    additionalWeightStepGrams: 500,
    additionalWeightCharge: 2000,
  };

  assert.equal(calculateWeightBasedShippingCharge({ rate, totalWeightGrams: 400 }), 5000);
  assert.equal(calculateWeightBasedShippingCharge({ rate, totalWeightGrams: 500 }), 5000);
  assert.equal(calculateWeightBasedShippingCharge({ rate, totalWeightGrams: 501 }), 7000);
  assert.equal(calculateWeightBasedShippingCharge({ rate, totalWeightGrams: 1000 }), 7000);
  assert.equal(calculateWeightBasedShippingCharge({ rate, totalWeightGrams: 1001 }), 9000);
});

test('GET /api/v1/shipping/serviceability/:pincode blocks explicitly blocked pincodes and filters public fields', async () => {
  restoreMocks();
  mockSettings();

  // 1. Blocked pincode never falls back to national zone
  ShippingPincode.findOne = () => ({
    lean: async () => ({
      pincode: '221009',
      isServiceable: false,
      isActive: true,
      shippingZone: zoneId,
    }),
  });
  ShippingZone.findOne = () => ({
    sort: () => ({ lean: async () => ({ _id: zoneId, scope: 'national' }) }),
  });

  const blockedRes = await request(app).get('/api/v1/shipping/serviceability/221009');
  assert.equal(blockedRes.status, 200);
  assert.equal(blockedRes.body.data.serviceable, false);
  assert.equal(blockedRes.body.data.effectiveCodAvailable, false);
  assert.deepEqual(blockedRes.body.data.availableDeliveryMethods, []);

  // 2. Serviceable pincode returns allowlisted fields only (no internal IDs)
  ShippingPincode.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      pincode: '221001',
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      shippingZone: zoneId,
    }),
  });
  ShippingZone.findOne = () => ({
    lean: async () => ({ _id: zoneId, isActive: true, isDeleted: false }),
  });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Standard',
          code: 'STD',
          deliveryType: 'standard',
          calculationType: 'flat',
          baseCharge: 7900,
          freeShippingEligible: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
          codAvailable: true,
        },
      ],
    }),
  });

  const okRes = await request(app).get('/api/v1/shipping/serviceability/221001');
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.data.serviceable, true);
  assert.equal(okRes.body.data.effectiveCodAvailable, true);
  assert.equal(okRes.body.data.availableDeliveryMethods[0]._id, undefined);
  assert.equal(okRes.body.data.availableDeliveryMethods[0].id, undefined);
});

test('POST /api/v1/shipping/quote enforces address ownership, cart validity, coupon-adjusted free shipping, COD rules, and missing weight handling', async () => {
  restoreMocks();
  mockSettings({
    shipping: {
      standardShippingCharge: 7900,
      freeShippingEnabled: true,
      freeShippingThreshold: 150000,
    },
    payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4900 },
  });

  // 1. Cross-user address rejected
  mockAuthAndAddress({ addressExists: false });
  const crossRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString() });
  assert.equal(crossRes.status, 404);
  assert.equal(crossRes.body.code, 'ADDRESS_NOT_FOUND');

  // 2. Client pricing manipulation rejected by .strict()
  mockAuthAndAddress({ addressExists: true });
  const tamperRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString(), shippingCharge: 0 });
  assert.equal(tamperRes.status, 400);

  // 3. Coupon-adjusted free shipping & missing weight handling
  // Cart subtotal = 160000, coupon = 20000 -> eligible = 140000 (< 150000 threshold -> NOT free!)
  mockCartAndProducts({ subtotalPaise: 160000, quantity: 1, weightGrams: null });
  Coupon.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      name: 'Save 200',
      code: 'SAVE200',
      type: 'flat',
      value: 20000,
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
  ShippingPincode.findOne = () => ({
    lean: async () => ({
      pincode: '221001',
      isServiceable: true,
      codAvailable: true,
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
          _id: new mongoose.Types.ObjectId(),
          name: 'Standard Flat',
          code: 'STD_FLAT',
          deliveryType: 'standard',
          calculationType: 'flat',
          baseCharge: 7900,
          freeShippingEligible: true,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Weight Express',
          code: 'W_EXP',
          deliveryType: 'express',
          calculationType: 'weight_based',
          baseCharge: 12000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 3000,
          freeShippingEligible: false,
          codAvailable: false,
          minDeliveryDays: 1,
          maxDeliveryDays: 2,
        },
      ],
    }),
  });

  const quoteRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString(), couponCode: 'SAVE200' });

  assert.equal(quoteRes.status, 200);
  const q = quoteRes.body.data;
  assert.equal(q.pricing.merchandiseSubtotal, 160000);
  assert.equal(q.pricing.couponDiscount, 20000);
  assert.equal(q.pricing.eligibleMerchandiseSubtotal, 140000);

  // Flat standard is eligible, not free (140000 < 150000), COD available with codExtraCharge=4900
  const flatMethod = q.methods.find((m) => m.code === 'STD_FLAT');
  assert.equal(flatMethod.eligible, true);
  assert.equal(flatMethod.freeShippingApplied, false);
  assert.equal(flatMethod.shippingCharge, 7900);
  assert.equal(flatMethod.paymentOptions.codAvailable, true);
  assert.equal(flatMethod.paymentOptions.codExtraCharge, 4900);

  // Weight-based method is safely marked ineligible due to missing catalog weight
  const weightMethod = q.methods.find((m) => m.code === 'W_EXP');
  assert.equal(weightMethod.eligible, false);
  assert.equal(weightMethod.unavailableReason, 'PRODUCT_WEIGHT_MISSING');
});

test('C3.6.1: Product & variant shipping attribute validation, weight priority, multi-item calculation, max weight, and safety audit', async () => {
  restoreMocks();
  mockAuthAndAddress({ addressExists: true, pincode: '221001', state: 'Delhi' });
  const { createProductRequestSchema, updateProductRequestSchema } =
    await import('../../src/validators/product-schema.js');

  // 1. Valid optional product & variant shipping attributes
  const validProd = createProductRequestSchema.safeParse({
    body: {
      title: 'Kurta',
      description: 'Cotton Kurta',
      category: zoneId.toString(),
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
      basePrice: 100000,
      hsnCode: '6205',
      weightGrams: 400,
      lengthCm: 30,
      widthCm: 25,
      heightCm: 4.5,
      variants: [
        {
          color: 'White',
          size: 'M',
          sku: 'KRT-M-WHT',
          stock: 5,
          weightGrams: 420,
          lengthCm: 31,
        },
      ],
    },
    params: {},
    query: {},
  });
  assert.equal(validProd.success, true);

  // 2. Reject zero, negative, float weightGrams and invalid dimensions
  for (const badWeight of [0, -100, 12.5, 200000]) {
    const bad = createProductRequestSchema.safeParse({
      body: {
        title: 'Kurta',
        description: 'Cotton Kurta',
        category: zoneId.toString(),
        gender: 'men',
        fabric: 'Cotton',
        fit: 'regular',
        imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
        basePrice: 100000,
        hsnCode: '6205',
        weightGrams: badWeight,
        variants: [{ color: 'White', size: 'M', sku: 'KRT-M-WHT', stock: 5 }],
      },
      params: {},
      query: {},
    });
    assert.equal(bad.success, false);
  }

  for (const badDim of [0, -5, 600]) {
    const bad = updateProductRequestSchema.safeParse({
      body: { version: 0, lengthCm: badDim },
      params: { id: zoneId.toString() },
      query: {},
    });
    assert.equal(bad.success, false);
  }

  // 3. Multi-item cart: Variant override (600g * 2 = 1200g) + Parent fallback (300g * 1 = 300g) = 1500g
  const p1 = new mongoose.Types.ObjectId();
  const p2 = new mongoose.Types.ObjectId();
  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        { _id: new mongoose.Types.ObjectId(), product: p1, variantSku: 'SKU-1', quantity: 2 },
        { _id: new mongoose.Types.ObjectId(), product: p2, variantSku: 'SKU-2', quantity: 1 },
      ],
    }),
  });
  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: p1,
          weightGrams: 500,
          variants: [{ sku: 'SKU-1', weightGrams: 600 }],
        },
        {
          _id: p2,
          weightGrams: 300,
          variants: [{ sku: 'SKU-2', weightGrams: null }],
        },
      ],
    }),
    lean: async () => [
      {
        _id: p1,
        title: 'P1',
        slug: 'p1',
        basePrice: 50000,
        discountPrice: 50000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-1', size: 'M', color: 'Red', stock: 10 }],
      },
      {
        _id: p2,
        title: 'P2',
        slug: 'p2',
        basePrice: 60000,
        discountPrice: 60000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-2', size: 'L', color: 'Blue', stock: 10 }],
      },
    ],
  });

  // Subtotal = 2*50000 + 60000 = 160000 (>= 150000 free threshold)
  mockSettings({
    order: { acceptOrders: true },
    payment: { codEnabled: false, onlinePaymentEnabled: true, codExtraCharge: 4900 },
    shipping: {
      standardShippingCharge: 7900,
      freeShippingEnabled: true,
      freeShippingThreshold: 150000,
    },
  });

  // Unknown pincode '221001' with unverified address.state 'Delhi' must NOT match state zone; uses national fallback
  ShippingPincode.findOne = () => ({ lean: async () => null });
  ShippingZone.findOne = () => ({
    sort: () => ({
      lean: async () => ({ _id: zoneId, code: 'NAT', name: 'National', scope: 'national' }),
    }),
  });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Weight Standard',
          code: 'W_STD',
          deliveryType: 'standard',
          calculationType: 'weight_based',
          baseCharge: 5000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 2000,
          maxSupportedWeightGrams: 2000,
          freeShippingEligible: true,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Light Parcel',
          code: 'LIGHT_1KG',
          deliveryType: 'express',
          calculationType: 'weight_based',
          baseCharge: 9000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 3000,
          maxSupportedWeightGrams: 1000, // 1500g > 1000g -> MAX_WEIGHT_EXCEEDED
          freeShippingEligible: true,
          codAvailable: false,
          minDeliveryDays: 1,
          maxDeliveryDays: 2,
        },
      ],
    }),
  });

  const quoteRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString() });

  assert.equal(quoteRes.status, 200);
  const q = quoteRes.body.data;
  assert.equal(q.zone.matchSource, 'national');
  assert.equal(q.totalWeightGrams, 1500);

  const wStd = q.methods.find((m) => m.code === 'W_STD');
  assert.equal(wStd.eligible, true);
  // 5000 + ceil((1500-500)/500)*2000 = 5000 + 4000 = 9000 base, waived by free shipping -> 0
  assert.equal(wStd.baseShippingCharge, 9000);
  assert.equal(wStd.freeShippingApplied, true);
  assert.equal(wStd.shippingCharge, 0);

  const light = q.methods.find((m) => m.code === 'LIGHT_1KG');
  assert.equal(light.eligible, false);
  assert.equal(light.unavailableReason, 'MAX_WEIGHT_EXCEEDED');

  // 4. Maintenance mode disables method eligibility
  mockSettings({ availability: { maintenanceMode: true, maintenanceMessage: 'Maintenance' } });
  const maintRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString() });
  assert.equal(maintRes.status, 200);
  assert.equal(maintRes.body.data.availability.maintenanceMode, true);
  assert.equal(maintRes.body.data.methods[0].eligible, false);
  assert.equal(maintRes.body.data.methods[0].unavailableReason, 'STORE_IN_MAINTENANCE');

  // 5. Public serviceability returns serviceable: false during maintenance
  const svcMaint = await request(app).get('/api/v1/shipping/serviceability/221001');
  assert.equal(svcMaint.status, 200);
  assert.equal(svcMaint.body.data.serviceable, false);
});

test('C3.6.1: Product & variant shipping attribute validation, weight priority, multi-item calculation, max weight, and safety audit', async () => {
  restoreMocks();
  mockAuthAndAddress({ addressExists: true, pincode: '221001', state: 'Delhi' });
  const { createProductRequestSchema, updateProductRequestSchema } =
    await import('../../src/validators/product-schema.js');

  // 1. Valid optional product & variant shipping attributes
  const validProd = createProductRequestSchema.safeParse({
    body: {
      title: 'Kurta',
      description: 'Cotton Kurta',
      category: zoneId.toString(),
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
      basePrice: 100000,
      hsnCode: '6205',
      weightGrams: 400,
      lengthCm: 30,
      widthCm: 25,
      heightCm: 4.5,
      variants: [
        {
          color: 'White',
          size: 'M',
          sku: 'KRT-M-WHT',
          stock: 5,
          weightGrams: 420,
          lengthCm: 31,
        },
      ],
    },
    params: {},
    query: {},
  });
  assert.equal(validProd.success, true);

  // 2. Reject zero, negative, float weightGrams and invalid dimensions
  for (const badWeight of [0, -100, 12.5, 200000]) {
    const bad = createProductRequestSchema.safeParse({
      body: {
        title: 'Kurta',
        description: 'Cotton Kurta',
        category: zoneId.toString(),
        gender: 'men',
        fabric: 'Cotton',
        fit: 'regular',
        imageKeys: ['products/prod-img-11111111-1111-1111-1111-111111111111-large.webp'],
        basePrice: 100000,
        hsnCode: '6205',
        weightGrams: badWeight,
        variants: [{ color: 'White', size: 'M', sku: 'KRT-M-WHT', stock: 5 }],
      },
      params: {},
      query: {},
    });
    assert.equal(bad.success, false);
  }

  for (const badDim of [0, -5, 600]) {
    const bad = updateProductRequestSchema.safeParse({
      body: { version: 0, lengthCm: badDim },
      params: { id: zoneId.toString() },
      query: {},
    });
    assert.equal(bad.success, false);
  }

  // 3. Multi-item cart: Variant override (600g * 2 = 1200g) + Parent fallback (300g * 1 = 300g) = 1500g
  const p1 = new mongoose.Types.ObjectId();
  const p2 = new mongoose.Types.ObjectId();
  Cart.findOne = () => ({
    lean: async () => ({
      user: customerId,
      items: [
        { _id: new mongoose.Types.ObjectId(), product: p1, variantSku: 'SKU-1', quantity: 2 },
        { _id: new mongoose.Types.ObjectId(), product: p2, variantSku: 'SKU-2', quantity: 1 },
      ],
    }),
  });
  Product.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: p1,
          weightGrams: 500,
          variants: [{ sku: 'SKU-1', weightGrams: 600 }],
        },
        {
          _id: p2,
          weightGrams: 300,
          variants: [{ sku: 'SKU-2', weightGrams: null }],
        },
      ],
    }),
    lean: async () => [
      {
        _id: p1,
        title: 'P1',
        slug: 'p1',
        basePrice: 50000,
        discountPrice: 50000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-1', size: 'M', color: 'Red', stock: 10 }],
      },
      {
        _id: p2,
        title: 'P2',
        slug: 'p2',
        basePrice: 60000,
        discountPrice: 60000,
        isActive: true,
        isDeleted: false,
        imageKeys: [],
        variants: [{ sku: 'SKU-2', size: 'L', color: 'Blue', stock: 10 }],
      },
    ],
  });

  // Subtotal = 2*50000 + 60000 = 160000 (>= 150000 free threshold)
  mockSettings({
    order: { acceptOrders: true },
    payment: { codEnabled: false, onlinePaymentEnabled: true, codExtraCharge: 4900 },
    shipping: {
      standardShippingCharge: 7900,
      freeShippingEnabled: true,
      freeShippingThreshold: 150000,
    },
  });

  // Unknown pincode '221001' with unverified address.state 'Delhi' must NOT match state zone; uses national fallback
  ShippingPincode.findOne = () => ({ lean: async () => null });
  ShippingZone.findOne = () => ({
    sort: () => ({
      lean: async () => ({ _id: zoneId, code: 'NAT', name: 'National', scope: 'national' }),
    }),
  });
  ShippingRate.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Weight Standard',
          code: 'W_STD',
          deliveryType: 'standard',
          calculationType: 'weight_based',
          baseCharge: 5000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 2000,
          maxSupportedWeightGrams: 2000,
          freeShippingEligible: true,
          codAvailable: true,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
        },
        {
          _id: new mongoose.Types.ObjectId(),
          name: 'Light Parcel',
          code: 'LIGHT_1KG',
          deliveryType: 'express',
          calculationType: 'weight_based',
          baseCharge: 9000,
          baseWeightGrams: 500,
          additionalWeightStepGrams: 500,
          additionalWeightCharge: 3000,
          maxSupportedWeightGrams: 1000, // 1500g > 1000g -> MAX_WEIGHT_EXCEEDED
          freeShippingEligible: true,
          codAvailable: false,
          minDeliveryDays: 1,
          maxDeliveryDays: 2,
        },
      ],
    }),
  });

  const quoteRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString() });

  assert.equal(quoteRes.status, 200);
  const q = quoteRes.body.data;
  assert.equal(q.zone.matchSource, 'national');
  assert.equal(q.totalWeightGrams, 1500);

  const wStd = q.methods.find((m) => m.code === 'W_STD');
  assert.equal(wStd.eligible, true);
  // 5000 + ceil((1500-500)/500)*2000 = 5000 + 4000 = 9000 base, waived by free shipping -> 0
  assert.equal(wStd.baseShippingCharge, 9000);
  assert.equal(wStd.freeShippingApplied, true);
  assert.equal(wStd.shippingCharge, 0);

  const light = q.methods.find((m) => m.code === 'LIGHT_1KG');
  assert.equal(light.eligible, false);
  assert.equal(light.unavailableReason, 'MAX_WEIGHT_EXCEEDED');

  // 4. Maintenance mode disables method eligibility
  mockSettings({ availability: { maintenanceMode: true, maintenanceMessage: 'Maintenance' } });
  const maintRes = await request(app)
    .post('/api/v1/shipping/quote')
    .set('Authorization', customerAuth)
    .send({ addressId: addressId.toString() });
  assert.equal(maintRes.status, 200);
  assert.equal(maintRes.body.data.availability.maintenanceMode, true);
  assert.equal(maintRes.body.data.methods[0].eligible, false);
  assert.equal(maintRes.body.data.methods[0].unavailableReason, 'STORE_IN_MAINTENANCE');

  // 5. Public serviceability returns serviceable: false during maintenance
  const svcMaint = await request(app).get('/api/v1/shipping/serviceability/221001');
  assert.equal(svcMaint.status, 200);
  assert.equal(svcMaint.body.data.serviceable, false);
});
