import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { STORE_SETTINGS_SINGLETON_KEY } from '../../src/constants/store-settings-constants.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import {
  getPublicStoreSettings,
  getStoreSettings,
  initializeStoreSettings,
  updateStoreSettings,
} from '../../src/services/store-settings-service.js';

describe('Integration 10: Store Settings Singleton & Concurrency', () => {
  const createdUserIds = [];

  const createTestAdmin = async () => {
    const admin = await User.create({
      name: 'Settings Admin IT',
      email: `settings.admin.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(admin._id);
    return admin;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
  });

  after(async () => {
    await StoreSettings.deleteMany({});
    if (createdUserIds.length > 0) {
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
  });

  it('51. Concurrent singleton initialization creates exactly one document and enforces unique index', async () => {
    const admin = await createTestAdmin();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => initializeStoreSettings(admin._id)),
    );

    for (const r of results) {
      assert.equal(r.singletonKey, STORE_SETTINGS_SINGLETON_KEY);
      assert.equal(r.general.currency, 'INR');
    }

    const count = await StoreSettings.countDocuments({});
    assert.equal(count, 1);

    // Direct duplicate insert must be rejected by unique index
    await assert.rejects(
      () => StoreSettings.create({ singletonKey: STORE_SETTINGS_SINGLETON_KEY }),
      (err) => err.code === 11000,
    );
  });

  it('52. Admin update preserves nested fields, enforces optimistic concurrency, and repeated init preserves settings', async () => {
    const admin = await createTestAdmin();
    const initial = await getStoreSettings();
    assert.equal(initial.version, 0);

    const updated1 = await updateStoreSettings({
      version: 0,
      adminId: admin._id,
      updates: {
        general: {
          storeDescription: 'Premium Handloom & Ethnic Wear',
          supportEmail: 'care@example.com',
          businessAddress: {
            line1: '101 Chowk Road',
            city: 'Varanasi',
            state: 'Uttar Pradesh',
            pincode: '221001',
          },
        },
        payment: {
          codEnabled: true,
          onlinePaymentEnabled: true,
          codExtraCharge: 4900,
        },
        order: {
          acceptOrders: true,
          minOrderAmount: 49900,
          maxOrderAmount: 5000000,
        },
        tax: {
          legalBusinessName: 'Giri Vastralaya Enterprises',
          gstRegistered: true,
          gstin: '09AAACG1234A1Z5',
          taxPricingMode: 'inclusive',
        },
      },
    });

    assert.equal(updated1.version, 1);
    assert.equal(updated1.general.storeName, 'Giri Vastralaya');
    assert.equal(updated1.general.businessAddress.city, 'Varanasi');

    // Concurrent stale-version update fails with STORE_SETTINGS_VERSION_CONFLICT
    await assert.rejects(
      () =>
        updateStoreSettings({
          version: 0,
          adminId: admin._id,
          updates: { availability: { maintenanceMode: true } },
        }),
      { code: 'STORE_SETTINGS_VERSION_CONFLICT' },
    );

    // Repeated initialization must never overwrite existing settings
    const reInit = await initializeStoreSettings(admin._id);
    assert.equal(reInit.version, 1);
    assert.equal(reInit.general.storeDescription, 'Premium Handloom & Ethnic Wear');
    assert.equal(reInit.tax.gstin, '09AAACG1234A1Z5');

    // Public settings exclude private tax/audit/line1 fields
    const pub = await getPublicStoreSettings();
    assert.equal(pub.storeName, 'Giri Vastralaya');
    assert.equal(pub.support.businessAddress.city, 'Varanasi');
    assert.equal(pub.support.businessAddress.line1, undefined);
    assert.equal(pub.tax, undefined);
    assert.equal(pub.version, undefined);
  });
});
