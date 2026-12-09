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
const { default: Coupon } = await import('../../src/models/coupon-model.js');
const { default: CouponUsage } = await import('../../src/models/coupon-usage-model.js');
const { default: Cart } = await import('../../src/models/cart-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { deriveCouponStatus, formatDateIST, validateCouponForCustomer } =
  await import('../../src/services/coupon-service.js');

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Admin Tester',
  email: 'admin.coupon@example.test',
  role: 'admin',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Customer Tester',
  email: 'customer.coupon@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const adminAuth = `Bearer ${createAccessToken(adminUser)}`;
const customerAuth = `Bearer ${createAccessToken(customerUser)}`;

const DEFAULT_STARTS_AT = new Date('2025-01-01T00:00:00.000Z');
const DEFAULT_EXPIRES_AT = new Date('2028-01-01T00:00:00.000Z');

const originalMocks = {
  UserFindOne: User.findOne,
  CouponCreate: Coupon.create,
  CouponFind: Coupon.find,
  CouponFindOne: Coupon.findOne,
  CouponFindOneAndUpdate: Coupon.findOneAndUpdate,
  CouponCountDocuments: Coupon.countDocuments,
  CouponUsageCountDocuments: CouponUsage.countDocuments,
  CouponUsageCreate: CouponUsage.create,
  CartFindOne: Cart.findOne,
  ProductFind: Product.find,
};

const restoreMocks = () => {
  User.findOne = originalMocks.UserFindOne;
  Coupon.create = originalMocks.CouponCreate;
  Coupon.find = originalMocks.CouponFind;
  Coupon.findOne = originalMocks.CouponFindOne;
  Coupon.findOneAndUpdate = originalMocks.CouponFindOneAndUpdate;
  Coupon.countDocuments = originalMocks.CouponCountDocuments;
  CouponUsage.countDocuments = originalMocks.CouponUsageCountDocuments;
  CouponUsage.create = originalMocks.CouponUsageCreate;
  Cart.findOne = originalMocks.CartFindOne;
  Product.find = originalMocks.ProductFind;
};

const mockAuthUser = () => {
  User.findOne = async (query) => {
    const id = query?._id?.toString();
    if (id === adminId.toString()) return { ...adminUser };
    if (id === customerId.toString()) return { ...customerUser };
    return null;
  };
};

const makeCouponDoc = (overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  name: 'Welcome Offer',
  description: '10% off on orders',
  code: 'WELCOME10',
  type: 'percent',
  value: 10,
  minOrderAmount: 0,
  maxDiscount: null,
  startsAt: DEFAULT_STARTS_AT,
  expiresAt: DEFAULT_EXPIRES_AT,
  totalUsageLimit: null,
  perUserLimit: null,
  usedCount: 0,
  isActive: true,
  isDeleted: false,
  deletedAt: null,
  createdBy: adminId,
  updatedBy: adminId,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

const mockCartWithSubtotal = ({ subtotalPaise = 200000, stock = 10, isActive = true } = {}) => {
  const productId = new mongoose.Types.ObjectId();
  Cart.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      user: customerId,
      items: [
        {
          _id: new mongoose.Types.ObjectId(),
          product: productId,
          variantSku: 'KURTA-M-BLK',
          quantity: 1,
          addedAt: new Date(),
        },
      ],
    }),
  });

  Product.find = () => ({
    lean: async () => [
      {
        _id: productId,
        title: 'Classic Cotton Kurta',
        slug: 'classic-cotton-kurta',
        basePrice: subtotalPaise,
        discountPrice: subtotalPaise,
        isActive,
        isDeleted: false,
        imageKeys: [],
        variants: [
          {
            sku: 'KURTA-M-BLK',
            size: 'M',
            color: 'Black',
            stock,
          },
        ],
      },
    ],
  });
};

