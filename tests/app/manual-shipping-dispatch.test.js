import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import request from 'supertest';

import app from '../../src/app/app.js';
import { RESERVATION_STATUSES } from '../../src/constants/inventory-reservation-constants.js';
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../src/constants/order-constants.js';
import { PROVIDER_PAYMENT_STATUSES } from '../../src/constants/payment-constants.js';
import s3Client from '../../src/config/s3.js';
import Counter from '../../src/models/counter-model.js';
import InventoryReservation from '../../src/models/inventory-reservation-model.js';
import Invoice from '../../src/models/invoice-model.js';
import Order from '../../src/models/order-model.js';
import Payment from '../../src/models/payment-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import { dispatchOrder } from '../../src/services/order-dispatch-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();
const otherCustomerId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId();
const variantId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Dispatch Admin',
  email: 'dispatch.admin@example.com',
  role: 'admin',
  blocked: false,
  isDeleted: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Dispatch Customer',
  email: 'dispatch.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const makeOrderDoc = (overrides = {}) => ({
  _id: orderId,
  __v: 2,
  orderNumber: 'GV-20261218-000301',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.PROCESSING,
  paymentStatus: PAYMENT_STATUSES.PAID,
  paymentMethod: PAYMENT_METHODS.ONLINE,
  createdAt: new Date('2026-12-18T10:00:00.000Z'),
  updatedAt: new Date('2026-12-18T10:10:00.000Z'),
  reservationExpiresAt: null,
  customerSnapshot: {
    name: 'Meera <script>alert(1)</script>',
    email: 'meera@example.com',
    phone: '9876543210',
  },
  shippingAddressSnapshot: {
    name: 'Meera',
    phone: '9876543210',
    alternatePhone: null,
    line1: '12 Chet Singh Ghat',
    line2: null,
    landmark: null,
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221001',
    countryCode: 'IN',
    type: 'home',
  },
  billingAddressSnapshot: {
    name: 'Meera',
    phone: '9876543210',
    alternatePhone: null,
    line1: '12 Chet Singh Ghat',
    line2: null,
    landmark: null,
    city: 'Varanasi',
    state: 'Uttar Pradesh',
    pincode: '221001',
    countryCode: 'IN',
    type: 'home',
  },
  taxSnapshot: {
    documentType: 'COMMERCIAL_INVOICE',
    gstRegistered: false,
    taxMode: 'inclusive',
    supplyType: 'EXEMPT_NON_GST',
    taxableAmount: 180000,
    cgstTotal: 0,
    sgstTotal: 0,
    igstTotal: 0,
    totalTax: 0,
    rateGroups: [],
  },
  items: [
    {
      _id: new mongoose.Types.ObjectId(),
      product: productId,
      variantId,
      title: 'Zari Banarasi Dupatta',
      slug: 'zari-banarasi-dupatta',
      sku: 'ZBD-01',
      variantAttributes: { color: 'Maroon', size: 'FREE', colorHex: '#800000' },
      imageKey: 'products/prod-img-1-thumb.webp',
      quantity: 1,
      unitMrp: 200000,
      unitSalePrice: 180000,
      lineMrpTotal: 200000,
      lineMerchandiseSubtotal: 180000,
      productDiscount: 20000,
      allocatedCouponDiscount: 0,
      taxAmount: 0,
      gstPercent: 5,
      hsnCode: '5007',
      finalLineAmount: 180000,
    },
  ],
  pricingSnapshot: {
    mrpTotal: 200000,
    productDiscount: 20000,
    merchandiseSubtotal: 180000,
    couponDiscount: 0,
    discountedSubtotal: 180000,
    baseShippingCharge: 0,
    shippingDiscount: 0,
    shippingCharge: 0,
    codCharge: 0,
    additionalTax: 0,
    grandTotal: 180000,
    totalSavings: 20000,
    currency: 'INR',
    taxMode: 'inclusive',
  },
  couponSnapshot: null,
  shippingSnapshot: {
    shippingRate: new mongoose.Types.ObjectId(),
    shippingZone: new mongoose.Types.ObjectId(),
    zoneCode: 'UP_ZONE',
    rateCode: 'STD_UP',
    deliveryMethodName: 'Standard Delivery',
    deliveryType: 'standard',
    shippingCharge: 0,
    minDeliveryDays: 3,
    maxDeliveryDays: 5,
    freeShippingApplied: true,
  },
  policySnapshot: {
    allowCancellation: true,
    returnEnabled: true,
    returnWindowDays: 7,
    exchangeEnabled: true,
    exchangeWindowDays: 7,
    taxPricingMode: 'inclusive',
  },
  shipment: null,
  statusHistory: [
    {
      _id: new mongoose.Types.ObjectId(),
      previousStatus: null,
      newStatus: ORDER_STATUSES.PENDING_PAYMENT,
      actorType: 'customer',
      actorId: customerId,
      reason: 'order_placed_pending_payment',
      timestamp: new Date('2026-12-18T10:00:00.000Z'),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      previousStatus: ORDER_STATUSES.PENDING_PAYMENT,
      newStatus: ORDER_STATUSES.CONFIRMED,
      actorType: 'webhook',
      actorId: null,
      reason: 'online_payment_captured',
      timestamp: new Date('2026-12-18T10:02:00.000Z'),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      previousStatus: ORDER_STATUSES.CONFIRMED,
      newStatus: ORDER_STATUSES.PROCESSING,
      actorType: 'admin',
      actorId: adminId,
      reason: 'admin_moved_to_processing',
      timestamp: new Date('2026-12-18T10:05:00.000Z'),
    },
  ],
  ...overrides,
});

