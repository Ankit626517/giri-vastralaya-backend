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
const { default: StoreSettings } = await import('../../src/models/store-settings-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { DEFAULT_STORE_SETTINGS, STORE_SETTINGS_SINGLETON_KEY } =
  await import('../../src/constants/store-settings-constants.js');
const storeSettingsService = await import('../../src/services/store-settings-service.js');

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Admin Tester',
  email: 'admin.settings@example.test',
  role: 'admin',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Customer Tester',
  email: 'customer.settings@example.test',
  role: 'user',
  emailVerified: true,
  isDeleted: false,
  blocked: false,
};

const adminAuth = `Bearer ${createAccessToken(adminUser)}`;
const customerAuth = `Bearer ${createAccessToken(customerUser)}`;

const originalMocks = {
  UserFindOne: User.findOne,
  StoreSettingsFindOne: StoreSettings.findOne,
  StoreSettingsFindOneAndUpdate: StoreSettings.findOneAndUpdate,
};

const restoreMocks = () => {
  User.findOne = originalMocks.UserFindOne;
  StoreSettings.findOne = originalMocks.StoreSettingsFindOne;
  StoreSettings.findOneAndUpdate = originalMocks.StoreSettingsFindOneAndUpdate;
};

const mockAuthUser = () => {
  User.findOne = async (query) => {
    const id = query?._id?.toString();
    if (id === adminId.toString()) return { ...adminUser };
    if (id === customerId.toString()) return { ...customerUser };
    return null;
  };
};

