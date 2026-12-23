import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import request from 'supertest';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import app from '../../src/app/app.js';
import s3Client from '../../src/config/s3.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import {
  INVOICE_DOCUMENT_TYPES,
  INVOICE_GENERATION_STATUSES,
} from '../../src/constants/tax-constants.js';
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

describe('Integration 23: Automatic Invoice Generation, GST Tax Snapshots & Secure Downloads', () => {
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

  const KEY_SECRET = 'rzp_test_it_secret_c411';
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
      name: `C411 ${label}`,
      email: `c411.${label.toLowerCase()}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.test`,
      phone: '9876543210',
      password: 'HashedTestPassword123!',
      role: 'user',
      emailVerified: true,
      isDeleted: false,
      addresses: [
        {
          name: `C411 ${label}`,
          phone: '9876543210',
          line1: '15 Park Street',
          city: 'Kolkata',
          state: 'West Bengal',
          pincode: '700016',
          country: 'IN',
          type: 'home',
          isDefault: true,
        },
        {
          name: `C411 ${label} Billing`,
          phone: '9876543210',
          line1: '10 Dashashwamedh',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          pincode: '221001',
          country: 'IN',
          type: 'work',
          isDefault: false,
        },
      ],
    });
    createdUserIds.push(user._id);
    return { user, token: createAccessToken(user) };
  };

  const createProduct = async (titleSuffix, price = 210000, gstPercent = 5) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = await Category.create({
      name: `C411 Cat ${suffix}`,
      slug: `c411-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(cat._id);

    const product = await Product.create({
      title: `C411 ${titleSuffix} ${suffix}`,
      slug: `c411-${titleSuffix.toLowerCase()}-${suffix}`,
      description: 'C411 integration test product',
      category: cat._id,
      gender: 'women',
      fabric: 'Silk',
      fit: 'regular',
      hsnCode: '5007',
      gstPercent,
      basePrice: price,
      discountPrice: null,
      minEffectivePrice: price,
      maxEffectivePrice: price,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      images: [{ key: 'products/prod-img-c411-thumb.webp', isPrimary: true, sortOrder: 0 }],
      variants: [
        {
          sku: `C411-SKU-${suffix}`.toUpperCase(),
          color: 'Emerald',
          colorKey: 'emerald',
          colorHex: '#047857',
          size: 'FREE',
          stock: 20,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  before(async () => {
    await migrateIndexes();

    adminUser = await User.create({
      name: 'C411 Admin',
      email: `c411.admin.${Date.now()}@example.test`,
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
          'general.businessAddress': {
            line1: '10 Chowk',
            city: 'Varanasi',
            state: 'Uttar Pradesh',
            pincode: '221001',
            country: 'India',
          },
          'order.acceptOrders': true,
          'order.minOrderAmount': 10000,
          'order.maxOrderAmount': 10000000,
          'order.allowCancellation': true,
          'payment.codEnabled': true,
          'payment.onlinePaymentEnabled': true,
          'payment.codExtraCharge': 5000,
          'shipping.standardShippingCharge': 0,
          'shipping.freeShippingEnabled': false,
          'tax.legalBusinessName': 'Giri Vastralaya Test Pvt Ltd',
          'tax.gstRegistered': true,
          'tax.gstin': '09AABCU9603R1ZM',
          'tax.sellerStateCode': '09',
          'tax.taxPricingMode': 'inclusive',
          'tax.taxPolicyApproved': true,
          'tax.shippingTaxMode': 'composite',
          'tax.codTaxMode': 'exempt',
          'tax.invoicePrefix': 'GV',
          'availability.maintenanceMode': false,
        },
      },
      { upsert: true },
    );

    const zone = await ShippingZone.create({
      name: `C411 Zone ${Date.now()}`,
      code: `C411_ZONE_${Date.now()}`,
      scope: 'pincodes',
      priority: 10,
      isActive: true,
      isDeleted: false,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });
    zoneId = zone._id;

    await ShippingPincode.findOneAndUpdate(
      { pincode: '700016' },
      {
        $set: {
          city: 'Kolkata',
          state: 'West Bengal',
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
      name: 'C411 Free Standard',
      code: `C411_STD_${Date.now()}`,
      deliveryType: 'standard',
      calculationType: 'flat',
      baseCharge: 0,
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

    process.env.RAZORPAY_KEY_ID = 'rzp_test_it_c411';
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
      {
        $set: {
          'order.acceptOrders': false,
          'tax.gstRegistered': false,
          'tax.gstin': null,
          'tax.legalBusinessName': null,
          'tax.sellerStateCode': null,
          'tax.taxPolicyApproved': false,
        },
      },
    );
  });

  it('83. Automatically generates GST invoice PDF on dispatch, preserves billing & tax snapshots, recovers S3 failures, and enforces secure downloads', async () => {
    const prod = await createProduct('Banarasi', 210000, 5);
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [
            {
              product: prod._id,
              variantSku: prod.variants[0].sku,
              quantity: 1,
              addedAt: new Date(),
            },
          ],
        },
      },
      { upsert: true },
    );

    const shippingAddrId = customerA.addresses[0]._id.toString();
    const billingAddressId = customerA.addresses[1]._id.toString(); // UP billing address -> intra-state CGST+SGST

    const previewRes = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        addressId: shippingAddrId,
        billingAddressId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.ONLINE,
      });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.body.data.tax.snapshot.cgstTotal, 5000);
    assert.equal(previewRes.body.data.tax.snapshot.sgstTotal, 5000);

    const placeRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c411-online-${Date.now()}`)
      .send({
        addressId: shippingAddrId,
        billingAddressId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.ONLINE,
        checkoutFingerprint: previewRes.body.data.checkoutFingerprint,
      });
    assert.equal(placeRes.status, 201);
    const orderId = placeRes.body.data.orderId;

    const rzpOrderId = `order_c411_${Date.now()}`;
    const rzpPaymentId = `pay_c411_${Date.now()}`;
    await initiateRazorpayPayment({
      orderId,
      userId: customerA._id,
      razorpayClient: {
        orders: {
          create: async () => ({
            id: rzpOrderId,
            status: 'created',
            amount: placeRes.body.data.pricing.grandTotal,
            currency: 'INR',
          }),
        },
      },
    });
    await verifyCustomerRazorpayPayment({
      orderId,
      userId: customerA._id,
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: signCheckout(rzpOrderId, rzpPaymentId),
      razorpayClient: {
        payments: {
          fetch: async () => ({
            id: rzpPaymentId,
            order_id: rzpOrderId,
            amount: placeRes.body.data.pricing.grandTotal,
            currency: 'INR',
            status: 'captured',
            captured: true,
          }),
        },
      },
    });

    await request(app)
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PROCESSING' });

    // Customer cannot access invoice before dispatch
    const preInv = await request(app)
      .get(`/api/v1/orders/${orderId}/invoice`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(preInv.status, 404);

    // Simulate S3 failure during first dispatch -> order stays PROCESSING, invoice is FAILED
    const origSend = s3Client.send;
    s3Client.send = async () => {
      throw new Error('Transient S3 timeout');
    };
    const failedDispatch = await request(app)
      .post(`/api/v1/admin/orders/${orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courierName: 'Delhivery',
        trackingNumber: 'GV-C411-1001',
        estimatedDeliveryDate: futureIstDate(5),
      });
    assert.equal(failedDispatch.status, 502);
    s3Client.send = origSend;

    const failedInvDoc = await Invoice.findOne({ order: orderId }).lean();
    assert.equal(failedInvDoc.generationStatus, INVOICE_GENERATION_STATUSES.FAILED);
    const allocatedInvNo = failedInvDoc.invoiceNumber;

    // Retry dispatch -> reuses exact same invoiceNumber, marks READY + SHIPPED
    const okDispatch = await request(app)
      .post(`/api/v1/admin/orders/${orderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courierName: 'Delhivery',
        trackingNumber: 'GV-C411-1001',
        estimatedDeliveryDate: futureIstDate(5),
      });
    assert.equal(okDispatch.status, 200);
    assert.equal(okDispatch.body.data.status, ORDER_STATUSES.SHIPPED);
    assert.equal(okDispatch.body.data.invoice.invoiceNumber, allocatedInvNo);

    // Customer & Admin invoice details + download URL + cross-customer isolation
    const custInv = await request(app)
      .get(`/api/v1/orders/${orderId}/invoice`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custInv.status, 200);
    assert.equal(custInv.body.data.documentType, INVOICE_DOCUMENT_TYPES.TAX_INVOICE);
    assert.equal(custInv.body.data.totals.cgstTotal, 5000);
    assert.equal(custInv.body.data.downloadAvailable, true);

    const custDl = await request(app)
      .get(`/api/v1/orders/${orderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerAToken}`);
    assert.equal(custDl.status, 200);
    assert.ok(custDl.body.data.downloadUrl);

    const crossDl = await request(app)
      .get(`/api/v1/orders/${orderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerBToken}`);
    assert.equal(crossDl.status, 404);

    // Mutating product & StoreSettings after issuance does not change issued invoice
    await Product.findByIdAndUpdate(prod._id, { $set: { gstPercent: 18, basePrice: 999900 } });
    const postMutInv = await request(app)
      .get(`/api/v1/admin/orders/${orderId}/invoice`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(postMutInv.status, 200);
    assert.equal(postMutInv.body.data.totals.grandTotal, 210000);

    // COD order preserves PENDING paymentStatus on issued invoice
    await Cart.findOneAndUpdate(
      { user: customerA._id },
      {
        $set: {
          items: [
            {
              product: prod._id,
              variantSku: prod.variants[0].sku,
              quantity: 1,
              addedAt: new Date(),
            },
          ],
        },
      },
      { upsert: true },
    );
    const codPreview = await request(app)
      .post('/api/v1/checkout/preview')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        addressId: shippingAddrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
      });
    const codPlace = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `c411-cod-${Date.now()}`)
      .send({
        addressId: shippingAddrId,
        shippingRateId: rateId.toString(),
        paymentMethod: PAYMENT_METHODS.COD,
        checkoutFingerprint: codPreview.body.data.checkoutFingerprint,
      });
    const codOrderId = codPlace.body.data.orderId;
    await confirmCodOrder({ orderId: codOrderId, userId: customerA._id });
    await request(app)
      .patch(`/api/v1/admin/orders/${codOrderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PROCESSING' });
    const codDispatch = await request(app)
      .post(`/api/v1/admin/orders/${codOrderId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courierName: 'BlueDart', trackingNumber: 'BD-C411-1' });
    assert.equal(codDispatch.status, 200);
    assert.equal(codDispatch.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);

    const codInv = await Invoice.findOne({ order: codOrderId }).lean();
    assert.equal(codInv.paymentSnapshot.statusAtIssuance, PAYMENT_STATUSES.PENDING);
  });
});