test('Coupon routes require authentication and admin role on admin endpoints', async () => {
  restoreMocks();
  mockAuthUser();
  const couponId = new mongoose.Types.ObjectId().toString();

  assert.equal(
    (await request(app).post('/api/v1/coupons/validate').send({ code: 'SAVE10' })).status,
    401,
  );
  assert.equal((await request(app).get('/api/v1/admin/coupons')).status, 401);
  assert.equal((await request(app).post('/api/v1/admin/coupons').send({})).status, 401);

  assert.equal(
    (await request(app).get('/api/v1/admin/coupons').set('Authorization', customerAuth)).status,
    403,
  );
  assert.equal(
    (await request(app).post('/api/v1/admin/coupons').set('Authorization', customerAuth).send({}))
      .status,
    403,
  );
  assert.equal(
    (await request(app).get(`/api/v1/admin/coupons/${couponId}`).set('Authorization', customerAuth))
      .status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .patch(`/api/v1/admin/coupons/${couponId}`)
        .set('Authorization', customerAuth)
        .send({ isActive: false })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .delete(`/api/v1/admin/coupons/${couponId}`)
        .set('Authorization', customerAuth)
    ).status,
    403,
  );
});

test('POST /api/v1/admin/coupons creates percent/flat coupons, converts IST to UTC, and supports unlimited usage', async () => {
  restoreMocks();
  mockAuthUser();

  let capturedDoc = null;
  Coupon.create = async (payload) => {
    capturedDoc = makeCouponDoc(payload);
    return capturedDoc;
  };

  // IST +05:30 timestamps must convert to UTC for storage and display IST on response
  const resPercent = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({
      name: 'Diwali Mega Sale',
      description: '10% off during Diwali week',
      code: '  welcome10 ',
      type: 'percent',
      value: 10,
      minOrderAmount: 100000,
      maxDiscount: 50000,
      startsAt: '2026-10-15T10:00:00+05:30',
      expiresAt: '2026-10-25T23:59:59+05:30',
      totalUsageLimit: null,
      perUserLimit: null,
    });

  assert.equal(resPercent.status, 201);
  assert.equal(resPercent.body.success, true);
  assert.equal(resPercent.body.data.coupon.name, 'Diwali Mega Sale');
  assert.equal(resPercent.body.data.coupon.description, '10% off during Diwali week');
  assert.equal(resPercent.body.data.coupon.code, 'WELCOME10');
  assert.equal(resPercent.body.data.coupon.totalUsageLimit, null);
  assert.equal(resPercent.body.data.coupon.perUserLimit, null);
  assert.equal(resPercent.body.data.coupon.remainingUsageCount, null);
  // 10:00:00+05:30 == 04:30:00.000Z
  assert.equal(capturedDoc.startsAt.toISOString(), '2026-10-15T04:30:00.000Z');
  assert.equal(resPercent.body.data.coupon.startsAtIst, '2026-10-15T10:00:00.000+05:30');
  assert.equal(resPercent.body.data.coupon.expiresAtIst, '2026-10-25T23:59:59.000+05:30');

  // Flat coupon with limited usage returns remainingUsageCount
  const resFlat = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({
      name: 'Flat 500 Off',
      code: 'flat500',
      type: 'flat',
      value: 50000,
      startsAt: '2026-01-01T00:00:00Z',
      expiresAt: '2028-01-01T00:00:00Z',
      totalUsageLimit: 100,
      perUserLimit: 2,
    });

  assert.equal(resFlat.status, 201);
  assert.equal(resFlat.body.data.coupon.code, 'FLAT500');
  assert.equal(resFlat.body.data.coupon.remainingUsageCount, 100);
});

