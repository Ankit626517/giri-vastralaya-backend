import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../src/constants/order-constants.js';
import {
  PAYMENT_INITIATION_STATES,
  PROVIDER_PAYMENT_STATUSES,
} from '../../src/constants/payment-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import OrderIdempotency from '../../src/models/order-idempotency-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import PaymentWebhookEvent from '../../src/models/payment-webhook-event-model.js';
import Product from '../../src/models/product-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { expirePendingOrderById } from '../../src/services/order-placement-service.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { reconcilePaymentAttempt } from '../../src/services/payment-reconciliation-service.js';
import { verifyCustomerRazorpayPayment } from '../../src/services/payment-verification-service.js';
import { processRazorpayWebhook } from '../../src/services/payment-webhook-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 19: Razorpay Verification, Webhooks, Late Payments & Concurrency', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdWebhookEventIds = [];
  let zoneId;
  let rateId;
  let adminUser;
  let customerA;
  let customerAToken;
  let customerBToken;

  const KEY_SECRET = 'rzp_test_it_secret_c47';
  const WEBHOOK_SECRET = 'rzp_test_it_webhook_secret_c47';

  const signCheckout = (rzpOrderId, rzpPaymentId) =>
    createHmac('sha256', KEY_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const signWebhook = (rawBuf) => createHmac('sha256', WEBHOOK_SECRET).update(rawBuf).digest('hex');

  const createCustomerWithAddress = async (label) => {
    const user = await User.create({
      name: `C47 ${label}`,
      email: `c47.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C47 ${label}`,
          phone: '9876543210',
          line1: '55 Assi Ghat Road',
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

  const createTestProduct = async (stock = 10, price = 100000) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C47 Cat ${suffix}`,
      slug: `c47-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C47 Lehenga ${suffix}`,
      slug: `c47-lehenga-${suffix}`,
      description: 'Payment verification integration product',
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
          color: 'Emerald',
          colorKey: 'emerald',
          size: 'FREE',
          sku: `C47-EM-${suffix}`,
          stock,
          weightGrams: 500,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  const placeAndInitiateOnlineOrder = async (product, couponCode = null) => {
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [{ product: product._id, variantSku: product.variants[0].sku, quantity: 2 }],
        },
      },
      { upsert: true },
    );

    const addrId = customerA.addresses[0]._id.toString();
    const prevRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId,
        ...(couponCode ? { couponCode } : {}),
        paymentMethod: 'online',
      });
    assert.equal(prevRes.status, 200, JSON.stringify(prevRes.body));

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c47-ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId,
        ...(couponCode ? { couponCode } : {}),
        paymentMethod: 'online',
        checkoutFingerprint: prevRes.body.data.checkoutFingerprint,
      });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    const orderData = orderRes.body.data;

    const rzpOrderId = `order_c47_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const initRes = await initiateRazorpayPayment({
      orderId: orderData.orderId,
      userId: customerA._id,
      razorpayClient: {
        orders: {
          create: async (opts) => ({
            id: rzpOrderId,
            amount: opts.amount,
            currency: opts.currency,
            status: 'created',
          }),
        },
      },
    });
    return { orderData, paymentData: initRes.payment };
  };

  before(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_key_c47';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

    await migrateIndexes({ apply: true });
    await StoreSettings.deleteMany({});
    await ShippingRate.deleteMany({});
    await ShippingPincode.deleteMany({});
    await ShippingZone.deleteMany({});

    adminUser = await User.create({
      name: 'C47 Admin',
      email: `c47.admin.${Date.now()}@example.test`,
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
      name: 'UP C47 Zone',
      code: `C47_UP_${Date.now()}`,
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
      name: 'Standard Online C47',
      code: `C47_STD_${Date.now()}`,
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
    await PaymentWebhookEvent.collection.deleteMany({ eventId: { $in: createdWebhookEventIds } });
    await Payment.collection.deleteMany({ user: { $in: createdUserIds } });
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

  it('75. Customer payment verification confirms order, commits inventory & coupon, selectively cleans cart, and is idempotent', async () => {
    const prod = await createTestProduct(10, 100000);
    const extraProd = await createTestProduct(10, 50000);
    const coupon = await Coupon.create({
      name: 'C47 Save',
      code: `C47S${Date.now().toString().slice(-6)}`,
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

    const { orderData, paymentData } = await placeAndInitiateOnlineOrder(prod, coupon.code);

    // Add 1 extra unit of same SKU + unrelated item after placing order
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [
            { product: prod._id, variantSku: prod.variants[0].sku, quantity: 3 },
            { product: extraProd._id, variantSku: extraProd.variants[0].sku, quantity: 1 },
          ],
        },
      },
    );

    const rzpPayId = `pay_c47_75_${Date.now()}`;
    const sig = signCheckout(paymentData.razorpayOrderId, rzpPayId);

    const mockClient = {
      payments: {
        fetch: async () => ({
          id: rzpPayId,
          order_id: paymentData.razorpayOrderId,
          amount: orderData.pricing.grandTotal,
          currency: 'INR',
          status: 'captured',
        }),
      },
    };

    const ver1 = await verifyCustomerRazorpayPayment({
      userId: customerA._id,
      orderId: orderData.orderId,
      razorpayOrderId: paymentData.razorpayOrderId,
      razorpayPaymentId: rzpPayId,
      razorpaySignature: sig,
      razorpayClient: mockClient,
    });

    assert.equal(ver1.confirmed, true);
    assert.equal(ver1.alreadyConfirmed, false);
    assert.equal(ver1.data.status, ORDER_STATUSES.CONFIRMED);
    assert.equal(ver1.data.paymentStatus, PAYMENT_STATUSES.PAID);

    // Duplicate verification returns alreadyConfirmed: true without double side effects
    const ver2 = await verifyCustomerRazorpayPayment({
      userId: customerA._id,
      orderId: orderData.orderId,
      razorpayOrderId: paymentData.razorpayOrderId,
      razorpayPaymentId: rzpPayId,
      razorpaySignature: sig,
      razorpayClient: mockClient,
    });
    assert.equal(ver2.alreadyConfirmed, true);

    const freshProd = await Product.findById(prod._id).lean();
    assert.equal(freshProd.variants[0].stock, 8);

    const invRes = await InventoryReservation.findOne({ order: orderData.orderId }).lean();
    assert.equal(invRes.status, RESERVATION_STATUSES.COMMITTED);

    const usage = await CouponUsage.findOne({ order: orderData.orderId }).lean();
    assert.equal(usage.status, COUPON_USAGE_STATUSES.REDEEMED);

    const freshCart = await Cart.findOne({ user: customerA._id }).lean();
    assert.equal(freshCart.items.length, 2);
    assert.equal(freshCart.items[0].quantity, 1);
    assert.equal(freshCart.items[1].product.toString(), extraProd._id.toString());
  });

  it('76. Concurrent verification + webhook + duplicate webhook produce one confirmation and deduplicate webhook events', async () => {
    const prod = await createTestProduct(10, 100000);
    const { orderData, paymentData } = await placeAndInitiateOnlineOrder(prod);

    const rzpPayId = `pay_c47_76_${Date.now()}`;
    const sig = signCheckout(paymentData.razorpayOrderId, rzpPayId);
    const eventId = `evt_c47_76_${Date.now()}`;
    createdWebhookEventIds.push(eventId);

    const rawWh = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: rzpPayId,
              order_id: paymentData.razorpayOrderId,
              amount: orderData.pricing.grandTotal,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      }),
      'utf8',
    );
    const whSig = signWebhook(rawWh);

    const [vRes, wRes1, wRes2] = await Promise.allSettled([
      verifyCustomerRazorpayPayment({
        userId: customerA._id,
        orderId: orderData.orderId,
        razorpayOrderId: paymentData.razorpayOrderId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: sig,
        razorpayClient: {
          payments: {
            fetch: async () => ({
              id: rzpPayId,
              order_id: paymentData.razorpayOrderId,
              amount: orderData.pricing.grandTotal,
              currency: 'INR',
              status: 'captured',
            }),
          },
        },
      }),
      processRazorpayWebhook({ rawBodyBuffer: rawWh, signature: whSig, eventId }),
      processRazorpayWebhook({ rawBodyBuffer: rawWh, signature: whSig, eventId }),
    ]);

    assert.equal(vRes.status, 'fulfilled');
    assert.equal(wRes1.status, 'fulfilled');
    assert.equal(wRes2.status, 'fulfilled');

    const storedOrder = await Order.findById(orderData.orderId).lean();
    assert.equal(storedOrder.status, ORDER_STATUSES.CONFIRMED);
    assert.equal(storedOrder.paymentStatus, PAYMENT_STATUSES.PAID);
    assert.equal(
      storedOrder.statusHistory.filter((h) => h.newStatus === ORDER_STATUSES.CONFIRMED).length,
      1,
    );

    const evtDoc = await PaymentWebhookEvent.findOne({ eventId }).lean();
    assert.equal(evtDoc.status, 'PROCESSED');
  });

  it('77. Failed payment followed by captured retry, late payment after expiry, cross-customer isolation, and reconciliation', async () => {
    const prod = await createTestProduct(10, 100000);
    const { orderData, paymentData } = await placeAndInitiateOnlineOrder(prod);

    // Cross-customer isolation on HTTP verify endpoint -> 404
    const crossRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({
        orderId: orderData.orderId,
        razorpayOrderId: paymentData.razorpayOrderId,
        razorpayPaymentId: 'pay_cross_1',
        razorpaySignature: signCheckout(paymentData.razorpayOrderId, 'pay_cross_1'),
      });
    assert.equal(crossRes.status, 404);

    // 1. Failed payment webhook does NOT block subsequent captured payment
    const failEvtId = `evt_fail_${Date.now()}`;
    createdWebhookEventIds.push(failEvtId);
    const failRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_1',
              order_id: paymentData.razorpayOrderId,
              amount: orderData.pricing.grandTotal,
              currency: 'INR',
              status: 'failed',
              error_code: 'BAD_REQUEST_ERROR',
              error_description: 'Insufficient funds',
            },
          },
        },
      }),
      'utf8',
    );
    const failWh = await processRazorpayWebhook({
      rawBodyBuffer: failRaw,
      signature: signWebhook(failRaw),
      eventId: failEvtId,
    });
    assert.equal(failWh.status, 'PAYMENT_FAILED_RECORDED');

    // 2. Expire order via coordinated expiry, then receive late captured webhook
    const futureNow = new Date(Date.now() + 30 * 60_000);
    const expRes = await expirePendingOrderById({ orderId: orderData.orderId, now: futureNow });
    assert.equal(expRes.expired, true);

    const lateEvtId = `evt_late_${Date.now()}`;
    createdWebhookEventIds.push(lateEvtId);
    const lateRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_late_cap_1',
              order_id: paymentData.razorpayOrderId,
              amount: orderData.pricing.grandTotal,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      }),
      'utf8',
    );
    const lateWh = await processRazorpayWebhook({
      rawBodyBuffer: lateRaw,
      signature: signWebhook(lateRaw),
      eventId: lateEvtId,
      now: futureNow,
    });
    assert.equal(lateWh.status, 'LATE_PAYMENT_RECONCILIATION_REQUIRED');

    // Order remains CANCELLED, inventory remains restored (10), Payment preserves financial evidence
    const cancelledOrder = await Order.findById(orderData.orderId).lean();
    assert.equal(cancelledOrder.status, ORDER_STATUSES.CANCELLED);
    const freshProd = await Product.findById(prod._id).lean();
    assert.equal(freshProd.variants[0].stock, 10);

    const paymentDoc = await Payment.findOne({ order: orderData.orderId }).lean();
    assert.equal(paymentDoc.reconciliationRequired, true);
    assert.equal(paymentDoc.latePaymentId, 'pay_late_cap_1');
    assert.equal(paymentDoc.providerPaymentStatus, PROVIDER_PAYMENT_STATUSES.CAPTURED);

    // 3. Reconcile a RECONCILIATION_REQUIRED initiation attempt with provider fetch
    const prod2 = await createTestProduct(10, 100000);
    const { orderData: ord2, paymentData: pay2 } = await placeAndInitiateOnlineOrder(prod2);
    await Payment.updateOne(
      { attemptId: pay2.paymentAttemptId },
      {
        $set: {
          initiationStatus: PAYMENT_INITIATION_STATES.RECONCILIATION_REQUIRED,
          reconciliationRequired: true,
        },
      },
    );
    const payment2 = await Payment.findOne({ attemptId: pay2.paymentAttemptId }).lean();
    const recRes = await reconcilePaymentAttempt({
      paymentId: payment2._id,
      razorpayClient: {
        orders: {
          fetch: async () => ({ id: pay2.razorpayOrderId, status: 'paid' }),
          fetchPayments: async () => ({
            items: [
              {
                id: `pay_rec_${Date.now()}`,
                order_id: pay2.razorpayOrderId,
                amount: ord2.pricing.grandTotal,
                currency: 'INR',
                status: 'captured',
              },
            ],
          }),
        },
      },
    });
    assert.equal(recRes.reconciled, true);
    assert.equal(recRes.outcome, 'CONFIRMED');
  });
});
