import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import {
  ORDER_NUMBER_REGEX,
  ORDER_STATUSES,
  PAYMENT_METHODS,
} from '../../src/constants/order-constants.js';
import { DEFAULT_STORE_SETTINGS } from '../../src/constants/store-settings-constants.js';
import Category from '../../src/models/category-model.js';
import Counter from '../../src/models/counter-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { addAddress, updateAddress } from '../../src/services/address-service.js';
import {
  buildOrderSnapshotPayload,
  buildStatusHistoryEntry,
  generateOrderNumber,
  validateOrderStateTransition,
} from '../../src/services/order-lifecycle-service.js';
import {
  initializeStoreSettings,
  updateStoreSettings,
} from '../../src/services/store-settings-service.js';

describe('Integration 13: Order Model, Atomic Numbers & Immutable Snapshots', () => {
  const createdUserIds = [];
  const createdOrderIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdZoneIds = [];
  const createdRateIds = [];

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `Order ${role} IT`,
      email: `order.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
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
    await Counter.deleteMany({});
    await StoreSettings.deleteMany({});
  });

  after(async () => {
    await Order.deleteMany({ _id: { $in: createdOrderIds } });
    await Counter.deleteMany({});
    await ShippingRate.deleteMany({ _id: { $in: createdRateIds } });
    await ShippingZone.deleteMany({ _id: { $in: createdZoneIds } });
    await Product.deleteMany({ _id: { $in: createdProductIds } });
    await Category.deleteMany({ _id: { $in: createdCategoryIds } });
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await StoreSettings.deleteMany({});
  });

  it('57. Concurrent order number generation produces unique sequential GV numbers on Atlas', async () => {
    const numbers = await Promise.all(Array.from({ length: 10 }, () => generateOrderNumber()));
    for (const n of numbers) {
      assert.match(n, ORDER_NUMBER_REGEX);
    }
    assert.equal(new Set(numbers).size, 10);
  });

  it('58. Historical order snapshots remain immutable when catalog, address, and StoreSettings change', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');

    const settings0 = await initializeStoreSettings(admin._id);
    const settings1 = await updateStoreSettings({
      version: settings0.version,
      adminId: admin._id,
      updates: {
        order: { ...DEFAULT_STORE_SETTINGS.order, acceptOrders: true, allowCancellation: true },
        payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4000 },
        returnPolicy: {
          returnEnabled: true,
          returnWindowDays: 14,
          exchangeEnabled: true,
          exchangeWindowDays: 7,
        },
      },
    });

    const address = await addAddress(customer._id, {
      name: 'Original Recipient',
      phone: '9876543210',
      line1: '10 Original Lane',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    });

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `Order Cat ${suffix}`,
      slug: `order-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `Original Kurta ${suffix}`,
      slug: `original-kurta-${suffix}`,
      description: 'Kurta for order snapshot IT',
      category: cat._id,
      gender: 'men',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 150000,
      discountPrice: 120000,
      minEffectivePrice: 120000,
      maxEffectivePrice: 120000,
      isActive: true,
      isDeleted: false,
      createdBy: admin._id,
      variants: [
        { color: 'Maroon', colorKey: 'maroon', size: 'L', sku: `ORD-${suffix}`, stock: 10 },
      ],
    });
    createdProductIds.push(product._id);

    const zone = await ShippingZone.create({
      name: 'Order Zone',
      code: `OZONE_${Date.now()}`,
      scope: 'national',
      createdBy: admin._id,
    });
    createdZoneIds.push(zone._id);

    const rate = await ShippingRate.create({
      shippingZone: zone._id,
      name: 'Standard',
      code: 'STD',
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 6000,
      minDeliveryDays: 3,
      maxDeliveryDays: 5,
      createdBy: admin._id,
    });
    createdRateIds.push(rate._id);

    const orderNumber = await generateOrderNumber();
    const payload = buildOrderSnapshotPayload({
      orderNumber,
      user: customer,
      address,
      orderItemsMeta: [
        {
          productId: product._id.toString(),
          variantSku: product.variants[0].sku,
          variantId: product.variants[0]._id,
          color: 'Maroon',
          size: 'L',
          hsnCode: '6205',
        },
      ],
      shippingQuoteMethod: { rateId: rate._id.toString() },
      shippingZoneId: zone._id,
      storeSettings: settings1,
      pricingPreview: {
        currency: 'INR',
        lines: [
          {
            productId: product._id.toString(),
            variantSku: product.variants[0].sku,
            title: product.title,
            slug: product.slug,
            quantity: 1,
            unitMrp: 150000,
            unitSalePrice: 120000,
            lineMrpTotal: 150000,
            lineMerchandiseSubtotal: 120000,
            lineProductDiscount: 30000,
            allocatedCouponDiscount: 0,
          },
        ],
        pricing: {
          mrpTotal: 150000,
          productDiscount: 30000,
          merchandiseSubtotal: 120000,
          couponDiscount: 0,
          discountedSubtotal: 120000,
          shippingCharge: 6000,
          shippingDiscount: 0,
          codCharge: 4000,
          additionalTax: 0,
          grandTotal: 130000,
          totalSavings: 30000,
        },
        tax: { mode: 'inclusive' },
        coupon: null,
        shipping: {
          zoneCode: zone.code,
          rateCode: rate.code,
          rateName: rate.name,
          deliveryType: rate.deliveryType,
          shippingCharge: 6000,
          minDeliveryDays: 3,
          maxDeliveryDays: 5,
          freeShippingApplied: false,
        },
        paymentMethod: PAYMENT_METHODS.COD,
        checkoutReady: true,
      },
    });

    const order = await Order.create(payload);
    createdOrderIds.push(order._id);

    // Duplicate orderNumber rejected by unique index
    await assert.rejects(
      () => Order.create({ ...payload }),
      (err) => err.code === 11000,
    );

    // Mutate catalog price, customer address, and StoreSettings
    await Product.updateOne(
      { _id: product._id },
      { $set: { title: 'Changed Title', discountPrice: 999999 } },
    );
    await updateAddress(customer._id, address._id.toString(), {
      line1: '999 Changed Street',
      city: 'Delhi',
    });
    await updateStoreSettings({
      version: settings1.version,
      adminId: admin._id,
      updates: {
        order: { ...settings1.order, allowCancellation: false },
        returnPolicy: { ...settings1.returnPolicy, returnEnabled: false, returnWindowDays: 0 },
      },
    });

    // Order snapshots remain completely unchanged
    const freshOrder = await Order.findById(order._id).lean();
    assert.equal(freshOrder.items[0].title, `Original Kurta ${suffix}`);
    assert.equal(freshOrder.items[0].unitSalePrice, 120000);
    assert.equal(freshOrder.shippingAddressSnapshot.line1, '10 Original Lane');
    assert.equal(freshOrder.shippingAddressSnapshot.city, 'Varanasi');
    assert.equal(freshOrder.policySnapshot.allowCancellation, true);
    assert.equal(freshOrder.policySnapshot.returnWindowDays, 14);

    // Immutable field update rejected while operational status transition succeeds
    await assert.rejects(
      () => Order.updateOne({ _id: order._id }, { $set: { 'pricingSnapshot.grandTotal': 1 } }),
      { code: 'IMMUTABLE_ORDER_FIELD' },
    );

    validateOrderStateTransition({
      currentStatus: freshOrder.status,
      nextStatus: ORDER_STATUSES.PROCESSING,
      statusHistory: freshOrder.statusHistory,
    });
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, status: ORDER_STATUSES.CONFIRMED },
      {
        $set: { status: ORDER_STATUSES.PROCESSING },
        $push: {
          statusHistory: buildStatusHistoryEntry({
            previousStatus: ORDER_STATUSES.CONFIRMED,
            newStatus: ORDER_STATUSES.PROCESSING,
            actorType: 'admin',
            actorId: admin._id,
            reason: 'Packed in warehouse',
          }),
        },
      },
      { returnDocument: 'after' },
    ).lean();
    assert.equal(updatedOrder.status, ORDER_STATUSES.PROCESSING);
    assert.equal(updatedOrder.statusHistory.length, 2);
  });
});