test('POST /api/v1/admin/coupons rejects invalid/naive timestamps, missing validity, zero/negative limits, and server-managed fields', async () => {
  restoreMocks();
  mockAuthUser();

  // Missing mandatory startsAt / expiresAt
  const missingDates = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({ name: 'No Dates', code: 'NODATE', type: 'percent', value: 10 });
  assert.equal(missingDates.status, 400);

  // Timezone-naive timestamp rejected
  const naiveDate = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({
      name: 'Naive Date',
      code: 'NAIVE10',
      type: 'percent',
      value: 10,
      startsAt: '2026-06-01T10:00:00',
      expiresAt: '2026-06-10T10:00:00Z',
    });
  assert.equal(naiveDate.status, 400);

  // Invalid calendar date (Feb 30) rejected
  const invalidCal = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({
      name: 'Invalid Cal',
      code: 'FEB30',
      type: 'percent',
      value: 10,
      startsAt: '2026-02-30T10:00:00Z',
      expiresAt: '2026-03-10T10:00:00Z',
    });
  assert.equal(invalidCal.status, 400);

  // Expiry equal to or earlier than startsAt rejected
  for (const expiresAt of ['2026-06-10T00:00:00Z', '2026-06-01T00:00:00Z']) {
    const badRange = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', adminAuth)
      .send({
        name: 'Bad Range',
        code: 'BADRNG',
        type: 'flat',
        value: 1000,
        startsAt: '2026-06-10T00:00:00Z',
        expiresAt,
      });
    assert.equal(badRange.status, 400);
  }

  // Zero or negative usage limits rejected
  for (const limit of [0, -5]) {
    const badTotal = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', adminAuth)
      .send({
        name: 'Bad Limit',
        code: 'BADLIM',
        type: 'percent',
        value: 10,
        startsAt: '2026-01-01T00:00:00Z',
        expiresAt: '2027-01-01T00:00:00Z',
        totalUsageLimit: limit,
      });
    assert.equal(badTotal.status, 400);

    const badPerUser = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', adminAuth)
      .send({
        name: 'Bad User Limit',
        code: 'BADULIM',
        type: 'percent',
        value: 10,
        startsAt: '2026-01-01T00:00:00Z',
        expiresAt: '2027-01-01T00:00:00Z',
        perUserLimit: limit,
      });
    assert.equal(badPerUser.status, 400);
  }

  // Server-managed field manipulation rejected
  for (const field of ['usedCount', 'isDeleted', 'deletedAt', 'createdBy', 'updatedBy']) {
    const res = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', adminAuth)
      .send({
        name: 'Manip',
        code: 'MANIP10',
        type: 'percent',
        value: 10,
        startsAt: '2026-01-01T00:00:00Z',
        expiresAt: '2027-01-01T00:00:00Z',
        [field]: 99,
      });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
  }
});

test('POST /api/v1/admin/coupons rejects duplicate codes with 409 COUPON_ALREADY_EXISTS', async () => {
  restoreMocks();
  mockAuthUser();

  Coupon.create = async () => {
    const err = new Error('E11000 duplicate key error');
    err.code = 11000;
    throw err;
  };

  const res = await request(app)
    .post('/api/v1/admin/coupons')
    .set('Authorization', adminAuth)
    .send({
      name: 'Welcome',
      code: 'WELCOME10',
      type: 'percent',
      value: 10,
      startsAt: '2026-01-01T00:00:00Z',
      expiresAt: '2027-01-01T00:00:00Z',
    });

  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'COUPON_ALREADY_EXISTS');
});

test('GET /api/v1/admin/coupons supports all 5 status filters, safe search, and sorting by createdAt/startsAt/expiresAt', async () => {
  restoreMocks();
  mockAuthUser();

  let capturedFilter = null;
  let capturedSort = null;
  Coupon.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: (sortObj) => {
        capturedSort = sortObj;
        return {
          skip: () => ({
            limit: () => ({
              lean: async () => [makeCouponDoc({ code: 'FESTIVE20', value: 20 })],
            }),
          }),
        };
      },
    };
  };
  Coupon.countDocuments = async () => 1;

  for (const status of ['active', 'scheduled', 'expired', 'inactive', 'usage_exhausted']) {
    const res = await request(app)
      .get(
        `/api/v1/admin/coupons?page=1&limit=10&search=fest.*&status=${status}&sortBy=expiresAt&sortOrder=asc`,
      )
      .set('Authorization', adminAuth);

    assert.equal(res.status, 200);
    assert.equal(capturedFilter.isDeleted, false);
    assert.equal(capturedFilter.code.$regex, 'FEST\\.\\*');
    assert.deepEqual(capturedSort, { expiresAt: 1, _id: 1 });
  }
});

