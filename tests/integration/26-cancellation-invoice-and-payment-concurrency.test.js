import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import s3Client from '../../src/config/s3.js';
import { ORDER_STATUSES, PAYMENT_METHODS } from '../../src/constants/order-constants.js';
import { INVOICE_GENERATION_STATUSES } from '../../src/constants/tax-constants.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Invoice from '../../src/models/invoice-model.js';
import Order from '../../src/models/order-model.js';
import Product from '../../src/models/product-model.js';
import RefundObligation from '../../src/models/refund-obligation-model.js';
import ShippingPincode from '../../src/models/shipping-pincode-model.js';
import ShippingRate from '../../src/models/shipping-rate-model.js';
import ShippingZone from '../../src/models/shipping-zone-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { confirmCodOrder } from '../../src/services/cod-confirmation-service.js';
import { ensureInvoiceReadyForOrder } from '../../src/services/invoice-service.js';
import { initiateRazorpayPayment } from '../../src/services/payment-initiation-service.js';
import { processRazorpayWebhook } from '../../src/services/payment-webhook-service.js';
import { createAccessToken } from '../../src/utils/token.js';

describe('Integration 26: Invoice Voiding, Dispatch Concurrency & Late Payment Capture', () => {
  let adminUser;
  let adminToken;
  let customer;
  let customerToken;
  let productId;
  let rateId;
  const WEBHOOK_SECRET = 'whsec_c412_s26_test';

  const signWebhook = (rawBuf) => createHmac('sha256', WEBHOOK_SECRET).update(rawBuf).digest('hex');

  const futureIstDate = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + 5 * 86400_000));

  const placeOrderForTest = async (paymentMethod = PAYMENT_METHODS.COD) => {
    await Cart.findOneAndUpdate(
      { user: customer._id },
      { $set: { items: [{ product: productId, variantSku: 'GV-C412-S26-M', quantity: 1 }] } },
      { upsert: true },
    );
    const addrId = customer.addresses[0]._id.toString();
    const preview = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ addressId: addrId, shippingRateId: rateId.toString(), paymentMethod });
    assert.equal(preview.status, 200);
    const placed = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', `c412-s26-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .send({
        addressId: addrId,
        shippingRateId: rateId.toString(),
        paymentMethod,
        checkoutFingerprint: preview.body.data.checkoutFingerprint,
      });
    assert.equal(placed.status, 201);
    return placed.body.data;
  };

  before(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_s26';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_s26_secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    await migrateIndexes({ apply: true });

    await StoreSettings.findOneAndUpdate(
      { singletonKey: 'default' },
      {
        $set: {
          'general.businessAddress': {
            line1: '10 Chowk',
            city: 'Varanasi',
            state: 'Uttar Pradesh',
            pincode: '221001',
            country: 'India',
          },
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
      name: 'C412 Suite 26',
      slug: `c412-s26-${Date.now()}`,
      isActive: true,
      isDeleted: false,
    });
    const prod = await Product.create({
      title: 'C412 Linen Shirt',
      slug: `c412-linen-${Date.now()}`,
      description: 'Test shirt for invoice voiding and late payment webhook tests',
      category: cat._id,
      basePrice: 180000,
      gender: 'men',
      fabric: 'Linen',
      fit: 'regular',
      isActive: true,
      isDeleted: false,
      gstPercent: 5,
      hsnCode: '6205',
      imageKeys: ['products/c412-linen.jpg'],
      variants: [{ color: 'White', colorKey: 'white', size: 'M', sku: 'GV-C412-S26-M', stock: 30 }],
    });
    productId = prod._id;

    adminUser = await User.create({
      name: 'C412 S26 Admin',
      email: `c412.s26.admin.${Date.now()}@example.test`,
      phone: '9876543221',
      password: 'HashedAdminPassword123!',
      role: 'admin',
      emailVerified: true,
      isDeleted: false,
    });
    adminToken = createAccessToken(adminUser);

    const zone = await ShippingZone.create({
      name: 'C412 S26 Zone',
      code: `C412_S26_${Date.now()}`,
      scope: 'national',
      priority: 1,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    await ShippingPincode.create({
      pincode: '221003',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      shippingZone: zone._id,
      isServiceable: true,
      codAvailable: true,
      isActive: true,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    const rate = await ShippingRate.create({
      shippingZone: zone._id,
      code: `STD26_${Date.now()}`,
      name: 'Standard',
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 0,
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

    customer = await User.create({
      name: 'C412 S26 Customer',
      email: `c412.s26.cust.${Date.now()}@example.test`,
      phone: '9876543222',
      password: 'HashedCustomerPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: 'C412 S26 Customer',
          phone: '9876543222',
          line1: '10 Assi Ghat',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221003',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
      ],
    });
    customerToken = createAccessToken(customer);
  });

  after(() => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it('88. Voids unissued invoice preparation on cancellation, preserves invoiceNumber, blocks retry/dispatch/customer download', async () => {
    const placed = await placeOrderForTest(PAYMENT_METHODS.COD);
    await confirmCodOrder({ orderId: placed.orderId, userId: customer._id });
    await request(app)
      .patch(`/api/v1/admin/orders/${placed.orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: ORDER_STATUSES.PROCESSING });

    const orderDoc = await Order.findById(placed.orderId).lean();
    const prepInvoice = await ensureInvoiceReadyForOrder({
      order: orderDoc,
      s3ClientOverride: s3Client,
    });
    assert.equal(prepInvoice.generationStatus, INVOICE_GENERATION_STATUSES.READY);
    assert.equal(prepInvoice.issuedAt, null);

    const cancelRes = await request(app)
      .post(`/api/v1/orders/${placed.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reasonCode: 'CHANGED_MIND' });
    assert.equal(cancelRes.status, 200);

    const voidedInvoice = await Invoice.findById(prepInvoice._id).lean();
    assert.equal(voidedInvoice.isVoided, true);
    assert.equal(voidedInvoice.generationStatus, INVOICE_GENERATION_STATUSES.VOIDED);
    assert.equal(voidedInvoice.invoiceNumber, prepInvoice.invoiceNumber);
    assert.equal(voidedInvoice.workerLockId, null);

    // Retry generation rejected
    const retryRes = await request(app)
      .post(`/api/v1/admin/orders/${placed.orderId}/invoice/generate`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(retryRes.status, 409);

    // Customer download rejected
    const dlRes = await request(app)
      .get(`/api/v1/orders/${placed.orderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerToken}`);
    assert.equal(dlRes.status, 404);

    // Dispatch rejected on cancelled order
    const dispatchRes = await request(app)
      .post(`/api/v1/admin/orders/${placed.orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courierName: 'BlueDart',
        trackingNumber: 'BD-VOID-01',
        estimatedDeliveryDate: futureIstDate(),
      });
    assert.equal(dispatchRes.status, 409);
  });

  it('89. Preserves cancelled state on late captured webhook, creates single refund obligation idempotently', async () => {
    const placed = await placeOrderForTest(PAYMENT_METHODS.ONLINE);
    const initRes = await initiateRazorpayPayment({
      orderId: placed.orderId,
      userId: customer._id,
      razorpayClient: {
        orders: {
          create: async (p) => ({
            id: `order_c412_late_${Date.now()}`,
            amount: p.amount,
            currency: p.currency,
            receipt: p.receipt,
            status: 'created',
          }),
        },
      },
    });

    // Cancel pending online order before webhook arrives
    const cancelRes = await request(app)
      .post(`/api/v1/orders/${placed.orderId}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reasonCode: 'ORDERED_BY_MISTAKE' });
    assert.equal(cancelRes.status, 200);
    assert.equal(await RefundObligation.countDocuments({ order: placed.orderId }), 0);

    // Late payment.captured webhook arrives
    const rzpPayId = `pay_c412_late_${Date.now()}`;
    const rawBody = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: rzpPayId,
              order_id: initRes.payment.razorpayOrderId,
              amount: initRes.payment.amount,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      }),
    );

    const wh1 = await processRazorpayWebhook({
      rawBodyBuffer: rawBody,
      signature: signWebhook(rawBody),
      eventId: `evt_late_1_${Date.now()}`,
    });
    assert.equal(wh1.status, 'LATE_PAYMENT_RECONCILIATION_REQUIRED');

    // Duplicate webhook event must not duplicate refund obligation
    const wh2 = await processRazorpayWebhook({
      rawBodyBuffer: rawBody,
      signature: signWebhook(rawBody),
      eventId: `evt_late_2_${Date.now()}`,
    });
    assert.equal(wh2.status, 'LATE_PAYMENT_RECONCILIATION_REQUIRED');

    const orderAfter = await Order.findById(placed.orderId).lean();
    assert.equal(orderAfter.status, ORDER_STATUSES.CANCELLED);

    const obligations = await RefundObligation.find({ order: placed.orderId }).lean();
    assert.equal(obligations.length, 1);
    assert.equal(obligations[0].reconciliationRequired, true);
    assert.equal(obligations[0].outstandingRefundAmount, initRes.payment.amount);
  });
});
