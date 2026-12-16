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
import { releaseExpiredReservations } from '../../src/services/inventory-reservation-service.js';
import { expirePendingOrders } from '../../src/services/order-placement-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 16: Transactional Order Placement, Coupon Concurrency & Expiry', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdOrderIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let customerA;
  let customerAToken;
  let customerB;
  let customerBToken;

  const createCustomerWithAddress = async (label, pincode = '221001') => {
    const user = await User.create({
      name: `C44 ${label}`,
      email: `c44.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C44 ${label}`,
          phone: '9876543210',
          line1: '42 Dashashwamedh Road',
          line2: 'Floor 2',
          landmark: 'Near Ghat',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode,
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    createdUserIds.push(user._id);
    const token = createAccessToken(user);
    return { user, token, addressId: user.addresses[0]._id.toString() };
  };

  const createProductWithVariants = async (stock1 = 5, stock2 = 5, price = 100000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C44 Cat ${suffix}`,
      slug: `c44-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C44 Saree ${suffix}`,
      slug: `c44-saree-${suffix}`,
      description: 'Order placement integration product',
      category: cat._id,
      gender: 'women',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '5007',
      basePrice: price + 20000,
      discountPrice: price,
      minEffectivePrice: price,
      maxEffectivePrice: price,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      variants: [
        {
          color: 'Red',
          colorKey: 'red',
          size: 'FREE',
          sku: `C44-R-${suffix}`,
          stock: stock1,
          weightGrams: 500,
        },
        {
          color: 'Gold',
          colorKey: 'gold',
          size: 'FREE',
          sku: `C44-G-${suffix}`,
          stock: stock2,
          weightGrams: 500,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  const getPreviewFingerprint = async (token, payload) => {
    const res = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.checkoutFingerprint;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
    await ShippingRate.deleteMany({});
    await ShippingPincode.deleteMany({});
    await ShippingZone.deleteMany({});

    adminUser = await User.create({
      name: 'C44 Admin',
      email: `c44.admin.${Date.now()}@example.test`,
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
      name: 'UP Zone',
      code: `C44_UP_${Date.now()}`,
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
      name: 'Standard Delivery',
      code: `C44_STD_${Date.now()}`,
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
    customerB = b.user;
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

  it('64. Successful online & COD order placement, cart preservation, and historical snapshot immutability', async () => {
    const product = await createProductWithVariants(10, 10, 100000);
    const coupon = await Coupon.create({
      name: 'C44 Welcome',
      code: `C44W${Date.now().toString().slice(-6)}`,
      type: 'percent',
      value: 10,
      minOrderAmount: 0,
      maxDiscount: 50000,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000),
      totalUsageLimit: 10,
      perUserLimit: 5,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    createdCouponIds.push(coupon._id);

    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [{ product: product._id, variantSku: product.variants[0].sku, quantity: 2 }],
        },
      },
      { upsert: true },
    );

    const addrA = customerA.addresses[0]._id.toString();
    const fp = await getPreviewFingerprint(customerAToken, {
      addressId: addrA,
      shippingRateId: rateId,
      couponCode: coupon.code,
      paymentMethod: 'online',
    });

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c44-s64-online-${Date.now()}`)
      .send({
        addressId: addrA,
        shippingRateId: rateId,
        couponCode: coupon.code,
        paymentMethod: 'online',
        checkoutFingerprint: fp,
      });

    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    const { orderId, orderNumber, status, paymentStatus, pricing } = orderRes.body.data;
    createdOrderIds.push(orderId);

    assert.match(orderNumber, /^GV-\d{8}-\d{6}$/);
    assert.equal(status, ORDER_STATUSES.PENDING_PAYMENT);
    assert.equal(paymentStatus, PAYMENT_STATUSES.PENDING);
    assert.equal(pricing.merchandiseSubtotal, 200000);
    assert.equal(pricing.couponDiscount, 20000);
    assert.equal(pricing.grandTotal, 186000);

    // Cart must still be preserved while pending
    const cartDoc = await Cart.findOne({ user: customerA._id }).lean();
    assert.equal(cartDoc.items.length, 1);

    // Reservation and coupon usage exist in pending state
    const invRes = await InventoryReservation.findOne({ order: orderId }).lean();
    assert.equal(invRes.status, RESERVATION_STATUSES.ACTIVE);
    const coupUsage = await CouponUsage.findOne({ order: orderId }).lean();
    assert.equal(coupUsage.status, COUPON_USAGE_STATUSES.RESERVED);

    // Modify product price afterwards -> historical order snapshot must stay intact
    await Product.updateOne(
      { _id: product._id },
      { $set: { basePrice: 180000, discountPrice: 150000 } },
    );
    const storedOrder = await Order.findById(orderId).lean();
    assert.equal(storedOrder.pricingSnapshot.grandTotal, 186000);
    assert.equal(storedOrder.items[0].unitSalePrice, 100000);

    // Place pending COD order as well -> PENDING_COD_CONFIRMATION
    const fpCod = await getPreviewFingerprint(customerAToken, {
      addressId: addrA,
      shippingRateId: rateId,
      paymentMethod: 'cod',
    });
    const codRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c44-s64-cod-${Date.now()}`)
      .send({
        addressId: addrA,
        shippingRateId: rateId,
        paymentMethod: 'cod',
        checkoutFingerprint: fpCod,
      });
    assert.equal(codRes.status, 201, JSON.stringify(codRes.body));
    assert.equal(codRes.body.data.status, ORDER_STATUSES.PENDING_COD_CONFIRMATION);
    assert.equal(codRes.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);
    assert.equal(codRes.body.data.pricing.codCharge, 4000);
  });

  it('65. Concurrent overselling protection (5 stock, 2 buyers ordering 3 each -> 1 succeeds, 1 fails)', async () => {
    const product = await createProductWithVariants(5, 0, 100000);
    const sku = product.variants[0].sku;

    await Cart.findOneAndUpdate(
      { user: customerA._id },
      { $set: { items: [{ product: product._id, variantSku: sku, quantity: 3 }] } },
      { upsert: true },
    );
    await Cart.findOneAndUpdate(
      { user: customerB._id },
      { $set: { items: [{ product: product._id, variantSku: sku, quantity: 3 }] } },
      { upsert: true },
    );

    const addrA = customerA.addresses[0]._id.toString();
    const addrB = customerB.addresses[0]._id.toString();
    const [fpA, fpB] = await Promise.all([
      getPreviewFingerprint(customerAToken, {
        addressId: addrA,
        shippingRateId: rateId,
        paymentMethod: 'online',
      }),
      getPreviewFingerprint(customerBToken, {
        addressId: addrB,
        shippingRateId: rateId,
        paymentMethod: 'online',
      }),
    ]);

    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', `c44-race-a-${Date.now()}`)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          paymentMethod: 'online',
          checkoutFingerprint: fpA,
        }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerBToken}`)
        .set('Idempotency-Key', `c44-race-b-${Date.now()}`)
        .send({
          addressId: addrB,
          shippingRateId: rateId,
          paymentMethod: 'online',
          checkoutFingerprint: fpB,
        }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [201, 400]);

    const freshProduct = await Product.findById(product._id).lean();
    assert.equal(freshProduct.variants[0].stock, 2);
  });

  it('66. Concurrent duplicate Idempotency-Key creates 1 order and rejects conflicting payload with 409', async () => {
    const product = await createProductWithVariants(10, 0, 100000);
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [{ product: product._id, variantSku: product.variants[0].sku, quantity: 2 }],
        },
      },
      { upsert: true },
    );

    const addrA = customerA.addresses[0]._id.toString();
    const fp = await getPreviewFingerprint(customerAToken, {
      addressId: addrA,
      shippingRateId: rateId,
      paymentMethod: 'online',
    });
    const idemKey = `c44-dup-${Date.now()}`;

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', idemKey)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          paymentMethod: 'online',
          checkoutFingerprint: fp,
        }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', idemKey)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          paymentMethod: 'online',
          checkoutFingerprint: fp,
        }),
    ]);

    assert.ok([200, 201].includes(r1.status));
    assert.ok([200, 201].includes(r2.status));
    assert.equal(r1.body.data.orderId, r2.body.data.orderId);
    assert.equal(r1.body.data.orderNumber, r2.body.data.orderNumber);

    const freshProduct = await Product.findById(product._id).lean();
    assert.equal(freshProduct.variants[0].stock, 8);

    // Same key with different paymentMethod -> 409 ORDER_IDEMPOTENCY_CONFLICT
    const conflict = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        addressId: addrA,
        shippingRateId: rateId,
        paymentMethod: 'cod',
        checkoutFingerprint: fp,
      });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'ORDER_IDEMPOTENCY_CONFLICT');
  });

  it('67. Coupon total usage limit race and per-user limit race prevent double reservation', async () => {
    const product = await createProductWithVariants(20, 0, 100000);
    const sku = product.variants[0].sku;

    // Total limit = 1 across 2 customers
    const totalLimitCoupon = await Coupon.create({
      name: 'C44 Total1',
      code: `C44T1${Date.now().toString().slice(-5)}`,
      type: 'flat',
      value: 10000,
      minOrderAmount: 0,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000),
      totalUsageLimit: 1,
      perUserLimit: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    createdCouponIds.push(totalLimitCoupon._id);

    await Cart.findOneAndUpdate(
      { user: customerA._id },
      { $set: { items: [{ product: product._id, variantSku: sku, quantity: 1 }] } },
      { upsert: true },
    );
    await Cart.findOneAndUpdate(
      { user: customerB._id },
      { $set: { items: [{ product: product._id, variantSku: sku, quantity: 1 }] } },
      { upsert: true },
    );

    const addrA = customerA.addresses[0]._id.toString();
    const addrB = customerB.addresses[0]._id.toString();
    const [fpA, fpB] = await Promise.all([
      getPreviewFingerprint(customerAToken, {
        addressId: addrA,
        shippingRateId: rateId,
        couponCode: totalLimitCoupon.code,
        paymentMethod: 'online',
      }),
      getPreviewFingerprint(customerBToken, {
        addressId: addrB,
        shippingRateId: rateId,
        couponCode: totalLimitCoupon.code,
        paymentMethod: 'online',
      }),
    ]);

    const [t1, t2] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', `c44-tot1-a-${Date.now()}`)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          couponCode: totalLimitCoupon.code,
          paymentMethod: 'online',
          checkoutFingerprint: fpA,
        }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerBToken}`)
        .set('Idempotency-Key', `c44-tot1-b-${Date.now()}`)
        .send({
          addressId: addrB,
          shippingRateId: rateId,
          couponCode: totalLimitCoupon.code,
          paymentMethod: 'online',
          checkoutFingerprint: fpB,
        }),
    ]);

    assert.deepEqual([t1.status, t2.status].sort(), [201, 400]);

    // Per-user limit = 1 for customerA with two distinct idempotency keys concurrently
    const userLimitCoupon = await Coupon.create({
      name: 'C44 User1',
      code: `C44U1${Date.now().toString().slice(-5)}`,
      type: 'flat',
      value: 10000,
      minOrderAmount: 0,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000),
      totalUsageLimit: 10,
      perUserLimit: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    createdCouponIds.push(userLimitCoupon._id);

    const fpUser = await getPreviewFingerprint(customerAToken, {
      addressId: addrA,
      shippingRateId: rateId,
      couponCode: userLimitCoupon.code,
      paymentMethod: 'online',
    });

    const [u1, u2] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', `c44-usr1-1-${Date.now()}`)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          couponCode: userLimitCoupon.code,
          paymentMethod: 'online',
          checkoutFingerprint: fpUser,
        }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', `c44-usr1-2-${Date.now()}`)
        .send({
          addressId: addrA,
          shippingRateId: rateId,
          couponCode: userLimitCoupon.code,
          paymentMethod: 'online',
          checkoutFingerprint: fpUser,
        }),
    ]);

    assert.deepEqual([u1.status, u2.status].sort(), [201, 400]);
  });

  it('68. Pending order expiry orchestration releases inventory & coupon atomically and standalone sweeper skips linked orders', async () => {
    const product = await createProductWithVariants(6, 0, 100000);
    const coupon = await Coupon.create({
      name: 'C44 Exp',
      code: `C44EX${Date.now().toString().slice(-5)}`,
      type: 'flat',
      value: 10000,
      minOrderAmount: 0,
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000),
      totalUsageLimit: 5,
      perUserLimit: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });
    createdCouponIds.push(coupon._id);

    await Cart.findOneAndUpdate(
      { user: customerB._id },
      {
        $set: {
          items: [{ product: product._id, variantSku: product.variants[0].sku, quantity: 2 }],
        },
      },
      { upsert: true },
    );

    const addrB = customerB.addresses[0]._id.toString();
    const fp = await getPreviewFingerprint(customerBToken, {
      addressId: addrB,
      shippingRateId: rateId,
      couponCode: coupon.code,
      paymentMethod: 'online',
    });

    const createRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerBToken}`)
      .set('Idempotency-Key', `c44-exp-${Date.now()}`)
      .send({
        addressId: addrB,
        shippingRateId: rateId,
        couponCode: coupon.code,
        paymentMethod: 'online',
        checkoutFingerprint: fp,
      });
    assert.equal(createRes.status, 201);
    const { orderId } = createRes.body.data;

    // Backdate deadline so order is expired
    const futureNow = new Date(Date.now() + 30 * 60_000);

    // Standalone inventory sweeper must skip order-linked reservation
    const standalone = await releaseExpiredReservations({ now: futureNow });
    assert.equal(standalone.released, 0);

    // Coordinated pending-order expiry releases order, inventory, and coupon atomically
    const expRes = await expirePendingOrders({ now: futureNow });
    assert.ok(expRes.expired >= 1);

    const expiredOrder = await Order.findById(orderId).lean();
    assert.equal(expiredOrder.status, ORDER_STATUSES.CANCELLED);
    assert.equal(expiredOrder.cancellation.reason, 'reservation_expired');

    const freshProduct = await Product.findById(product._id).lean();
    assert.equal(freshProduct.variants[0].stock, 6);

    const freshCoupon = await Coupon.findById(coupon._id).lean();
    assert.equal(freshCoupon.reservedCount, 0);

    // Duplicate expiry run is safe (no double release)
    const expRes2 = await expirePendingOrders({ now: futureNow });
    assert.equal(expRes2.expired, 0);
  });
});