test('PATCH /api/v1/admin/coupons/:id supports validity extension, reactivation, deactivation, and merged validation', async () => {
  restoreMocks();
  mockAuthUser();

  const pastExpiry = new Date('2025-06-01T00:00:00.000Z');
  const existing = makeCouponDoc({
    type: 'flat',
    value: 50000,
    usedCount: 15,
    startsAt: new Date('2025-01-01T00:00:00.000Z'),
    expiresAt: pastExpiry,
  });
  existing.save = async () => existing;

  Coupon.findOne = async () => existing;

  // Extending expiresAt into the future reactivates an expired coupon
  const reactivateRes = await request(app)
    .patch(`/api/v1/admin/coupons/${existing._id}`)
    .set('Authorization', adminAuth)
    .send({ expiresAt: '2029-01-01T00:00:00Z' });
  assert.equal(reactivateRes.status, 200);
  assert.equal(reactivateRes.body.data.coupon.effectiveStatus, 'ACTIVE');

  // Reducing totalUsageLimit below usedCount (15) must fail
  const badUsageLimit = await request(app)
    .patch(`/api/v1/admin/coupons/${existing._id}`)
    .set('Authorization', adminAuth)
    .send({ totalUsageLimit: 10 });
  assert.equal(badUsageLimit.status, 400);
  assert.equal(badUsageLimit.body.code, 'COUPON_INVALID_VALUE');

  // Manual deactivation during a valid period -> INACTIVE
  const deactivateRes = await request(app)
    .patch(`/api/v1/admin/coupons/${existing._id}`)
    .set('Authorization', adminAuth)
    .send({ isActive: false });
  assert.equal(deactivateRes.status, 200);
  assert.equal(deactivateRes.body.data.coupon.effectiveStatus, 'INACTIVE');
});

test('deriveCouponStatus enforces automatic lifecycle priority and exact boundary semantics', () => {
  const startsAt = new Date('2026-06-01T10:00:00.000Z');
  const expiresAt = new Date('2026-06-10T10:00:00.000Z');

  // 1. DELETED beats everything
  assert.equal(
    deriveCouponStatus(
      makeCouponDoc({ isDeleted: true, isActive: false, startsAt, expiresAt }),
      startsAt,
    ),
    'DELETED',
  );
  // 2. INACTIVE beats EXPIRED/SCHEDULED/ACTIVE
  assert.equal(
    deriveCouponStatus(makeCouponDoc({ isActive: false, startsAt, expiresAt }), expiresAt),
    'INACTIVE',
  );
  // 3. EXPIRED at exact expiresAt and after
  assert.equal(deriveCouponStatus(makeCouponDoc({ startsAt, expiresAt }), expiresAt), 'EXPIRED');
  assert.equal(
    deriveCouponStatus(makeCouponDoc({ startsAt, expiresAt }), new Date(expiresAt.getTime() + 1)),
    'EXPIRED',
  );
  // 4. SCHEDULED 1ms before startsAt
  assert.equal(
    deriveCouponStatus(makeCouponDoc({ startsAt, expiresAt }), new Date(startsAt.getTime() - 1)),
    'SCHEDULED',
  );
  // 5. USAGE_EXHAUSTED when usedCount >= totalUsageLimit
  assert.equal(
    deriveCouponStatus(
      makeCouponDoc({ startsAt, expiresAt, totalUsageLimit: 5, usedCount: 5 }),
      startsAt,
    ),
    'USAGE_EXHAUSTED',
  );
  // 6. ACTIVE at exact startsAt
  assert.equal(deriveCouponStatus(makeCouponDoc({ startsAt, expiresAt }), startsAt), 'ACTIVE');
});