const futureIstDate = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + 7 * 86400 * 1000));

const originals = {
  userFindOne: User.findOne,
  orderFindById: Order.findById,
  orderFindOne: Order.findOne,
  orderFindOneAndUpdate: Order.findOneAndUpdate,
  orderUpdateOne: Order.updateOne,
  paymentFindOne: Payment.findOne,
  reservationFindOne: InventoryReservation.findOne,
  storeSettingsFindOne: StoreSettings.findOne,
  invoiceFindOne: Invoice.findOne,
  invoiceCreate: Invoice.create,
  invoiceFindOneAndUpdate: Invoice.findOneAndUpdate,
  counterFindOneAndUpdate: Counter.findOneAndUpdate,
  s3Send: s3Client.send,
  createTransport: nodemailer.createTransport,
};

afterEach(() => {
  User.findOne = originals.userFindOne;
  Order.findById = originals.orderFindById;
  Order.findOne = originals.orderFindOne;
  Order.findOneAndUpdate = originals.orderFindOneAndUpdate;
  Order.updateOne = originals.orderUpdateOne;
  Payment.findOne = originals.paymentFindOne;
  InventoryReservation.findOne = originals.reservationFindOne;
  StoreSettings.findOne = originals.storeSettingsFindOne;
  Invoice.findOne = originals.invoiceFindOne;
  Invoice.create = originals.invoiceCreate;
  Invoice.findOneAndUpdate = originals.invoiceFindOneAndUpdate;
  Counter.findOneAndUpdate = originals.counterFindOneAndUpdate;
  s3Client.send = originals.s3Send;
  nodemailer.createTransport = originals.createTransport;
});

const mockInvoiceInfra = () => {
  StoreSettings.findOne = () => ({
    lean: async () => ({
      general: { storeName: 'Giri Vastralaya', businessAddress: { state: 'Uttar Pradesh' } },
      tax: { taxPolicyApproved: true, gstRegistered: false, taxPricingMode: 'inclusive' },
    }),
  });
  Counter.findOneAndUpdate = () => ({ lean: async () => ({ seq: 1 }) });
  s3Client.send = async () => ({});
  const invoiceId = new mongoose.Types.ObjectId();
  Invoice.findOne = () => ({ lean: async () => null });
  Invoice.create = async (doc) => ({ ...doc, _id: doc._id || invoiceId });
  Invoice.findOneAndUpdate = (_f, u) => ({
    lean: async () => ({
      _id: invoiceId,
      order: orderId,
      user: customerId,
      invoiceNumber: 'GV/26-27/000001',
      financialYear: '26-27',
      documentType: 'COMMERCIAL_INVOICE',
      currency: 'INR',
      generationStatus: u?.$set?.generationStatus || 'READY',
      pdfObjectKey: u?.$set?.pdfObjectKey || null,
      sellerSnapshot: { storeName: 'Giri Vastralaya' },
      billingAddressSnapshot: makeOrderDoc().billingAddressSnapshot,
      shippingAddressSnapshot: makeOrderDoc().shippingAddressSnapshot,
      itemsSnapshot: makeOrderDoc().items,
      pricingSnapshot: makeOrderDoc().pricingSnapshot,
      taxSnapshot: makeOrderDoc().taxSnapshot,
      paymentSnapshot: { method: 'online', statusAtIssuance: 'PAID', grandTotal: 180000 },
    }),
  });
};

const mockAuthUser = (user = adminUser) => {
  User.findOne = async () => user;
};

