import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import Product from '../../src/models/product-model.js';
import RefundObligation from '../../src/models/refund-obligation-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { confirmCodOrder } from '../../src/services/cod-confirmation-service.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { verifyCustomerRazorpayPayment } from '../../src/services/payment-verification-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 24: Order Cancellation, Policy Enforcement & Coupon Restoration', () => {
  const createdUserIds = [];
  let categoryId;
  let productId;
  let variantId;
  let zoneId;
  let rateId;
  let adminUser;
  let adminToken;
  let customerA;
  let customerAToken;
  let customerBToken;

  const KEY_SECRET = 'rzp_test_it_secret_c412';
  const signCheckout = (rzpOrderId, rzpPaymentId) =>
    createHmac('sha256', KEY_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const createCustomer = async (label) => {
    const user = await User.create({
      name: `C412 ${label}`,
      email: `c412.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C412 ${label}`,
          phone: '9876543210',
          line1: '10 Dashashwamedh Road',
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
    return user;
  };

  const placeTestOrder = async ({
    user,
    token,
    paymentMethod = PAYMENT_METHODS.COD,
    couponCode = null,
    quantity = 1,
  }) => {
    await Cart.findOneAndUpdate(
      { user: user._id },
      { $set: { items: [{ product: productId, variantSku: 'GV-C412-S24-M', quantity }] } },
      { upsert: true, returnDocument: 'after' },
    );

    const addrId = user.addresses[0]._id.toString();
    const previewRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod,
        ...(couponCode ? { couponCode } : {}),
      });
    assert.equal(previewRes.status, 200, JSON.stringify(previewRes.body));

    const placeRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `c412-s24-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod,
        checkoutFingerprint: previewRes.body.data.checkoutFingerprint,
        ...(couponCode ? { couponCode } : {}),
      });
    assert.equal(placeRes.status, 201, JSON.stringify(placeRes.body));
    return placeRes.body.data;
  };

  before(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_c412';
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    await migrateIndexes({ apply: true });

    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      {
        $set: {
          order: {
            acceptOrders: true,
            minOrderAmount: 0,
            maxOrderAmount: null,
            allowCancellation: true,
          },
          payment: { codEnabled: true, onlinePaymentEnabled: true, codExtraCharge: 0 },
          shipping: {
            standardShippingCharge: 0,
            freeShippingEnabled: false,
            freeShippingThreshold: null,
          },
          tax: {
            gstRegistered: false,
            taxPricingMode: 'inclusive',
            taxPolicyApproved: true,
            shippingTaxMode: 'exempt',
            codTaxMode: 'exempt',
            roundingMode: 'rate_group_half_up',
            invoicePrefix: 'GV',
          },
          availability: { maintenanceMode: false, maintenanceMessage: '' },
        },
      },
      { upsert: true },
    );

    const cat = await Category.create({
      name: 'C412 Suite 24',
      slug: `c412-s24-${Date.now()}`,
      isActive: true,
      isDeleted: false,
    });
    categoryId = cat._id;

    const prod = await Product.create({
      title: 'C412 Cotton Kurta',
      slug: `c412-kurta-${Date.now()}`,
      description: 'Test kurta for C4.12 cancellation integration suite',
      category: categoryId,
      basePrice: 120000,
      gender: 'unisex',
      fabric: 'Cotton',
      fit: 'regular',
      isActive: true,
      isDeleted: false,
      gstPercent: 5,
      hsnCode: '6205',
      imageKeys: ['products/c412-kurta.jpg'],
      variants: [
        {
          color: 'Blue',
          colorKey: 'blue',
          size: 'M',
          sku: 'GV-C412-S24-M',
          stock: 50,
        },
      ],
    });
    productId = prod._id;
    variantId = prod.variants[0]._id;

    adminUser = await User.create({
      name: 'C412 Admin',
      email: `c412.admin.${Date.now()}@example.test`,
      phone: '9876543211',
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(adminUser._id);
    adminToken = createAccessToken(adminUser);

    const zone = await ShippingZone.create({
      name: 'C412 UP Zone',
      code: `C412_S24_${Date.now()}`,
      scope: 'national',
      priority: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    zoneId = zone._id;

    await ShippingPincode.create({
      pincode: '221001',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      shippingZone: zoneId,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });

    const rate = await ShippingRate.create({
      shippingZone: zoneId,
      code: `STD_${Date.now()}`,
      name: 'Standard',
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 5000,
      minDeliveryDays: 2,
      maxDeliveryDays: 5,
      freeShippingEligible: false,
      codAvailable: true,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    rateId = rate._id;

    customerA = await createCustomer('A');
    customerAToken = createAccessToken(customerA);
    const customerB = await createCustomer('B');
    customerBToken = createAccessToken(customerB);
  });

  after(async () => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
  });

  it('84. Customer cancels pending online and pending COD orders, automatically restoring ACTIVE inventory and releasing reserved coupons', async () => {
    const couponCode = `C412PEN${Date.now().toString().slice(-5)}`;
    const coupon = await Coupon.create({
      code: couponCode,
      name: 'Pending cancel test',
      type: 'flat',
      value: 10000,
      minOrderAmount: 10000,
      startsAt: new Date(Date.now() - 3600_000),
      expiresAt: new Date(Date.now() + 86400_000),
      totalUsageLimit: 10,
      perUserLimit: 2,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });

    const beforeProduct = await Product.findById(productId).lean();
    const initialStock = beforeProduct.variants.find((v) => v._id.equals(variantId)).stock;

    // Pending COD order with coupon
    const codPlaced = await placeTestOrder({
      user: customerA,
      token: customerAToken,
      paymentMethod: PAYMENT_METHODS.COD,
      couponCode,
      quantity: 2,
    });

    const eligRes = await request(app)
      .get(`/api/v1/orders/${codPlaced.orderId}/cancellation-eligibility`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(eligRes.status, 200);
    assert.equal(eligRes.body.data.canCancel, true);
    assert.equal(eligRes.body.data.cancellationScope, 'FULL_ORDER');

    // Cross-customer cancellation rejected with 404
    const crossRes = await request(app)
      .post(`/api/v1/orders/${codPlaced.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(crossRes.status, 404);

    // Valid customer cancellation
    const cancelRes = await request(app)
      .post(`/api/v1/orders/${codPlaced.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'ORDERED_BY_MISTAKE', reasonNote: 'Wrong size' });
    assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));
    assert.equal(cancelRes.body.data.status, ORDER_STATUSES.CANCELLED);
    assert.equal(cancelRes.body.data.refund.applicable, false);
    assert.equal(cancelRes.body.data.idempotentRetry, false);

    // Duplicate cancellation is idempotent and preserves original reason
    const dupRes = await request(app)
      .post(`/api/v1/orders/${codPlaced.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.data.idempotentRetry, true);
    assert.equal(dupRes.body.data.reasonCode, 'ORDERED_BY_MISTAKE');

    const afterProduct = await Product.findById(productId).lean();
    assert.equal(afterProduct.variants.find((v) => v._id.equals(variantId)).stock, initialStock);

    const reservation = await InventoryReservation.findOne({ order: codPlaced.orderId }).lean();
    assert.equal(reservation.status, RESERVATION_STATUSES.RELEASED);

    const couponUsage = await CouponUsage.findOne({ order: codPlaced.orderId }).lean();
    assert.equal(couponUsage.status, COUPON_USAGE_STATUSES.RELEASED);
    const refreshedCoupon = await Coupon.findById(coupon._id).lean();
    assert.equal(refreshedCoupon.reservedCount, 0);
    assert.equal(refreshedCoupon.usedCount, 0);
    const userCounter = await CouponUserCounter.findOne({
      coupon: coupon._id,
      user: customerA._id,
    }).lean();
    assert.equal(userCounter.activeCount, 0);

    // Pending online order cancelled with no refund obligation
    const onlinePlaced = await placeTestOrder({
      user: customerA,
      token: customerAToken,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      quantity: 1,
    });
    const onlineCancelRes = await request(app)
      .post(`/api/v1/orders/${onlinePlaced.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'OTHER', reasonNote: 'Decided to wait' });
    assert.equal(onlineCancelRes.status, 200);
    assert.equal(onlineCancelRes.body.data.refund.applicable, false);
    assert.equal(await RefundObligation.countDocuments({ order: onlinePlaced.orderId }), 0);
  });

  it('85. Reverses REDEEMED coupon on confirmed order cancellation, keeps expired/inactive coupons inactive, and enforces policy snapshot with admin override', async () => {
    const couponCode = `C412RED${Date.now().toString().slice(-5)}`;
    const coupon = await Coupon.create({
      code: couponCode,
      name: 'Redeemed cancel test',
      type: 'flat',
      value: 15000,
      minOrderAmount: 10000,
      startsAt: new Date(Date.now() - 3600_000),
      expiresAt: new Date(Date.now() + 86400_000),
      totalUsageLimit: 5,
      perUserLimit: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
    });

    const codPlaced = await placeTestOrder({
      user: customerA,
      token: customerAToken,
      paymentMethod: PAYMENT_METHODS.COD,
      couponCode,
      quantity: 1,
    });
    await confirmCodOrder({ orderId: codPlaced.orderId, userId: customerA._id });

    // Disable and expire coupon after redemption
    await Coupon.findByIdAndUpdate(coupon._id, {
      $set: { isActive: false, expiresAt: new Date(Date.now() - 1000) },
    });

    // Admin cancels the confirmed order (with internal SUSPECTED_FRAUD reason redacted from customer)
    const adminCancelRes = await request(app)
      .post(`/api/v1/admin/orders/${codPlaced.orderId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reasonCode: 'SUSPECTED_FRAUD', reasonNote: 'Internal risk flag' });
    assert.equal(adminCancelRes.status, 200, JSON.stringify(adminCancelRes.body));
    assert.equal(adminCancelRes.body.data.status, ORDER_STATUSES.CANCELLED);
    assert.equal(adminCancelRes.body.data.couponRestorationStatus, COUPON_USAGE_STATUSES.REVERSED);

    const updatedCoupon = await Coupon.findById(coupon._id).lean();
    assert.equal(updatedCoupon.usedCount, 0);
    assert.equal(updatedCoupon.isActive, false);
    assert.ok(new Date(updatedCoupon.expiresAt) < new Date());

    // Customer view must redact internal fraud reason
    const custDetail = await request(app)
      .get(`/api/v1/orders/${codPlaced.orderId}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custDetail.status, 200);
    assert.equal(custDetail.body.data.cancellation.reason, 'Order was cancelled by the store');
    assert.equal(JSON.stringify(custDetail.body.data).includes('SUSPECTED_FRAUD'), false);
    assert.equal(JSON.stringify(custDetail.body.data).includes('Internal risk flag'), false);

    // Policy snapshot disabled blocks customer cancellation, but admin can still cancel
    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      { $set: { 'order.allowCancellation': false } },
    );
    const policyOrder = await placeTestOrder({
      user: customerA,
      token: customerAToken,
      paymentMethod: PAYMENT_METHODS.ONLINE,
      quantity: 1,
    });
    const initRes = await initiateRazorpayPayment({
      orderId: policyOrder.orderId,
      userId: customerA._id,
      razorpayClient: {
        orders: {
          create: async (p) => ({
            id: `order_c412_pol_${Date.now()}`,
            amount: p.amount,
            currency: p.currency,
            receipt: p.receipt,
            status: 'created',
          }),
        },
      },
    });
    const rzpPayId = `pay_c412_pol_${Date.now()}`;
    await verifyCustomerRazorpayPayment({
      userId: customerA._id,
      orderId: policyOrder.orderId,
      razorpayOrderId: initRes.payment.razorpayOrderId,
      razorpayPaymentId: rzpPayId,
      razorpaySignature: signCheckout(initRes.payment.razorpayOrderId, rzpPayId),
      razorpayClient: {
        payments: {
          fetch: async () => ({
            id: rzpPayId,
            order_id: initRes.payment.razorpayOrderId,
            amount: initRes.payment.amount,
            currency: 'INR',
            status: 'captured',
          }),
        },
      },
    });

    const blockedCust = await request(app)
      .post(`/api/v1/orders/${policyOrder.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(blockedCust.status, 409);
    assert.equal(blockedCust.body.code, 'CUSTOMER_CANCELLATION_DISABLED');

    const adminOverride = await request(app)
      .post(`/api/v1/admin/orders/${policyOrder.orderId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reasonCode: 'CUSTOMER_REQUEST', reasonNote: 'Override approved' });
    assert.equal(adminOverride.status, 200);
    assert.equal(adminOverride.body.data.refundObligations.length, 1);
    assert.equal(adminOverride.body.data.refundObligations[0].status, 'PENDING_INITIATION');

    // Original order paymentStatus must NOT be REFUNDED yet
    const paidOrder = await Order.findById(policyOrder.orderId).lean();
    assert.equal(paidOrder.paymentStatus, PAYMENT_STATUSES.PAID);
  });

  it('86. Rejects shipped/delivered cancellation and preserves original order snapshots', async () => {
    const shippedOrder = await placeTestOrder({
      user: customerA,
      token: customerAToken,
      paymentMethod: PAYMENT_METHODS.COD,
      quantity: 1,
    });
    const origSnap = (await Order.findById(shippedOrder.orderId).lean()).pricingSnapshot;

    await Order.findOneAndUpdate(
      { _id: shippedOrder.orderId },
      { $set: { status: ORDER_STATUSES.SHIPPED } },
    );

    const resCust = await request(app)
      .post(`/api/v1/orders/${shippedOrder.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(resCust.status, 409);
    assert.equal(resCust.body.code, 'ORDER_ALREADY_SHIPPED');

    const resAdmin = await request(app)
      .post(`/api/v1/admin/orders/${shippedOrder.orderId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reasonCode: 'OUT_OF_STOCK' });
    assert.equal(resAdmin.status, 409);

    const afterSnap = (await Order.findById(shippedOrder.orderId).lean()).pricingSnapshot;
    assert.deepEqual(afterSnap, origSnap);
    assert.equal(await Payment.countDocuments({ order: shippedOrder.orderId }), 0);
  });
});