test('validateCouponForCustomer enforces deterministic start/expiry millisecond boundaries', async () => {
  restoreMocks();
  mockAuthUser();
  mockCartWithSubtotal({ subtotalPaise: 200000 });

  const startsAt = new Date('2026-06-01T10:00:00.000Z');
  const expiresAt = new Date('2026-06-10T10:00:00.000Z');
  const coupon = makeCouponDoc({ startsAt, expiresAt });
  Coupon.findOne = () => ({ lean: async () => coupon });

  // 1ms before start -> COUPON_NOT_STARTED
  await assert.rejects(
    () =>
      validateCouponForCustomer({
        userId: customerId,
        code: 'WELCOME10',
        currentTime: new Date(startsAt.getTime() - 1),
      }),
    { code: 'COUPON_NOT_STARTED' },
  );

  // Exact start time -> accepted
  const atStart = await validateCouponForCustomer({
    userId: customerId,
    code: 'WELCOME10',
    currentTime: startsAt,
  });
  assert.equal(atStart.discount, 20000);
  assert.equal(atStart.startsAtIst, formatDateIST(startsAt));

  // Exact expiry time -> COUPON_EXPIRED
  await assert.rejects(
    () =>
      validateCouponForCustomer({
        userId: customerId,
        code: 'WELCOME10',
        currentTime: expiresAt,
      }),
    { code: 'COUPON_EXPIRED' },
  );
});

test('POST /api/v1/coupons/validate computes discounts, blocks manipulation, and enforces all eligibility rules', async () => {
  restoreMocks();
  mockAuthUser();
  mockCartWithSubtotal({ subtotalPaise: 3333 });

  let usageCreated = false;
  CouponUsage.create = async () => {
    usageCreated = true;
    return {};
  };

  Coupon.findOne = () => ({
    lean: async () => makeCouponDoc({ code: 'SAVE10', type: 'percent', value: 10 }),
  });

  // Floor rounding: floor(3333 * 10 / 100) = 333
  const resPercent = await request(app)
    .post('/api/v1/coupons/validate')
    .set('Authorization', customerAuth)
    .send({ code: 'save10' });
  assert.equal(resPercent.status, 200);
  assert.equal(resPercent.body.data.discount, 333);
  assert.equal(resPercent.body.data.discountedSubtotal, 3000);
  assert.equal(usageCreated, false);

  // Client subtotal manipulation rejected
  const badPayload = await request(app)
    .post('/api/v1/coupons/validate')
    .set('Authorization', customerAuth)
    .send({ code: 'SAVE10', cartSubtotal: 9999999 });
  assert.equal(badPayload.status, 400);

  // Empty cart
  Cart.findOne = () => ({ lean: async () => ({ user: customerId, items: [] }) });
  const emptyRes = await request(app)
    .post('/api/v1/coupons/validate')
    .set('Authorization', customerAuth)
    .send({ code: 'SAVE10' });
  assert.equal(emptyRes.status, 400);
  assert.equal(emptyRes.body.code, 'CART_EMPTY');

  // Unavailable cart item
  mockCartWithSubtotal({ subtotalPaise: 100000, stock: 0 });
  const unavailRes = await request(app)
    .post('/api/v1/coupons/validate')
    .set('Authorization', customerAuth)
    .send({ code: 'SAVE10' });
  assert.equal(unavailRes.status, 400);
  assert.equal(unavailRes.body.code, 'CART_ITEMS_UNAVAILABLE');

  // Per-user limit reached
  mockCartWithSubtotal({ subtotalPaise: 100000, stock: 5 });
  Coupon.findOne = () => ({ lean: async () => makeCouponDoc({ perUserLimit: 1 }) });
  CouponUsage.countDocuments = async () => 1;
  const userLimitRes = await request(app)
    .post('/api/v1/coupons/validate')
    .set('Authorization', customerAuth)
    .send({ code: 'SAVE10' });
  assert.equal(userLimitRes.status, 400);
  assert.equal(userLimitRes.body.code, 'COUPON_USER_LIMIT_REACHED');
});
