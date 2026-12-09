import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { addAddress } from '../../src/services/address-service.js';
import { addItemToCart } from '../../src/services/cart-service.js';
import { createCoupon } from '../../src/services/coupon-service.js';
import {
  bulkImportPincodes,
  createShippingPincode,
  createShippingRate,
  createShippingZone,
} from '../../src/services/shipping-admin-service.js';
import {
  calculateShippingQuote,
  getPublicServiceability,
} from '../../src/services/shipping-quote-service.js';
import {
  initializeStoreSettings,
  updateStoreSettings,
} from '../../src/services/store-settings-service.js';

describe('Integration 11: Shipping Zones, Pincodes, Rates & Quotes', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdZoneIds = [];
  const createdPincodeIds = [];
  const createdRateIds = [];

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `Shipping ${role} IT`,
      email: `ship.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role,
      emailVerified: true,
      isDeleted: false,
      addresses: [],
    });
    createdUserIds.push(user._id);
    return user;
  };

  const createTestProduct = async (adminId, pricePaise = 200000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const cat = await Category.create({
      name: `Ship Cat ${suffix}`,
      slug: `ship-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `Ship Test Kurta ${suffix}`,
      slug: `ship-test-kurta-${suffix}`,
      description: 'Kurta for shipping quote integration test',
      category: cat._id,
      gender: 'men',
      fabric: '100% Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: pricePaise,
      discountPrice: pricePaise,
      minEffectivePrice: pricePaise,
      maxEffectivePrice: pricePaise,
      isActive: true,
      isDeleted: false,
      createdBy: adminId,
      variants: [
        {
          color: 'Ivory',
          colorKey: 'ivory',
          size: 'M',
          sku: `SHP-${suffix.toUpperCase()}`,
          stock: 10,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
  });

  after(async () => {
    await ShippingRate.deleteMany({ _id: { $in: createdRateIds } });
    await ShippingPincode.deleteMany({ _id: { $in: createdPincodeIds } });
    await ShippingZone.deleteMany({ _id: { $in: createdZoneIds } });
    await CouponUsage.deleteMany({});
    await Coupon.deleteMany({ _id: { $in: createdCouponIds } });
    await Cart.deleteMany({ user: { $in: createdUserIds } });
    await Product.deleteMany({ _id: { $in: createdProductIds } });
    await Category.deleteMany({ _id: { $in: createdCategoryIds } });
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await StoreSettings.deleteMany({});
  });

  it('53. Zone, pincode, rate CRUD, concurrent duplicate protection, and blocked pincode override', async () => {
    const admin = await createTestUser('admin');
    const code = `ZONE_${Date.now()}`;

    const results = await Promise.allSettled([
      createShippingZone({ name: 'Test Zone', code, scope: 'national', priority: 10 }, admin._id),
      createShippingZone({ name: 'Test Zone', code, scope: 'national', priority: 10 }, admin._id),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const fail = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(fail.length, 1);
    assert.equal(fail[0].reason.code, 'SHIPPING_ZONE_ALREADY_EXISTS');
    const zone = ok[0].value;
    createdZoneIds.push(zone.id);

    const rate = await createShippingRate(
      {
        shippingZone: zone.id,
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
      admin._id,
    );
    createdRateIds.push(rate.id);

    // Blocked pincode overrides national zone
    const blockedPin = await createShippingPincode(
      {
        pincode: '221099',
        city: 'Remote',
        state: 'Uttar Pradesh',
        shippingZone: zone.id,
        isServiceable: false,
        codAvailable: false,
      },
      admin._id,
    );
    createdPincodeIds.push(blockedPin.id);

    const svcBlocked = await getPublicServiceability('221099');
    assert.equal(svcBlocked.serviceable, false);

    // Bulk CSV import (dry-run then apply)
    const csv = `pincode,city,district,state,shippingZoneCode,isServiceable,codAvailable,isActive\n221001,Varanasi,Varanasi,Uttar Pradesh,${code},true,true,true`;
    const dryRun = await bulkImportPincodes({ csvText: csv, dryRun: true, adminId: admin._id });
    assert.equal(dryRun.summary.errorCount, 0);
    assert.equal(dryRun.summary.createdCount, 0);

    const realImport = await bulkImportPincodes({
      csvText: csv,
      dryRun: false,
      adminId: admin._id,
    });
    assert.equal(realImport.summary.createdCount, 1);
    const importedPin = await ShippingPincode.findOne({ pincode: '221001' }).lean();
    createdPincodeIds.push(importedPin._id);
  });

  it('54. Real cart-based shipping quote with StoreSettings, coupon-adjusted free shipping, and address isolation', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const otherUser = await createTestUser('user');

    await initializeStoreSettings(admin._id);
    await updateStoreSettings({
      version: 0,
      adminId: admin._id,
      updates: {
        order: { ...DEFAULT_STORE_SETTINGS.order, acceptOrders: true },
        payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4900 },
        shipping: {
          standardShippingCharge: 7900,
          freeShippingEnabled: true,
          freeShippingThreshold: 150000,
        },
      },
    });

    const address = await addAddress(customer._id, {
      name: 'Customer',
      phone: '9876543210',
      line1: '10 Dashashwamedh',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    });

    const product = await createTestProduct(admin._id, 200000);
    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 1,
    });

    const couponCode = `SHIPCPN_${Date.now()}`;
    const coupon = await createCoupon(
      {
        name: 'Shipping Test 10%',
        code: couponCode,
        type: 'percent',
        value: 10,
        startsAt: new Date('2025-01-01T00:00:00Z'),
        expiresAt: new Date('2028-01-01T00:00:00Z'),
      },
      admin._id,
    );
    createdCouponIds.push(coupon.id);

    // Cross-user address rejected
    await assert.rejects(
      () => calculateShippingQuote({ userId: otherUser._id, addressId: address._id.toString() }),
      { code: 'ADDRESS_NOT_FOUND' },
    );

    // Subtotal 200000 - 20000 coupon = 180000 (>= 150000 threshold -> FREE standard shipping)
    const quote = await calculateShippingQuote({
      userId: customer._id,
      addressId: address._id.toString(),
      couponCode,
    });

    assert.equal(quote.pricing.merchandiseSubtotal, 200000);
    assert.equal(quote.pricing.couponDiscount, 20000);
    assert.equal(quote.pricing.eligibleMerchandiseSubtotal, 180000);
    assert.equal(quote.methods[0].freeShippingApplied, true);
    assert.equal(quote.methods[0].shippingCharge, 0);
    assert.equal(quote.methods[0].paymentOptions.codAvailable, true);
    assert.equal(quote.methods[0].paymentOptions.codExtraCharge, 4900);

    // Coupon must NOT be consumed by shipping quote
    const freshCoupon = await Coupon.findById(coupon.id).lean();
    assert.equal(freshCoupon.usedCount, 0);
  });

  it('55. Catalog shipping attributes (variant override + product fallback) and real weight-based shipping quote on Atlas', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');

    const currentSettings = await initializeStoreSettings(admin._id);
    await updateStoreSettings({
      version: currentSettings.version,
      adminId: admin._id,
      updates: {
        order: { ...DEFAULT_STORE_SETTINGS.order, acceptOrders: true },
        payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4900 },
        shipping: {
          standardShippingCharge: 7900,
          freeShippingEnabled: false,
          freeShippingThreshold: null,
        },
      },
    });

    const zone = await createShippingZone(
      { name: 'Weight Test Zone', code: `WZONE_${Date.now()}`, scope: 'national', priority: 200 },
      admin._id,
    );
    createdZoneIds.push(zone.id);

    const wRate = await createShippingRate(
      {
        shippingZone: zone.id,
        name: 'Weight Standard',
        code: 'WEIGHT_STD',
        deliveryType: 'standard',
        calculationType: 'weight_based',
        baseCharge: 5000,
        baseWeightGrams: 500,
        additionalWeightStepGrams: 500,
        additionalWeightCharge: 2000,
        maxSupportedWeightGrams: 5000,
        freeShippingEligible: false,
        codAvailable: true,
        minDeliveryDays: 3,
        maxDeliveryDays: 5,
      },
      admin._id,
    );
    createdRateIds.push(wRate.id);

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `Weight Cat ${suffix}`,
      slug: `weight-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    // Product with parent weight 400g and variant override 600g
    const product = await Product.create({
      title: `Weighted Kurta ${suffix}`,
      slug: `weighted-kurta-${suffix}`,
      description: 'Weighted kurta for Atlas shipping test',
      category: cat._id,
      gender: 'men',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 120000,
      discountPrice: 120000,
      minEffectivePrice: 120000,
      maxEffectivePrice: 120000,
      weightGrams: 400,
      lengthCm: 30,
      widthCm: 25,
      heightCm: 5,
      isActive: true,
      isDeleted: false,
      createdBy: admin._id,
      variants: [
        {
          color: 'Gold',
          colorKey: 'gold',
          size: 'L',
          sku: `WGT-${suffix.toUpperCase()}`,
          stock: 10,
          weightGrams: 600,
        },
      ],
    });
    createdProductIds.push(product._id);

    const address = await addAddress(customer._id, {
      name: 'Weighted Customer',
      phone: '9876543210',
      line1: '22 MG Road',
      city: 'Lucknow',
      state: 'Uttar Pradesh',
      pincode: '226001',
    });

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 2,
    });

    // 2 * 600g (variant override) = 1200g -> 5000 + ceil((1200-500)/500)*2000 = 9000 paise
    const quote = await calculateShippingQuote({
      userId: customer._id,
      addressId: address._id.toString(),
    });

    assert.equal(quote.totalWeightGrams, 1200);
    const method = quote.methods.find((m) => m.code === 'WEIGHT_STD');
    assert.equal(method.eligible, true);
    assert.equal(method.shippingCharge, 9000);
  });
});