test('Dispatch & shipment endpoints enforce authentication, admin role, and customer ownership', async () => {
  const unauth = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .send({ courierName: 'Delhivery', trackingNumber: 'GV123' });
  assert.equal(unauth.status, 401);

  mockAuthUser(customerUser);
  const custToken = createAccessToken(customerUser);
  assert.equal(
    (
      await request(app)
        .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
        .set('Authorization', `Bearer ${custToken}`)
        .send({ courierName: 'Delhivery', trackingNumber: 'GV123' })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
        .set('Authorization', `Bearer ${custToken}`)
        .send({ trackingNumber: 'GV999', reason: 'Fix' })
    ).status,
    403,
  );

  // Cross-customer tracking returns 404
  Order.findOne = () => ({ select: () => ({ lean: async () => null }) });
  const crossTrack = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/tracking`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(crossTrack.status, 404);
  assert.equal(crossTrack.body.code, 'ORDER_NOT_FOUND');
});

test('Dispatch & correction validators reject invalid IDs, missing fields, unsafe URLs, credentials in URL, past dates, and empty corrections', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  const cases = [
    ['/api/v1/admin/orders/bad-id/dispatch', { courierName: 'Delhivery', trackingNumber: 'GV1' }],
    [`/api/v1/admin/orders/${orderId.toString()}/dispatch`, { trackingNumber: 'GV1' }],
    [`/api/v1/admin/orders/${orderId.toString()}/dispatch`, { courierName: 'Delhivery' }],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      { courierName: 'Delhivery', trackingNumber: 'GV\x001' },
    ],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      { courierName: 'Delhivery', trackingNumber: 'GV1', status: 'SHIPPED' },
    ],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      {
        courierName: 'Delhivery',
        trackingNumber: 'GV1',
        trackingUrl: 'javascript:alert(1)',
      },
    ],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      {
        courierName: 'Delhivery',
        trackingNumber: 'GV1',
        trackingUrl: 'https://user:pass@delhivery.com/track',
      },
    ],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      {
        courierName: 'Delhivery',
        trackingNumber: 'GV1',
        estimatedDeliveryDate: '2020-01-01',
      },
    ],
    [
      `/api/v1/admin/orders/${orderId.toString()}/dispatch`,
      {
        courierName: 'Delhivery',
        trackingNumber: 'GV1',
        estimatedDeliveryDate: '2026-02-30',
      },
    ],
  ];

  for (const [url, body] of cases) {
    const res = await request(app)
      .post(url)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body);
    assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(body)}`);
  }

  // Empty correction payload or missing reason
  const emptyPatch = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ reason: 'Only reason provided' });
  assert.equal(emptyPatch.status, 400);

  const missingReasonPatch = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ trackingNumber: 'GV2' });
  assert.equal(missingReasonPatch.status, 400);
});

test('POST /api/v1/admin/orders/:id/dispatch transitions PROCESSING -> SHIPPED, sends escaped HTML email post-commit, and handles email failure safely', async () => {
  mockAuthUser(adminUser);
  mockInvoiceInfra();
  const adminToken = createAccessToken(adminUser);

  const estDate = futureIstDate();
  const processingOnline = makeOrderDoc();
  Order.findById = () => ({ lean: async () => processingOnline });
  InventoryReservation.findOne = () => ({
    select: () => ({ lean: async () => ({ status: RESERVATION_STATUSES.COMMITTED }) }),
  });
  Order.findOneAndUpdate = (_f, u) => ({
    lean: async () => ({
      ...processingOnline,
      status: ORDER_STATUSES.SHIPPED,
      shipment: u.$set.shipment,
      __v: 3,
      statusHistory: [...processingOnline.statusHistory, u.$push.statusHistory],
    }),
  });
  Payment.findOne = () => ({
    select: () => ({
      sort: () => ({
        lean: async () => ({
          providerPaymentStatus: PROVIDER_PAYMENT_STATUSES.CAPTURED,
          amount: 180000,
          currency: 'INR',
          razorpayOrderId: 'order_rzp_1',
          razorpayPaymentId: 'pay_rzp_1',
          capturedAt: new Date(),
        }),
      }),
    }),
  });

  let sentMail = null;
  nodemailer.createTransport = () => ({
    sendMail: async (msg) => {
      sentMail = msg;
      return { messageId: 'msg-1' };
    },
  });

  const res = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      courierName: 'Delhivery',
      trackingNumber: 'GV123456789',
      trackingUrl: 'https://www.delhivery.com/',
      estimatedDeliveryDate: estDate,
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, ORDER_STATUSES.SHIPPED);
  assert.equal(res.body.data.shipment.courierName, 'Delhivery');
  assert.ok(sentMail);
  assert.match(sentMail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(sentMail.html, /<script>/);

  // Email failure never rolls back dispatch
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      throw new Error('SMTP down');
    },
  });
  const codProcessing = makeOrderDoc({
    paymentMethod: PAYMENT_METHODS.COD,
    paymentStatus: PAYMENT_STATUSES.PENDING,
  });
  Order.findById = () => ({ lean: async () => codProcessing });
  Order.findOneAndUpdate = (_f, u) => ({
    lean: async () => ({
      ...codProcessing,
      status: ORDER_STATUSES.SHIPPED,
      shipment: u.$set.shipment,
      __v: 3,
      statusHistory: [...codProcessing.statusHistory, u.$push.statusHistory],
    }),
  });
  const codRes = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ courierName: 'BlueDart', trackingNumber: 'BD-999' });
  assert.equal(codRes.status, 200);
  assert.equal(codRes.body.data.paymentStatus, PAYMENT_STATUSES.PENDING);
});

