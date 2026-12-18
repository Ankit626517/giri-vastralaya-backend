import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import OrderIdempotency from '../../src/models/order-idempotency-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { expirePendingOrderById } from '../../src/services/order-placement-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 17: COD Order Confirmation, Concurrency, Cart Cleanup & Rollback', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let customerA;
  let customerAToken;
  let customerBToken;

  const createCustomerWithAddress = async (label) => {
    const user = await User.create({
      name: `C45 ${label}`,
      email: `c45.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C45 ${label}`,
          phone: '9876543210',
          line1: '18 Godowlia Chowk',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221001',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    createdUserIds.push(user._id);
    const token = createAccessToken(user);
    return { user, token };
  };

  const createTestProduct = async (stock = 10, price = 100000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C45 Cat ${suffix}`,
      slug: `c45-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C45 Kurta ${suffix}`,
      slug: `c45-kurta-${suffix}`,
      description: 'COD confirmation integration product',
      category: cat._id,
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: price + 20000,
      discountPrice: price,
      minEffectivePrice: price,
      maxEffectivePrice: price,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      variants: [
        {
          color: 'Ivory',
          colorKey: 'ivory',
          size: 'L',
          sku: `C45-IV-${suffix}`,
          stock,
          weightGrams: 400,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  const placePendingOrder = async ({
    token,
    addressId,
    couponCode = null,
    paymentMethod = 'cod',
  }) => {
    const prevRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        addressId,
        shippingRateId: rateId,
        ...(couponCode ? { couponCode } : {}),
        paymentMethod,
      });
    assert.equal(prevRes.status, 200, JSON.stringify(prevRes.body));

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `c45-idem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
      .send({
        addressId,
        shippingRateId: rateId,
        ...(couponCode ? { couponCode } : {}),
        paymentMethod,
        checkoutFingerprint: prevRes.body.data.checkoutFingerprint,
      });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    return orderRes.body.data;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
    await ShippingRate.deleteMany({});
    await ShippingPincode.deleteMany({});
    await ShippingZone.deleteMany({});

    adminUser = await User.create({
      name: 'C45 Admin',
      email: `c45.admin.${Date.now()}@example.test`,
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(adminUser._id);

    await StoreSettings.create({
      singletonKey: 'default',
      general: { storeName: 'Giri Vastralaya', currency: 'INR', timezone: 'Asia/Kolkata' },
      order: {
        acceptOrders: true,
        minOrderAmount: 0,
        maxOrderAmount: null,
        allowCancellation: true,
      },
      shipping: {
        standardShippingCharge: 6000,
        freeShippingEnabled: false,
        freeShippingThreshold: null,
      },
      payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 4000 },
      returnPolicy: {
        returnEnabled: true,
        returnWindowDays: 7,
        exchangeEnabled: true,
        exchangeWindowDays: 7,
      },
      tax: {
        legalBusinessName: 'Giri Vastralaya',
        gstRegistered: false,
        gstin: null,
        taxPricingMode: 'inclusive',
      },
      availability: { maintenanceMode: false, maintenanceMessage: null },
      updatedBy: adminUser._id,
    });

    const zone = await ShippingZone.create({
      name: 'UP C45 Zone',
      code: `C45_UP_${Date.now()}`,
      countryCode: 'IN',
      scope: 'states',
      states: ['Uttar Pradesh'],
      priority: 10,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    zoneId = zone._id;

    await ShippingPincode.create({
      pincode: '221001',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      countryCode: 'IN',
      shippingZone: zoneId,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: adminUser._id,
    });

    const rate = await ShippingRate.create({
      shippingZone: zoneId,
      name: 'Standard COD Delivery',
      code: `C45_STD_${Date.now()}`,
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 6000,
      freeShippingEligible: false,
      codAvailable: true,
      minDeliveryDays: 3,
      maxDeliveryDays: 5,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    rateId = rate._id.toString();

    const a = await createCustomerWithAddress('A');
    customerA = a.user;
    customerAToken = a.token;
    const b = await createCustomerWithAddress('B');
    customerBToken = b.token;
  });

  after(async () => {
    await OrderIdempotency.collection.deleteMany({ user: { $in: createdUserIds } });
    await Order.collection.deleteMany({ user: { $in: createdUserIds } });
    await InventoryReservation.collection.deleteMany({ user: { $in: createdUserIds } });
    await InventoryLog.collection.deleteMany({ product: { $in: createdProductIds } });
    await CouponUsage.collection.deleteMany({ coupon: { $in: createdCouponIds } });
    await CouponUserCounter.collection.deleteMany({ coupon: { $in: createdCouponIds } });
    await Coupon.collection.deleteMany({ _id: { $in: createdCouponIds } });
    await Cart.collection.deleteMany({ user: { $in: createdUserIds } });
    await ShippingRate.collection.deleteMany({ shippingZone: zoneId });
    await ShippingPincode.collection.deleteMany({ shippingZone: zoneId });
    await ShippingZone.collection.deleteMany({ _id: zoneId });
    await StoreSettings.collection.deleteMany({});
    await Product.collection.deleteMany({ _id: { $in: createdProductIds } });
    await Category.collection.deleteMany({ _id: { $in: createdCategoryIds } });
    await User.collection.deleteMany({ _id: { $in: createdUserIds } });
  });

  it('69. Successful COD confirmation commits inventory & coupon, preserves extra cart items, and keeps paymentStatus PENDING', async () => {
    const purchasedProduct = await createTestProduct(10, 100000);
    const extraProduct = await createTestProduct(10, 50000);
    const coupon = await Coupon.create({
      name: 'C45 Save',
      code: `C45S${Date.now().toString().slice(-6)}`,
      type: 'flat',
      value: 10000,
      minOrderAmount: 0,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000),
      totalUsageLimit: 5,
      perUserLimit: 2,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    createdCouponIds.push(coupon._id);

    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [
            {
              product: purchasedProduct._id,
              variantSku: purchasedProduct.variants[0].sku,
              quantity: 2,
            },
          ],
        },
      },
      { upsert: true },
    );

    const pendingOrder = await placePendingOrder({
      token: customerAToken,
      addressId: customerA.addresses[0]._id.toString(),
      couponCode: coupon.code,
      paymentMethod: 'cod',
    });

    // Simulate customer adding 1 more unit of same SKU + an unrelated item after placing pending order
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [
            {
              product: purchasedProduct._id,
              variantSku: purchasedProduct.variants[0].sku,
              quantity: 3,
            },
            { product: extraProduct._id, variantSku: extraProduct.variants[0].sku, quantity: 1 },
          ],
        },
      },
    );

    const confirmRes = await request(app)
      .post(`/api/v1/orders/${pendingOrder.orderId}/confirm-cod`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({});

    assert.equal(confirmRes.status, 200, JSON.stringify(confirmRes.body));
    assert.equal(confirmRes.body.data.status, ORDER_STATUSES.CONFIRMED);
    assert.equal(confirmRes.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);
    assert.equal(confirmRes.body.data.pricing.grandTotal, pendingOrder.pricing.grandTotal);

    // Stock remains 8 (reserved 2, NOT double-deducted)
    const freshProd = await Product.findById(purchasedProduct._id).lean();
    assert.equal(freshProd.variants[0].stock, 8);

    const invRes = await InventoryReservation.findOne({ order: pendingOrder.orderId }).lean();
    assert.equal(invRes.status, RESERVATION_STATUSES.COMMITTED);

    const usage = await CouponUsage.findOne({ order: pendingOrder.orderId }).lean();
    assert.equal(usage.status, COUPON_USAGE_STATUSES.REDEEMED);

    const freshCoupon = await Coupon.findById(coupon._id).lean();
    assert.equal(freshCoupon.usedCount, 1);
    assert.equal(freshCoupon.reservedCount, 0);

    // Cart keeps 1 unit of purchased SKU + 1 unit of unrelated item
    const freshCart = await Cart.findOne({ user: customerA._id }).lean();
    assert.equal(freshCart.items.length, 2);
    assert.equal(freshCart.items[0].quantity, 1);
    assert.equal(freshCart.items[1].product.toString(), extraProduct._id.toString());
  });

  it('70. Concurrent & duplicate COD confirmation requests are idempotent with no double side effects', async () => {
    const prod = await createTestProduct(10, 100000);
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      { $set: { items: [{ product: prod._id, variantSku: prod.variants[0].sku, quantity: 2 }] } },
      { upsert: true },
    );

    const pendingOrder = await placePendingOrder({
      token: customerAToken,
      addressId: customerA.addresses[0]._id.toString(),
      paymentMethod: 'cod',
    });

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/orders/${pendingOrder.orderId}/confirm-cod`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({}),
      request(app)
        .post(`/api/v1/orders/${pendingOrder.orderId}/confirm-cod`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({}),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.body.data.status, ORDER_STATUSES.CONFIRMED);
    assert.equal(r2.body.data.status, ORDER_STATUSES.CONFIRMED);

    const stored = await Order.findById(pendingOrder.orderId).lean();
    assert.equal(
      stored.statusHistory.filter((h) => h.newStatus === ORDER_STATUSES.CONFIRMED).length,
      1,
    );
  });

  it('71. Confirmation vs expiry race is mutually exclusive and rejects expired, online, and unauthorized orders', async () => {
    const prod = await createTestProduct(10, 100000);
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      { $set: { items: [{ product: prod._id, variantSku: prod.variants[0].sku, quantity: 2 }] } },
      { upsert: true },
    );

    const codOrder = await placePendingOrder({
      token: customerAToken,
      addressId: customerA.addresses[0]._id.toString(),
      paymentMethod: 'cod',
    });

    // Unauthorized user B cannot confirm customer A's order
    const unauthRes = await request(app)
      .post(`/api/v1/orders/${codOrder.orderId}/confirm-cod`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({});
    assert.equal(unauthRes.status, 404);

    // Expire codOrder via coordinated expiry
    const futureNow = new Date(Date.now() + 30 * 60_000);
    const exp = await expirePendingOrderById({ orderId: codOrder.orderId, now: futureNow });
    assert.equal(exp.expired, true);

    const afterExpiryConfirm = await request(app)
      .post(`/api/v1/orders/${codOrder.orderId}/confirm-cod`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({});
    assert.equal(afterExpiryConfirm.status, 409);
    assert.equal(afterExpiryConfirm.body.code, 'ORDER_RESERVATION_EXPIRED');

    // Online payment order cannot be confirmed via COD endpoint
    const onlineOrder = await placePendingOrder({
      token: customerAToken,
      addressId: customerA.addresses[0]._id.toString(),
      paymentMethod: 'online',
    });
    const onlineConfirm = await request(app)
      .post(`/api/v1/orders/${onlineOrder.orderId}/confirm-cod`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({});
    assert.equal(onlineConfirm.status, 400);
    assert.equal(onlineConfirm.body.code, 'ORDER_NOT_COD');
  });
});
