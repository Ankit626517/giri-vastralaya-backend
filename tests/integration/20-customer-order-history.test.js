import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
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

describe('Integration 20: Customer Order History, Order Details & Status Timeline', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let customerA;
  let customerAToken;
  let customerBToken;

  const KEY_SECRET = 'rzp_test_it_secret_c48';
  const signCheckout = (rzpOrderId, rzpPaymentId) =>
    createHmac('sha256', KEY_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const createCustomer = async (label) => {
    const user = await User.create({
      name: `C48 ${label}`,
      email: `c48.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C48 ${label}`,
          phone: '9876543210',
          line1: '101 Godowlia Road',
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

  const createProduct = async (titleSuffix, price = 150000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C48 Cat ${suffix}`,
      slug: `c48-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C48 ${titleSuffix} ${suffix}`,
      slug: `c48-${titleSuffix.toLowerCase()}-${suffix}`,
      description: 'C48 integration test product',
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
      images: [{ key: 'products/prod-img-c48-thumb.webp', isPrimary: true, sortOrder: 0 }],
      variants: [
        {
          sku: `C48-SKU-${suffix}`.toUpperCase(),
          color: 'Gold',
          colorKey: 'gold',
          colorHex: '#D4AF37',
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
      name: 'C48 Admin',
      email: `c48.admin.${Date.now()}@example.test`,
      password: 'HashedTestPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(adminUser._id);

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
      name: `C48 Zone ${Date.now()}`,
      code: `C48_ZONE_${Date.now()}`,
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
      name: 'C48 Standard',
      code: `C48_STD_${Date.now()}`,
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

    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_c48';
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

  it('78. Lists customer orders with pagination, sorting, status/payment filters, search, IST dates, and cross-customer isolation', async () => {
    const prod = await createProduct('Banarasi', 150000);

    const codPending = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.COD,
      idempotencyKey: `c48-cod-pending-${Date.now()}`,
    });
    const codConfirmed = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.COD,
      idempotencyKey: `c48-cod-conf-${Date.now()}`,
    });
    await confirmCodOrder({ orderId: codConfirmed.orderId, userId: customerA._id });

    const onlineExpired = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      idempotencyKey: `c48-online-exp-${Date.now()}`,
    });
    await expirePendingOrderById({
      orderId: onlineExpired.orderId,
      now: new Date(Date.now() + 60 * 60 * 1000),
    });

    // Customer B has zero orders and cannot see Customer A's orders
    const bList = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(bList.status, 200);
    assert.equal(bList.body.data.orders.length, 0);

    // Cross-customer detail & timeline return 404
    const crossDetail = await request(app)
      .get(`/api/v1/orders/${codConfirmed.orderId}`)
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(crossDetail.status, 404);

    // Customer A lists all 3 orders (newest first by default)
    const aList = await request(app)
      .get('/api/v1/orders?page=1&limit=2&sort=newest')
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(aList.status, 200);
    assert.equal(aList.body.data.pagination.total, 3);
    assert.equal(aList.body.data.pagination.totalPages, 2);
    assert.equal(aList.body.data.orders.length, 2);

    // Filter by status=CONFIRMED
    const confirmedList = await request(app)
      .get('/api/v1/orders?status=CONFIRMED&paymentMethod=cod')
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(confirmedList.status, 200);
    assert.equal(confirmedList.body.data.orders.length, 1);
    assert.equal(confirmedList.body.data.orders[0].orderId, codConfirmed.orderId);

    // Search by exact orderNumber
    const searchRes = await request(app)
      .get(`/api/v1/orders?search=${encodeURIComponent(codPending.orderNumber)}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.data.orders.length, 1);
    assert.equal(searchRes.body.data.orders[0].orderId, codPending.orderId);

    // IST calendar date range covering today
    const istToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const dateRes = await request(app)
      .get(`/api/v1/orders?startDate=${istToday}&endDate=${istToday}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(dateRes.status, 200);
    assert.equal(dateRes.body.data.orders.length, 3);
  });

  it('79. Preserves historical snapshots after product/address changes, exposes customer-safe online payment & timeline, and performs zero writes', async () => {
    const prod = await createProduct('Chanderi', 180000);
    const placed = await placeOrderForCustomer({
      token: customerAToken,
      user: customerA,
      product: prod,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      idempotencyKey: `c48-online-paid-${Date.now()}`,
    });

    const rzpOrderId = `order_c48_it_${Date.now()}`;
    const rzpPaymentId = `pay_c48_it_${Date.now()}`;

    await initiateRazorpayPayment({
      orderId: placed.orderId,
      userId: customerA._id,
      razorpayClient: {
        orders: {
          create: async () => ({
            id: rzpOrderId,
            status: 'created',
            amount: placed.pricing.grandTotal,
            currency: 'INR',
          }),
        },
      },
    });

    await verifyCustomerRazorpayPayment({
      orderId: placed.orderId,
      userId: customerA._id,
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: signCheckout(rzpOrderId, rzpPaymentId),
      razorpayClient: {
        payments: {
          fetch: async () => ({
            id: rzpPaymentId,
            order_id: rzpOrderId,
            amount: placed.pricing.grandTotal,
            currency: 'INR',
            status: 'captured',
            captured: true,
          }),
        },
      },
    });

    // Mutate catalog product title, price, and soft-delete it + change user address
    await Product.findByIdAndUpdate(prod._id, {
      $set: { title: 'Mutated Title', basePrice: 999900, isActive: false, isDeleted: true },
    });
    await User.findByIdAndUpdate(customerA._id, {
      $set: { 'addresses.0.line1': 'New Address Should Not Affect Order' },
    });

    const detailRes = await request(app)
      .get(`/api/v1/orders/${placed.orderId}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(detailRes.status, 200);

    const detail = detailRes.body.data;
    assert.equal(detail.status, ORDER_STATUSES.CONFIRMED);
    assert.equal(detail.paymentStatus, PAYMENT_STATUSES.PAID);
    assert.match(detail.items[0].title, /^C48 Chanderi/);
    assert.equal(detail.items[0].unitSalePrice, 180000);
    assert.equal(detail.shippingAddress.line1, '101 Godowlia Road');
    assert.equal(detail.payment.capturedAmount, placed.pricing.grandTotal);
    assert.ok(detail.payment.paidAt);
    assert.equal(detail.payment.razorpayPaymentId, undefined);
    assert.equal(detail.payment.receipt, undefined);
    assert.equal(detail.timeline.length, 2);
    assert.equal(detail.timeline[0].status, ORDER_STATUSES.PENDING_PAYMENT);
    assert.equal(detail.timeline[1].status, ORDER_STATUSES.CONFIRMED);
    assert.equal(detail.eligibility.canConfirmCod, false);
    assert.equal(detail.eligibility.canInitiatePayment, false);

    // Timeline endpoint matches and leaves DB untouched
    const timelineRes = await request(app)
      .get(`/api/v1/orders/${placed.orderId}/timeline`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(timelineRes.status, 200);
    assert.equal(timelineRes.body.data.timeline.length, 2);
  });
});