test('Dispatch rejects ineligible statuses, unpaid online orders, uncommitted reservations, and handles idempotent vs conflicting retries', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  for (const badStatus of [
    ORDER_STATUSES.PENDING_PAYMENT,
    ORDER_STATUSES.PENDING_COD_CONFIRMATION,
    ORDER_STATUSES.CONFIRMED,
    ORDER_STATUSES.CANCELLED,
    ORDER_STATUSES.DELIVERED,
  ]) {
    Order.findById = () => ({ lean: async () => makeOrderDoc({ status: badStatus }) });
    const res = await request(app)
      .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courierName: 'Delhivery', trackingNumber: 'GV123' });
    assert.equal(res.status, 409, `Expected 409 for status ${badStatus}`);
  }

  // Unpaid online order rejected
  Order.findById = () => ({
    lean: async () => makeOrderDoc({ paymentStatus: PAYMENT_STATUSES.PENDING }),
  });
  const unpaid = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ courierName: 'Delhivery', trackingNumber: 'GV123' });
  assert.equal(unpaid.status, 409);
  assert.equal(unpaid.body.code, 'ORDER_PAYMENT_NOT_PAID');

  // Uncommitted reservation rejected
  Order.findById = () => ({ lean: async () => makeOrderDoc() });
  InventoryReservation.findOne = () => ({
    select: () => ({ lean: async () => ({ status: RESERVATION_STATUSES.ACTIVE }) }),
  });
  const uncom = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ courierName: 'Delhivery', trackingNumber: 'GV123' });
  assert.equal(uncom.status, 409);
  assert.equal(uncom.body.code, 'INVENTORY_RESERVATION_NOT_COMMITTED');

  // Identical repeat dispatch -> 200 idempotent, zero duplicate email
  const shippedAt = new Date('2026-12-18T11:00:00.000Z');
  const shippedDoc = makeOrderDoc({
    status: ORDER_STATUSES.SHIPPED,
    shipment: {
      courierName: 'Delhivery',
      trackingNumber: 'GV123',
      trackingUrl: null,
      estimatedDeliveryDate: null,
      shippedAt,
      shippedBy: adminId,
      updatedAt: shippedAt,
      updatedBy: adminId,
      correctionHistory: [],
    },
  });
  Order.findById = () => ({ lean: async () => shippedDoc });
  Payment.findOne = () => ({
    select: () => ({ sort: () => ({ lean: async () => null }) }),
  });
  let emailSentOnRepeat = false;
  nodemailer.createTransport = () => ({
    sendMail: async () => {
      emailSentOnRepeat = true;
    },
  });

  const repeatOk = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ courierName: 'Delhivery', trackingNumber: 'GV123' });
  assert.equal(repeatOk.status, 200);
  assert.equal(emailSentOnRepeat, false);

  // Conflicting repeat dispatch -> 409 ORDER_ALREADY_DISPATCHED
  const repeatConflict = await request(app)
    .post(`/api/v1/admin/orders/${orderId.toString()}/dispatch`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ courierName: 'Delhivery', trackingNumber: 'GV-DIFF' });
  assert.equal(repeatConflict.status, 409);
  assert.equal(repeatConflict.body.code, 'ORDER_ALREADY_DISPATCHED');

  // Concurrent dispatch conflict in service
  mockInvoiceInfra();
  Order.findById = () => ({ lean: async () => makeOrderDoc() });
  InventoryReservation.findOne = () => ({
    select: () => ({ lean: async () => ({ status: RESERVATION_STATUSES.COMMITTED }) }),
  });
  Order.findOneAndUpdate = () => ({ lean: async () => null });
  await assert.rejects(
    () =>
      dispatchOrder({
        orderId: orderId.toString(),
        courierName: 'Delhivery',
        trackingNumber: 'GV123',
        adminId,
      }),
    (err) => err.statusCode === 409 && err.code === 'ORDER_CONCURRENT_MODIFICATION',
  );
});

