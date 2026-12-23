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
import Invoice from '../../src/models/invoice-model.js';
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
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { verifyCustomerRazorpayPayment } from '../../src/services/payment-verification-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 22: Manual Order Dispatch, Shipment Management & Customer Tracking', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let adminToken;
  let customerA;
  let customerAToken;
  let customerBToken;

  const KEY_SECRET = 'rzp_test_it_secret_c410';
  const signCheckout = (rzpOrderId, rzpPaymentId) =>
    createHmac('sha256', KEY_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const futureIstDate = (daysAhead = 5) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + daysAhead * 86400 * 1000));

  const createCustomer = async (label) => {
    const user = await User.create({
      name: `C410 ${label}`,
      email: `c410.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C410 ${label}`,
          phone: '9876543210',
          line1: '21 Sigra Colony',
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

  const createProduct = async (titleSuffix, price = 190000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C410 Cat ${suffix}`,
      slug: `c410-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C410 ${titleSuffix} ${suffix}`,
      slug: `c410-${titleSuffix.toLowerCase()}-${suffix}`,
      description: 'C410 integration test product',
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
      images: [{ key: 'products/prod-img-c410-thumb.webp', isPrimary: true, sortOrder: 0 }],
      variants: [
        {
          sku: `C410-SKU-${suffix}`.toUpperCase(),
          color: 'Royal Blue',
          colorKey: 'royal-blue',
          colorHex: '#1E3A8A',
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
      name: 'C410 Admin',
      email: `c410.admin.${Date.now()}@example.test`,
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
          'tax.taxPolicyApproved': true,
          'availability.maintenanceMode': false,
        },
      },
      { upsert: true },
    );

    const zone = await ShippingZone.create({
      name: `C410 Zone ${Date.now()}`,
      code: `C410_ZONE_${Date.now()}`,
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
      name: 'C410 Standard',
      code: `C410_STD_${Date.now()}`,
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
    customerBToken = b.token;

    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_c410';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
  });

  after(async () => {
    const orderIds = (
      await Order.find({ user: { $in: createdUserIds } })
        .select('_id')
        .lean()
    ).map((o) => o._id);
    await Payment.deleteMany({ order: { $in: orderIds } });
    await Invoice.collection.deleteMany({ order: { $in: orderIds } });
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
      { $set: { 'order.acceptOrders': false, 'tax.taxPolicyApproved': false } },
    );
  });

  it('82. Dispatches confirmed COD & paid online orders atomically, handles concurrent/idempotent/conflicting retries, and corrects shipment metadata', async () => {
    const prod = await createProduct('Kanjeevaram', 190000);
    const estDate = futureIstDate(5);
    const updatedEstDate = futureIstDate(7);

    // 1. Confirmed COD -> PROCESSING -> SHIPPED
    const codOrder = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.COD,
      idempotencyKey: `c410-cod-${Date.now()}`,
    });
    await confirmCodOrder({ orderId: codOrder.orderId, userId: customerA._id });

    // Dispatch directly from CONFIRMED must fail
    const premature = await request(app)
      .post(`/api/v1/admin/orders/${codOrder.orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courierName: 'Delhivery', trackingNumber: 'COD123' });
    assert.equal(premature.status, 409);

    // Move to PROCESSING
    const procRes = await request(app)
      .patch(`/api/v1/admin/orders/${codOrder.orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PROCESSING' });
    assert.equal(procRes.status, 200);

    // Customer tracking before dispatch -> shipment: null
    const preTrack = await request(app)
      .get(`/api/v1/orders/${codOrder.orderId}/tracking`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(preTrack.status, 200);
    assert.equal(preTrack.body.data.shipment, null);

    // Concurrent dispatch requests -> single SHIPPED transition, single history entry
    const [d1, d2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/orders/${codOrder.orderId}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          courierName: 'Delhivery',
          trackingNumber: 'GV-COD-1001',
          trackingUrl: 'https://www.delhivery.com/',
          estimatedDeliveryDate: estDate,
        }),
      request(app)
        .post(`/api/v1/admin/orders/${codOrder.orderId}/dispatch`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          courierName: 'Delhivery',
          trackingNumber: 'GV-COD-1001',
          trackingUrl: 'https://www.delhivery.com/',
          estimatedDeliveryDate: estDate,
        }),
    ]);
    assert.equal(d1.status, 200);
    assert.equal(d2.status, 200);

    const dbCod = await Order.findById(codOrder.orderId).lean();
    assert.equal(dbCod.status, ORDER_STATUSES.SHIPPED);
    assert.equal(dbCod.paymentStatus, PAYMENT_STATUSES.PENDING);
    assert.equal(dbCod.statusHistory.filter((h) => h.newStatus === 'SHIPPED').length, 1);
    const originalShippedAt = dbCod.shipment.shippedAt;

    // Conflicting dispatch retry -> 409 ORDER_ALREADY_DISPATCHED
    const conflict = await request(app)
      .post(`/api/v1/admin/orders/${codOrder.orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courierName: 'Delhivery', trackingNumber: 'GV-COD-DIFF' });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'ORDER_ALREADY_DISPATCHED');

    // Correct shipment metadata, preserve original shippedAt, verify audit history
    const corr = await request(app)
      .patch(`/api/v1/admin/orders/${codOrder.orderId}/shipment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        trackingNumber: 'GV-COD-1002',
        estimatedDeliveryDate: updatedEstDate,
        reason: 'Updated AWB from courier manifest',
      });
    assert.equal(corr.status, 200);
    assert.equal(corr.body.data.shipment.trackingNumber, 'GV-COD-1002');
    assert.equal(
      new Date(corr.body.data.shipment.shippedAt).toISOString(),
      new Date(originalShippedAt).toISOString(),
    );
    assert.equal(corr.body.data.shipment.correctionHistory.length, 1);

    // 2. Paid online order -> PROCESSING -> SHIPPED + Customer & Admin integration
    const onlineOrder = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      idempotencyKey: `c410-online-${Date.now()}`,
    });
    const rzpOrderId = `order_c410_it_${Date.now()}`;
    const rzpPaymentId = `pay_c410_it_${Date.now()}`;
    await initiateRazorpayPayment({
      orderId: onlineOrder.orderId,
      userId: customerA._id,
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
      userId: customerA._id,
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
    await request(app)
      .patch(`/api/v1/admin/orders/${onlineOrder.orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PROCESSING' });

    const onlineDispatch = await request(app)
      .post(`/api/v1/admin/orders/${onlineOrder.orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courierName: 'BlueDart',
        trackingNumber: 'BD-555000',
        trackingUrl: 'https://www.bluedart.com/',
        estimatedDeliveryDate: estDate,
      });
    assert.equal(onlineDispatch.status, 200);
    assert.equal(onlineDispatch.body.data.status, ORDER_STATUSES.SHIPPED);

    // Customer tracking, details, timeline & cross-customer isolation
    const custTrack = await request(app)
      .get(`/api/v1/orders/${onlineOrder.orderId}/tracking`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custTrack.status, 200);
    assert.equal(custTrack.body.data.shipment.trackingNumber, 'BD-555000');

    const crossTrack = await request(app)
      .get(`/api/v1/orders/${onlineOrder.orderId}/tracking`)
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(crossTrack.status, 404);

    const custDetail = await request(app)
      .get(`/api/v1/orders/${onlineOrder.orderId}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custDetail.status, 200);
    assert.equal(custDetail.body.data.shipment.courierName, 'BlueDart');
    assert.equal(custDetail.body.data.timeline.at(-1).status, ORDER_STATUSES.SHIPPED);

    // Admin stats reflect SHIPPED orders and inventory reservation remains COMMITTED
    const statsRes = await request(app)
      .get('/api/v1/admin/orders/stats')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.data.byStatus.SHIPPED >= 2);

    const resDoc = await InventoryReservation.findOne({ order: onlineOrder.orderId }).lean();
    assert.equal(resDoc.status, RESERVATION_STATUSES.COMMITTED);
  });
});