const makeSettingsDoc = (overrides = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  singletonKey: STORE_SETTINGS_SINGLETON_KEY,
  ...structuredClone(DEFAULT_STORE_SETTINGS),
  __v: 0,
  updatedBy: adminId,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

test('Admin store settings routes require authentication and admin role, and reject DELETE', async () => {
  restoreMocks();
  mockAuthUser();

  assert.equal((await request(app).get('/api/v1/admin/store-settings')).status, 401);
  assert.equal((await request(app).patch('/api/v1/admin/store-settings').send({})).status, 401);

  assert.equal(
    (await request(app).get('/api/v1/admin/store-settings').set('Authorization', customerAuth))
      .status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .patch('/api/v1/admin/store-settings')
        .set('Authorization', customerAuth)
        .send({ version: 0, general: { storeName: 'Hacked' } })
    ).status,
    403,
  );

  // Singleton cannot be deleted
  const delRes = await request(app)
    .delete('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth);
  assert.equal(delRes.status, 404);
});

test('Singleton initialization is idempotent and preserves existing settings on E11000 race', async () => {
  restoreMocks();

  const existingDoc = makeSettingsDoc({
    general: { ...DEFAULT_STORE_SETTINGS.general, storeName: 'Existing Owner Name' },
    __v: 3,
  });

  // 1. Normal upsert returns formatted doc
  StoreSettings.findOneAndUpdate = () => ({
    lean: async () => existingDoc,
  });
  const init1 = await storeSettingsService.initializeStoreSettings(adminId);
  assert.equal(init1.general.storeName, 'Existing Owner Name');
  assert.equal(init1.version, 3);

  // 2. Concurrent E11000 falls back to findOne without overwriting
  StoreSettings.findOneAndUpdate = () => ({
    lean: async () => {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    },
  });
  StoreSettings.findOne = () => ({
    lean: async () => existingDoc,
  });
  const init2 = await storeSettingsService.initializeStoreSettings(adminId);
  assert.equal(init2.general.storeName, 'Existing Owner Name');
  assert.equal(init2.version, 3);
});

test('GET /api/v1/admin/store-settings returns safe read-only defaults when unconfigured', async () => {
  restoreMocks();
  mockAuthUser();
  StoreSettings.findOne = () => ({ lean: async () => null });

  const res = await request(app)
    .get('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth);

  assert.equal(res.status, 200);
  assert.equal(res.body.data.settings.isConfigured, false);
  assert.equal(res.body.data.settings.version, 0);
  assert.equal(res.body.data.settings.general.currency, 'INR');
  assert.equal(res.body.data.settings.general.timezone, 'Asia/Kolkata');
  assert.equal(res.body.data.settings.order.acceptOrders, false);
  assert.equal(res.body.data.settings.payment.codEnabled, false);
  assert.equal(res.body.data.settings.payment.onlinePaymentEnabled, false);
  assert.equal(res.body.data.settings.tax.gstin, null);
});

test('GET /api/v1/store/settings is public and strictly allowlists storefront fields', async () => {
  restoreMocks();

  const doc = makeSettingsDoc({
    general: {
      ...DEFAULT_STORE_SETTINGS.general,
      storeDescription: 'Ethnic Wear',
      supportEmail: 'help@example.com',
      businessAddress: {
        line1: 'Private Warehouse 42',
        line2: 'Secret Floor',
        city: 'Varanasi',
        state: 'Uttar Pradesh',
        pincode: '221001',
        country: 'India',
      },
    },
    tax: {
      legalBusinessName: 'Giri Private Ltd',
      gstRegistered: true,
      gstin: '09AAACG1234A1Z5',
      taxPricingMode: 'inclusive',
    },
    availability: {
      maintenanceMode: true,
      maintenanceMessage: 'Back soon',
    },
  });

  StoreSettings.findOne = () => ({ lean: async () => doc });

  const res = await request(app).get('/api/v1/store/settings');
  assert.equal(res.status, 200);
  const s = res.body.data.settings;

  assert.equal(s.storeName, 'Giri Vastralaya');
  assert.equal(s.support.city, undefined);
  assert.equal(s.support.businessAddress.city, 'Varanasi');
  assert.equal(s.support.businessAddress.line1, undefined);
  assert.equal(s.availability.maintenanceMode, true);
  assert.equal(s.availability.acceptOrders, false);

  // Sensitive/internal fields must never be exposed
  assert.equal(s.singletonKey, undefined);
  assert.equal(s.version, undefined);
  assert.equal(s.updatedBy, undefined);
  assert.equal(s.tax, undefined);
  assert.equal(s.gstin, undefined);
});

test('PATCH /api/v1/admin/store-settings preserves nested fields, checks version conflict, and allows admin access in maintenance mode', async () => {
  restoreMocks();
  mockAuthUser();

  const doc = makeSettingsDoc({
    __v: 1,
    general: {
      ...DEFAULT_STORE_SETTINGS.general,
      storeName: 'Giri Vastralaya',
      supportEmail: 'old@example.com',
      businessAddress: {
        line1: 'Lane 1',
        line2: null,
        city: 'Varanasi',
        state: 'UP',
        pincode: '221001',
        country: 'India',
      },
    },
    availability: {
      maintenanceMode: true,
      maintenanceMessage: 'Upgrading',
    },
  });

  StoreSettings.findOne = () => ({ lean: async () => doc });

  // 1. Stale version returns 409 STORE_SETTINGS_VERSION_CONFLICT
  const conflictRes = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, general: { storeDescription: 'Updated' } });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.code, 'STORE_SETTINGS_VERSION_CONFLICT');

  // 2. Valid partial update preserves omitted nested fields
  let capturedSet = null;
  StoreSettings.findOneAndUpdate = (_filter, update) => {
    capturedSet = update.$set;
    return {
      lean: async () => ({
        ...doc,
        ...update.$set,
        __v: 2,
      }),
    };
  };

  const okRes = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({
      version: 1,
      general: {
        storeDescription: 'Handcrafted Kurtas',
      },
    });

  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.data.settings.version, 2);
  assert.equal(capturedSet.general.storeName, 'Giri Vastralaya');
  assert.equal(capturedSet.general.supportEmail, 'old@example.com');
  assert.equal(capturedSet.general.businessAddress.city, 'Varanasi');
});

