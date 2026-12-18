import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import OrderIdempotency from '../../src/models/order-idempotency-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { confirmCodOrder } from '../../src/services/cod-confirmation-service.js';
import { expirePendingOrderById } from '../../src/services/order-placement-service.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { verifyCustomerRazorpayPayment } from '../../src/services/payment-verification-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 21: Admin Order Management, Statistics & Controlled Status Transitions', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let adminToken;
  let customerA;
  let customerAToken;
  let customerB;
  let customerBToken;

  const KEY_SECRET = 'rzp_test_it_secret_c49';
  const signCheckout = (rzpOrderId, rzpPaymentId) =>
    createHmac('sha256', KEY_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const createCustomer = async (label) => {
    const user = await User.create({
      name: `C49 ${label}`,
      email: `c49.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C49 ${label}`,
          phone: '9876543210',
          line1: '108 Kabir Chaura',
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
    return { user, token: createAccessToken(user) };
  };

  const createProduct = async (titleSuffix, price = 160000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C49 Cat ${suffix}`,
      slug: `c49-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C49 ${titleSuffix} ${suffix}`,
      slug: `c49-${titleSuffix.toLowerCase()}-${suffix}`,
      description: 'C49 integration test product',
      category: cat._id,
      gender: 'women',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '5007',
      basePrice: price,
      discountPrice: null,
      minEffectivePrice: price,
      maxEffectivePrice: price,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      images: [{ key: 'products/prod-img-c49-thumb.webp', isPrimary: true, sortOrder: 0 }],
      variants: [
        {
          sku: `C49-SKU-${suffix}`.toUpperCase(),
          color: 'Crimson',
          colorKey: 'crimson',
          colorHex: '#DC143C',
          size: 'FREE',
          stock: 20,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  const placeOrderForCustomer = async ({ token, user, product, paymentMethod, idempotencyKey }) => {
    await Cart.findOneAndUpdate(
      { user: user._id },
      {
        $set: {
          items: [
            {
              product: product._id,
              variantSku: product.variants[0].sku,
              quantity: 1,
              addedAt: new Date(),
            },
          ],
        },
      },
      { upsert: true },
    );

    const addressId = user.addresses[0]._id.toString();
    const previewRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        addressId,
        shippingRateId: rateId.toString(),
        paymentMethod,
      });
    assert.equal(previewRes.status, 200);

    const placeRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({
        addressId,
        shippingRateId: rateId.toString(),
        paymentMethod,
        checkoutFingerprint: previewRes.body.data.checkoutFingerprint,
      });
    assert.equal(placeRes.status, 201);
    return placeRes.body.data;
  };

  before(async () => {
    await migrateIndexes();

    adminUser = await User.create({
      name: 'C49 Admin',
      email: `c49.admin.${Date.now()}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(adminUser._id);
    adminToken = createAccessToken(adminUser);

    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      {
        $set: {
          'order.acceptOrders': true,
          'order.minOrderAmount': 10000,
          'order.maxOrderAmount': 10000000,
          'order.allowCancellation': true,
          'payment.codEnabled': true,
          'payment.onlinePaymentEnabled': true,
          'payment.codExtraCharge': 5000,
          'shipping.standardShippingCharge': 5000,
          'shipping.freeShippingEnabled': false,
          'tax.taxPricingMode': 'inclusive',
          'availability.maintenanceMode': false,
        },
      },
      { upsert: true },
    );

    const zone = await ShippingZone.create({
      name: `C49 Zone ${Date.now()}`,
      code: `C49_ZONE_${Date.now()}`,
      scope: 'pincodes',
      priority: 10,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    zoneId = zone._id;

    await ShippingPincode.findOneAndUpdate(
      { pincode: '221001' },
      {
        $set: {
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          shippingZone: zoneId,
          isServiceable: true,
          codAvailable: true,
          isActive: true,
          createdBy: adminUser._id,
          updatedBy: adminUser._id,
        },
      },
      { upsert: true },
    );

    const rate = await ShippingRate.create({
      shippingZone: zoneId,
      name: 'C49 Standard',
      code: `C49_STD_${Date.now()}`,
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 5000,
      freeShippingEligible: false,
      codAvailable: true,
      minDeliveryDays: 2,
      maxDeliveryDays: 4,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    rateId = rate._id;

    const a = await createCustomer('Alpha');
    customerA = a.user;
    customerAToken = a.token;

    const b = await createCustomer('Beta');
    customerB = b.user;
    customerBToken = b.token;

    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_c49';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
  });

  after(async () => {
    const orderIds = (
      await Order.find({ user: { $in: createdUserIds } })
        .select('_id')
        .lean()
    ).map((o) => o._id);
    await Payment.deleteMany({ order: { $in: orderIds } });
    await InventoryReservation.deleteMany({ order: { $in: orderIds } });
    await OrderIdempotency.deleteMany({ user: { $in: createdUserIds } });
    await Order.deleteMany({ _id: { $in: orderIds } });
    await Cart.deleteMany({ user: { $in: createdUserIds } });
    await Product.deleteMany({ _id: { $in: createdProductIds } });
    await Category.deleteMany({ _id: { $in: createdCategoryIds } });
    await ShippingRate.deleteMany({ _id: rateId });
    await ShippingPincode.deleteMany({ shippingZone: zoneId });
    await ShippingZone.deleteMany({ _id: zoneId });
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      { $set: { 'order.acceptOrders': false } },
    );
  });

  it('80. Admin lists orders across customers, filters/searches, views stats, inspects operational details/timeline, and rejects customer tokens', async () => {
    const prod = await createProduct('Organza', 160000);

    const codOrder = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.COD,
      idempotencyKey: `c49-cod-${Date.now()}`,
    });
    await confirmCodOrder({ orderId: codOrder.orderId, userId: customerA._id });

    const expiredOrder = await placeOrderForCustomer({
      token: customerBToken,
      user: customerB,
      product: prod,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      idempotencyKey: `c49-exp-${Date.now()}`,
    });
    await expirePendingOrderById({
      orderId: expiredOrder.orderId,
      now: new Date(Date.now() + 60 * 60 * 1000),
    });

    // Customer token rejected on admin endpoints
    const custDenied = await request(app)
      .get('/api/v1/admin/orders')
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custDenied.status, 403);

    // Admin lists orders across both customers
    const listRes = await request(app)
      .get('/api/v1/admin/orders?page=1&limit=20&sort=newest')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.pagination.total >= 2);

    // Search by customer snapshot name
    const searchRes = await request(app)
      .get('/api/v1/admin/orders?search=C49%20Alpha')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.data.orders.some((o) => o.orderId === codOrder.orderId));

    // Stats endpoint
    const istToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const statsRes = await request(app)
      .get(`/api/v1/admin/orders/stats?startDate=${istToday}&endDate=${istToday}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.data.totalOrders >= 2);
    assert.ok(statsRes.body.data.byStatus.CONFIRMED >= 1);
    assert.ok(statsRes.body.data.expiredOrders >= 1);

    // Details & timeline
    const detailRes = await request(app)
      .get(`/api/v1/admin/orders/${codOrder.orderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.customer.name, 'C49 Alpha');
    assert.equal(detailRes.body.data.timeline.length, 2);

    const timelineRes = await request(app)
      .get(`/api/v1/admin/orders/${codOrder.orderId}/timeline`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(timelineRes.status, 200);
    assert.equal(timelineRes.body.data.timeline[1].actorType, 'customer');
  });

  it('81. Transitions confirmed COD and paid online orders to PROCESSING atomically, rejects invalid transitions, preserves financial/inventory state, and keeps customer GETs consistent', async () => {
    const prod = await createProduct('Tussar', 170000);

    // 1. Confirmed COD order -> PROCESSING
    const codOrder = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.COD,
      idempotencyKey: `c49-cod-proc-${Date.now()}`,
    });
    await confirmCodOrder({ orderId: codOrder.orderId, userId: customerA._id });

    const codPatch = await request(app)
      .patch(`/api/v1/admin/orders/${codOrder.orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PROCESSING', reason: 'Packed for dispatch prep' });
    assert.equal(codPatch.status, 200);
    assert.equal(codPatch.body.data.status, ORDER_STATUSES.PROCESSING);
    assert.equal(codPatch.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);

    // 2. Confirmed paid online order -> PROCESSING + concurrent/idempotent replay
    const onlineOrder = await placeOrderForCustomer({
      token: customerBToken,
      user: customerB,
      product: prod,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      idempotencyKey: `c49-online-proc-${Date.now()}`,
    });
    const rzpOrderId = `order_c49_it_${Date.now()}`;
    const rzpPaymentId = `pay_c49_it_${Date.now()}`;
    await initiateRazorpayPayment({
      orderId: onlineOrder.orderId,
      userId: customerB._id,
      razorpayClient: {
        orders: {
          create: async () => ({
            id: rzpOrderId,
            status: 'created',
            amount: onlineOrder.pricing.grandTotal,
            currency: 'INR',
          }),
        },
      },
    });
    await verifyCustomerRazorpayPayment({
      orderId: onlineOrder.orderId,
      userId: customerB._id,
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: signCheckout(rzpOrderId, rzpPaymentId),
      razorpayClient: {
        payments: {
          fetch: async () => ({
            id: rzpPaymentId,
            order_id: rzpOrderId,
            amount: onlineOrder.pricing.grandTotal,
            currency: 'INR',
            status: 'captured',
            captured: true,
          }),
        },
      },
    });

    const [p1, p2] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/orders/${onlineOrder.orderId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'PROCESSING' }),
      request(app)
        .patch(`/api/v1/admin/orders/${onlineOrder.orderId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'PROCESSING' }),
    ]);
    assert.ok([p1.status, p2.status].every((s) => s === 200 || s === 409));

    // Verify only one PROCESSING transition entry in statusHistory and inventory reservation remains COMMITTED
    const dbOnline = await Order.findById(onlineOrder.orderId).lean();
    assert.equal(dbOnline.status, ORDER_STATUSES.PROCESSING);
    assert.equal(dbOnline.paymentStatus, PAYMENT_STATUSES.PAID);
    assert.equal(
      dbOnline.statusHistory.filter((h) => h.newStatus === ORDER_STATUSES.PROCESSING).length,
      1,
    );
    const resDoc = await InventoryReservation.findOne({ order: onlineOrder.orderId }).lean();
    assert.equal(resDoc.status, RESERVATION_STATUSES.COMMITTED);

    // Invalid transition from PROCESSING -> DELIVERED rejected
    const badTrans = await request(app)
      .patch(`/api/v1/admin/orders/${onlineOrder.orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DELIVERED' });
    assert.equal(badTrans.status, 409);

    // Customer order history & details reflect PROCESSING cleanly
    const custDetail = await request(app)
      .get(`/api/v1/orders/${onlineOrder.orderId}`)
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(custDetail.status, 200);
    assert.equal(custDetail.body.data.status, ORDER_STATUSES.PROCESSING);
  });
});
