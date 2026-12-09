import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Counter from '../../src/models/counter-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { addAddress } from '../../src/services/address-service.js';
import { addItemToCart } from '../../src/services/cart-service.js';
import { validateCheckoutForOrder } from '../../src/services/checkout-validation-service.js';
import { createCoupon } from '../../src/services/coupon-service.js';
import { calculateCheckoutPricing } from '../../src/services/price-calculation-service.js';
import {
  bulkImportPincodes,
  createShippingPincode,
  createShippingRate,
  createShippingZone,
} from '../../src/services/shipping-admin-service.js';
import {
  initializeStoreSettings,
  updateStoreSettings,
} from '../../src/services/store-settings-service.js';

describe('Integration 14: Final Checkout Validation, Consistency & CSV Transaction Rollback', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdZoneIds = [];
  const createdPincodeIds = [];
  const createdRateIds = [];

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `CkVal ${role} IT`,
      email: `ckval.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role,
      emailVerified: true,
      isDeleted: false,
      addresses: [],
    });
    createdUserIds.push(user._id);
    return user;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
    await Counter.deleteMany({});
  });

  after(async () => {
    await Order.deleteMany({});
    await Counter.deleteMany({});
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

  it('59. Real DB checkout validation detects price/stock changes, isolates customers, and performs zero writes', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const otherUser = await createTestUser('user');

    const s0 = await initializeStoreSettings(admin._id);
    await updateStoreSettings({
      version: s0.version,
      adminId: admin._id,
      updates: {
        order: { ...DEFAULT_STORE_SETTINGS.order, acceptOrders: true },
        payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4000 },
        tax: { ...DEFAULT_STORE_SETTINGS.tax, taxPricingMode: 'inclusive' },
      },
    });

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `CkVal Cat ${suffix}`,
      slug: `ckval-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `CkVal Kurta ${suffix}`,
      slug: `ckval-kurta-${suffix}`,
      description: 'Kurta for checkout validation IT',
      category: cat._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 120000,
      discountPrice: 100000,
      minEffectivePrice: 100000,
      maxEffectivePrice: 100000,
      isActive: true,
      isDeleted: false,
      createdBy: admin._id,
      variants: [
        {
          color: 'Blue',
          colorKey: 'blue',
          size: 'M',
          sku: `CKV-${suffix.toUpperCase()}`,
          stock: 5,
        },
      ],
    });
    createdProductIds.push(product._id);

    const address = await addAddress(customer._id, {
      name: 'Customer',
      phone: '9876543210',
      line1: '10 Park Street',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    });

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 2,
    });

    const couponCode = `CKV10_${Date.now()}`;
    const coupon = await createCoupon(
      {
        name: '10% Off',
        code: couponCode,
        type: 'percent',
        value: 10,
        startsAt: new Date('2025-01-01T00:00:00Z'),
        expiresAt: new Date('2028-01-01T00:00:00Z'),
      },
      admin._id,
    );
    createdCouponIds.push(coupon.id);

    const zone = await createShippingZone(
      { name: 'CkVal Zone', code: `CKZONE_${Date.now()}`, scope: 'pincodes' },
      admin._id,
    );
    createdZoneIds.push(zone.id);

    const pin = await createShippingPincode(
      {
        pincode: '221001',
        city: 'Varanasi',
        state: 'Uttar Pradesh',
        shippingZone: zone.id,
        isServiceable: true,
        codAvailable: true,
      },
      admin._id,
    );
    createdPincodeIds.push(pin.id);

    const rate = await createShippingRate(
      {
        shippingZone: zone.id,
        name: 'Standard',
        code: 'CK_STD',
        deliveryType: 'standard',
        calculationType: 'flat',
        baseCharge: 6000,
        codAvailable: true,
        minDeliveryDays: 3,
        maxDeliveryDays: 5,
      },
      admin._id,
    );
    createdRateIds.push(rate.id);

    // 1. Preview & validate unchanged checkout
    const preview1 = await calculateCheckoutPricing({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'cod',
    });

    const val1 = await validateCheckoutForOrder({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'cod',
      checkoutFingerprint: preview1.checkoutFingerprint,
    });
    assert.equal(val1.validatedPreview.pricing.grandTotal, 190000);
    assert.equal(val1.orderContext.pricingSnapshot.grandTotal, 190000);

    // 2. Cross-customer isolation
    await assert.rejects(
      () =>
        validateCheckoutForOrder({
          userId: otherUser._id,
          addressId: address._id.toString(),
          shippingRateId: rate.id,
          paymentMethod: 'cod',
          checkoutFingerprint: preview1.checkoutFingerprint,
        }),
      { code: 'ADDRESS_NOT_FOUND' },
    );

    // 3. Price change triggers 409 CHECKOUT_CHANGED -> refresh preview -> succeeds
    await Product.updateOne({ _id: product._id }, { $set: { discountPrice: 110000 } });
    await assert.rejects(
      () =>
        validateCheckoutForOrder({
          userId: customer._id,
          addressId: address._id.toString(),
          shippingRateId: rate.id,
          couponCode,
          paymentMethod: 'cod',
          checkoutFingerprint: preview1.checkoutFingerprint,
        }),
      { code: 'CHECKOUT_CHANGED' },
    );

    const preview2 = await calculateCheckoutPricing({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'cod',
    });
    const val2 = await validateCheckoutForOrder({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'cod',
      checkoutFingerprint: preview2.checkoutFingerprint,
    });
    assert.equal(val2.validatedPreview.checkoutFingerprint, preview2.checkoutFingerprint);

    // 4. Stock reduction triggers CART_ITEMS_UNAVAILABLE
    await Product.updateOne({ _id: product._id }, { $set: { 'variants.0.stock': 1 } });
    await assert.rejects(
      () =>
        validateCheckoutForOrder({
          userId: customer._id,
          addressId: address._id.toString(),
          shippingRateId: rate.id,
          couponCode,
          paymentMethod: 'cod',
          checkoutFingerprint: preview2.checkoutFingerprint,
        }),
      { code: 'CART_ITEMS_UNAVAILABLE' },
    );

    // 5. Zero writes occurred
    assert.equal(await Order.countDocuments({}), 0);
    assert.equal(await Counter.countDocuments({}), 0);
    assert.equal(await CouponUsage.countDocuments({}), 0);
  });

  it('60. CSV bulk pincode import rolls back all rows atomically inside MongoDB transaction on failure', async () => {
    const admin = await createTestUser('admin');
    const zoneCode = `TXZONE_${Date.now()}`;
    const zone = await createShippingZone(
      { name: 'Tx Zone', code: zoneCode, scope: 'pincodes' },
      admin._id,
    );
    createdZoneIds.push(zone.id);

    // Pre-insert 221055 so that if a concurrent duplicate occurs, transaction rolls back 221054 too
    const pre = await createShippingPincode(
      {
        pincode: '221055',
        city: 'Pre',
        state: 'UP',
        shippingZone: zone.id,
      },
      admin._id,
    );
    createdPincodeIds.push(pre.id);

    const csv = [
      'pincode,city,district,state,shippingZoneCode,isServiceable,codAvailable,isActive',
      `221054,Varanasi,Varanasi,UP,${zoneCode},true,true,true`,
      `221055,Varanasi,Varanasi,UP,${zoneCode},true,true,true`,
    ].join('\n');

    const dryOrReal = await bulkImportPincodes({ csvText: csv, dryRun: false, adminId: admin._id });
    assert.equal(dryOrReal.summary.errorCount, 1);
    assert.equal(dryOrReal.summary.createdCount, 0);
    // 221054 must NOT have been inserted
    assert.equal(await ShippingPincode.findOne({ pincode: '221054' }).lean(), null);
  });
});