test('PATCH /api/v1/admin/store-settings rejects invalid monetary, order, payment, shipping, GSTIN, contact, social URL, and server-managed fields', async () => {
  restoreMocks();
  mockAuthUser();
  StoreSettings.findOne = () => ({ lean: async () => makeSettingsDoc({ __v: 0 }) });

  // Server-managed fields rejected
  for (const field of ['singletonKey', 'updatedBy', 'createdAt', 'updatedAt', '__v']) {
    const res = await request(app)
      .patch('/api/v1/admin/store-settings')
      .set('Authorization', adminAuth)
      .send({ version: 0, [field]: 'tamper', general: { storeDescription: 'x' } });
    assert.equal(res.status, 400);
  }

  // Unsafe integer & float monetary values
  for (const badVal of [-1, 10.5, Number.MAX_SAFE_INTEGER + 1]) {
    const res = await request(app)
      .patch('/api/v1/admin/store-settings')
      .set('Authorization', adminAuth)
      .send({ version: 0, order: { minOrderAmount: badVal } });
    assert.equal(res.status, 400);
  }

  // maxOrderAmount < minOrderAmount
  const badOrderLimit = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, order: { minOrderAmount: 100000, maxOrderAmount: 50000 } });
  assert.equal(badOrderLimit.status, 400);
  assert.equal(badOrderLimit.body.code, 'STORE_SETTINGS_INVALID_ORDER_LIMIT');

  // acceptOrders=true with both payment methods disabled
  const badPayment = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, order: { acceptOrders: true } });
  assert.equal(badPayment.status, 400);
  assert.equal(badPayment.body.code, 'STORE_SETTINGS_INVALID_PAYMENT_CONFIGURATION');

  // freeShippingEnabled=true without freeShippingThreshold
  const badShipping = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, shipping: { freeShippingEnabled: true, freeShippingThreshold: null } });
  assert.equal(badShipping.status, 400);
  assert.equal(badShipping.body.code, 'STORE_SETTINGS_INVALID');

  // Invalid return/exchange windows
  const badReturn = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, returnPolicy: { returnWindowDays: 365 } });
  assert.equal(badReturn.status, 400);

  // Invalid GSTIN format & gstRegistered=true with null gstin
  const badGstin = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, tax: { gstin: 'INVALID123' } });
  assert.equal(badGstin.status, 400);

  const missingGstin = await request(app)
    .patch('/api/v1/admin/store-settings')
    .set('Authorization', adminAuth)
    .send({ version: 0, tax: { gstRegistered: true, gstin: null } });
  assert.equal(missingGstin.status, 400);

  // Invalid contact info (email, phone, pincode)
  assert.equal(
    (
      await request(app)
        .patch('/api/v1/admin/store-settings')
        .set('Authorization', adminAuth)
        .send({ version: 0, general: { supportEmail: 'not-an-email' } })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .patch('/api/v1/admin/store-settings')
        .set('Authorization', adminAuth)
        .send({ version: 0, general: { supportPhone: '12345' } })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .patch('/api/v1/admin/store-settings')
        .set('Authorization', adminAuth)
        .send({ version: 0, general: { businessAddress: { pincode: '012345' } } })
    ).status,
    400,
  );

  // Unsafe social URLs rejected
  for (const unsafeUrl of ['javascript:alert(1)', 'data:text/html,<script>', 'ftp://example.com']) {
    const res = await request(app)
      .patch('/api/v1/admin/store-settings')
      .set('Authorization', adminAuth)
      .send({ version: 0, socialLinks: { instagram: unsafeUrl } });
    assert.equal(res.status, 400);
  }
});

test('Internal settings service helpers return authoritative domain slices', async () => {
  restoreMocks();
  const doc = makeSettingsDoc({
    order: {
      acceptOrders: true,
      minOrderAmount: 50000,
      maxOrderAmount: 500000,
      allowCancellation: false,
    },
    shipping: {
      standardShippingCharge: 7900,
      freeShippingEnabled: true,
      freeShippingThreshold: 149900,
    },
    payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4900 },
    returnPolicy: {
      returnEnabled: true,
      returnWindowDays: 14,
      exchangeEnabled: true,
      exchangeWindowDays: 7,
    },
    availability: { maintenanceMode: false, maintenanceMessage: '' },
  });
  StoreSettings.findOne = () => ({ lean: async () => doc });

  const order = await storeSettingsService.getOrderSettings();
  assert.equal(order.acceptOrders, true);
  assert.equal(order.minOrderAmount, 50000);

  const shipping = await storeSettingsService.getShippingSettings();
  assert.equal(shipping.freeShippingThreshold, 149900);

  const payment = await storeSettingsService.getPaymentSettings();
  assert.equal(payment.codExtraCharge, 4900);

  const ret = await storeSettingsService.getReturnPolicy();
  assert.equal(ret.returnWindowDays, 14);

  const avail = await storeSettingsService.getStoreAvailability();
  assert.equal(avail.acceptOrders, true);
  assert.equal(avail.maintenanceMode, false);
});
