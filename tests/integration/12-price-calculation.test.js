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
import { calculateCheckoutPricing } from '../../src/services/price-calculation-service.js';
import {
  createShippingPincode,
  createShippingRate,
  createShippingZone,
  updateShippingRate,
} from '../../src/services/shipping-admin-service.js';
import {
  initializeStoreSettings,
  updateStoreSettings,
} from '../../src/services/store-settings-service.js';

describe('Integration 12: Centralized Price Calculation & Checkout Preview', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdZoneIds = [];
  const createdPincodeIds = [];
  const createdRateIds = [];

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `Price ${role} IT`,
      email: `price.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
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

  it('56. End-to-end price calculation preview (online, COD, coupon-adjusted free shipping, dynamic updates, zero side effects)', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');

    const currentSettings = await initializeStoreSettings(admin._id);
    await updateStoreSettings({
      version: currentSettings.version,
      adminId: admin._id,
      updates: {
        order: { ...DEFAULT_STORE_SETTINGS.order, acceptOrders: true, minOrderAmount: 50000 },
        payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4000 },
        shipping: {
          standardShippingCharge: 6000,
          freeShippingEnabled: true,
          freeShippingThreshold: 190000,
        },
        tax: { ...DEFAULT_STORE_SETTINGS.tax, taxPricingMode: 'inclusive' },
      },
    });

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `Price Cat ${suffix}`,
      slug: `price-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `Price Test Kurta ${suffix}`,
      slug: `price-test-kurta-${suffix}`,
      description: 'Kurta for centralized price calculation IT',
      category: cat._id,
      gender: 'men',
      fabric: 'Linen',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 125000,
      discountPrice: 100000,
      minEffectivePrice: 100000,
      maxEffectivePrice: 100000,
      weightGrams: 500,
      isActive: true,
      isDeleted: false,
      createdBy: admin._id,
      variants: [
        {
          color: 'Beige',
          colorKey: 'beige',
          size: 'L',
          sku: `PRC-${suffix.toUpperCase()}`,
          stock: 10,
        },
      ],
    });
    createdProductIds.push(product._id);

    const address = await addAddress(customer._id, {
      name: 'Price Customer',
      phone: '9876543210',
      line1: '101 Heritage Lane',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    });

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 2, // MRP = 250000, Merchandise = 200000, ProductDiscount = 50000
    });

    const couponCode = `PRCCPN_${Date.now()}`;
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
      { name: 'Price Zone', code: `PZONE_${Date.now()}`, scope: 'pincodes', priority: 100 },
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
        name: 'Standard Flat',
        code: 'PRC_STD',
        deliveryType: 'standard',
        calculationType: 'flat',
        baseCharge: 6000,
        freeShippingEligible: true,
        codAvailable: true,
        minDeliveryDays: 3,
        maxDeliveryDays: 5,
      },
      admin._id,
    );
    createdRateIds.push(rate.id);

    // 1. Online preview: discountedSubtotal = 180000 (< 190000 threshold -> shippingCharge = 6000)
    const online = await calculateCheckoutPricing({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'online',
    });
    assert.equal(online.pricing.mrpTotal, 250000);
    assert.equal(online.pricing.productDiscount, 50000);
    assert.equal(online.pricing.merchandiseSubtotal, 200000);
    assert.equal(online.pricing.couponDiscount, 20000);
    assert.equal(online.pricing.discountedSubtotal, 180000);
    assert.equal(online.pricing.shippingCharge, 6000);
    assert.equal(online.pricing.codCharge, 0);
    assert.equal(online.pricing.grandTotal, 186000);
    assert.equal(online.checkoutReady, true);

    // 2. COD preview: codCharge = 4000 -> grandTotal = 190000
    const cod = await calculateCheckoutPricing({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'cod',
    });
    assert.equal(cod.pricing.codCharge, 4000);
    assert.equal(cod.pricing.grandTotal, 190000);

    // 3. Dynamic shipping rate update reflects immediately on next preview
    await updateShippingRate(rate.id, { baseCharge: 8000 }, admin._id);
    const updatedPreview = await calculateCheckoutPricing({
      userId: customer._id,
      addressId: address._id.toString(),
      shippingRateId: rate.id,
      couponCode,
      paymentMethod: 'online',
    });
    assert.equal(updatedPreview.pricing.shippingCharge, 8000);
    assert.equal(updatedPreview.pricing.grandTotal, 188000);

    // 4. Verify zero coupon consumption and zero stock mutation
    const freshCoupon = await Coupon.findById(coupon.id).lean();
    assert.equal(freshCoupon.usedCount, 0);
    assert.equal(await CouponUsage.countDocuments({ coupon: coupon.id }), 0);
    const freshProduct = await Product.findById(product._id).lean();
    assert.equal(freshProduct.variants[0].stock, 10);
  });
});