test('Shipment correction & GET tracking/shipment endpoints enforce rules, optional clearing, no-op handling, and read-only safety', async () => {
  mockAuthUser(adminUser);
  const adminToken = createAccessToken(adminUser);

  // Correction before dispatch rejected
  Order.findById = () => ({
    lean: async () => makeOrderDoc({ status: ORDER_STATUSES.PROCESSING }),
  });
  const preDispatchPatch = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ trackingNumber: 'GV2', reason: 'Too early' });
  assert.equal(preDispatchPatch.status, 409);
  assert.equal(preDispatchPatch.body.code, 'SHIPMENT_UPDATE_NOT_ALLOWED');

  // Correction on SHIPPED order updates fields, clears trackingUrl=null, preserves shippedAt, appends audit
  const shippedAt = new Date('2026-12-18T11:00:00.000Z');
  const shippedDoc = makeOrderDoc({
    status: ORDER_STATUSES.SHIPPED,
    shipment: {
      courierName: 'Delhivery',
      trackingNumber: 'GV123',
      trackingUrl: 'https://www.delhivery.com/',
      estimatedDeliveryDate: '2026-12-25',
      shippedAt,
      shippedBy: adminId,
      updatedAt: shippedAt,
      updatedBy: adminId,
      correctionHistory: [],
    },
  });
  Order.findById = () => ({ lean: async () => shippedDoc });
  let pushedAudit = null;
  Order.findOneAndUpdate = (_f, u) => {
    pushedAudit = u.$push['shipment.correctionHistory'].$each[0];
    return {
      lean: async () => ({
        ...shippedDoc,
        shipment: {
          ...shippedDoc.shipment,
          trackingNumber: u.$set['shipment.trackingNumber'],
          trackingUrl: u.$set['shipment.trackingUrl'],
          correctionHistory: [pushedAudit],
        },
      }),
    };
  };

  const patchOk = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ trackingNumber: 'GV999', trackingUrl: null, reason: 'Corrected AWB and cleared URL' });
  assert.equal(patchOk.status, 200);
  assert.equal(patchOk.body.data.shipment.trackingNumber, 'GV999');
  assert.equal(patchOk.body.data.shipment.trackingUrl, null);
  assert.deepEqual(pushedAudit.changedFields, ['trackingNumber', 'trackingUrl']);

  // No-op correction does not write
  let wroteOnNoOp = false;
  Order.findOneAndUpdate = () => {
    wroteOnNoOp = true;
    return { lean: async () => shippedDoc };
  };
  const noOpRes = await request(app)
    .patch(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ trackingNumber: 'GV123', reason: 'Same value' });
  assert.equal(noOpRes.status, 200);
  assert.equal(wroteOnNoOp, false);

  // Admin GET shipment
  Order.findById = () => ({ select: () => ({ lean: async () => shippedDoc }) });
  const adminShipRes = await request(app)
    .get(`/api/v1/admin/orders/${orderId.toString()}/shipment`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminShipRes.status, 200);
  assert.equal(adminShipRes.body.data.shipment.shippedBy, adminId.toString());

  // Customer GET tracking (shipped + undispatched)
  mockAuthUser(customerUser);
  const custToken = createAccessToken(customerUser);
  Order.findOne = () => ({ select: () => ({ lean: async () => shippedDoc }) });
  const trackShipped = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/tracking`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(trackShipped.status, 200);
  assert.equal(trackShipped.body.data.shipment.trackingNumber, 'GV123');
  assert.equal(trackShipped.body.data.shipment.shippedBy, undefined);
  assert.equal(trackShipped.body.data.shipment.correctionHistory, undefined);

  Order.findOne = () => ({
    select: () => ({ lean: async () => makeOrderDoc({ status: ORDER_STATUSES.PROCESSING }) }),
  });
  const trackPending = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/tracking`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(trackPending.status, 200);
  assert.equal(trackPending.body.data.shipment, null);
  assert.notEqual(otherCustomerId.toString(), customerId.toString());
});
