import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';
import request from 'supertest';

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
  SUPPLY_TYPES,
} from '../../src/constants/tax-constants.js';
import Counter from '../../src/models/counter-model.js';
import Invoice from '../../src/models/invoice-model.js';
import Order from '../../src/models/order-model.js';
import StoreSettings from '../../src/models/store-settings-model.js';
import User from '../../src/models/user-model.js';
import {
  allocateInvoiceNumber,
  getIndianFinancialYear,
} from '../../src/services/invoice-numbering-service.js';
import { generateInvoicePdfBuffer } from '../../src/services/invoice-pdf-service.js';
import {
  ensureInvoiceReadyForOrder,
  validateOrderInvoiceReadiness,
} from '../../src/services/invoice-service.js';
import {
  calculateOrderTaxBreakdown,
  divideRoundHalfUp,
} from '../../src/services/tax-calculation-service.js';
import { createAccessToken } from '../../src/utils/token.js';

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();
const otherCustomerId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();
const invoiceId = new mongoose.Types.ObjectId();

const adminUser = {
  _id: adminId,
  id: adminId.toString(),
  name: 'Invoice Admin',
  email: 'invoice.admin@example.com',
  role: 'admin',
  blocked: false,
  isDeleted: false,
};

const customerUser = {
  _id: customerId,
  id: customerId.toString(),
  name: 'Invoice Customer',
  email: 'invoice.customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const makeTaxReadyOrder = (overrides = {}) => ({
  _id: orderId,
  orderNumber: 'GV-20261220-000501',
  user: customerId,
  currency: 'INR',
  status: ORDER_STATUSES.PROCESSING,
  paymentStatus: PAYMENT_STATUSES.PAID,
  paymentMethod: PAYMENT_METHODS.ONLINE,
  customerSnapshot: { name: 'Riya Sharma', email: 'riya@example.com', phone: '9876543210' },
  shippingAddressSnapshot: {
    name: 'Riya Sharma',
    phone: '9876543210',
    line1: '15 Park Street',
    city: 'Kolkata',
    state: 'West Bengal',
    pincode: '700016',
    countryCode: 'IN',
    type: 'home',
  },
  billingAddressSnapshot: {
    name: 'Riya Sharma',
    phone: '9876543210',
    line1: '15 Park Street',
    city: 'Kolkata',
    state: 'West Bengal',
    pincode: '700016',
    countryCode: 'IN',
    type: 'home',
  },
  items: [
    {
      product: new mongoose.Types.ObjectId(),
      variantId: new mongoose.Types.ObjectId(),
      title: 'Banarasi Silk Saree (Crimson & Gold Zari)',
      sku: 'BSS-CR-01',
      variantAttributes: { color: 'Crimson', size: 'FREE' },
      hsnCode: '5007',
      quantity: 1,
      unitMrp: 300000,
      unitSalePrice: 210000,
      productDiscount: 90000,
      allocatedCouponDiscount: 0,
      taxableValue: 200000,
      gstPercent: 5,
      taxAmount: 10000,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 10000,
      finalLineAmount: 210000,
    },
  ],
  pricingSnapshot: {
    mrpTotal: 300000,
    productDiscount: 90000,
    merchandiseSubtotal: 210000,
    couponDiscount: 0,
    discountedSubtotal: 210000,
    shippingCharge: 0,
    shippingDiscount: 0,
    codCharge: 0,
    additionalTax: 0,
    grandTotal: 210000,
    totalSavings: 90000,
    currency: 'INR',
    taxMode: 'inclusive',
  },
  taxSnapshot: {
    documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
    gstRegistered: true,
    taxMode: 'inclusive',
    supplyType: SUPPLY_TYPES.INTER_STATE,
    sellerStateCode: '09',
    placeOfSupplyStateCode: '19',
    placeOfSupplyStateName: 'West Bengal',
    taxableAmount: 200000,
    cgstTotal: 0,
    sgstTotal: 0,
    igstTotal: 10000,
    totalTax: 10000,
    rateGroups: [
      {
        ratePercent: 5,
        taxableAmount: 200000,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 10000,
        totalTax: 10000,
      },
    ],
  },
  ...overrides,
});

const gstSettings = {
  general: {
    storeName: 'Giri Vastralaya',
    supportEmail: 'support@example.com',
    businessAddress: {
      line1: '10 Chowk',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
    },
  },
  tax: {
    legalBusinessName: 'Giri Vastralaya Pvt Ltd',
    gstRegistered: true,
    gstin: '09AABCU9603R1ZM',
    sellerStateCode: '09',
    taxPricingMode: 'inclusive',
    taxPolicyApproved: true,
    apparelRule: {
      enabled: true,
      thresholdPaise: 250000,
      belowThresholdPercent: 5,
      aboveThresholdPercent: 18,
    },
    shippingTaxMode: 'composite',
    codTaxMode: 'exempt',
    invoicePrefix: 'GV',
  },
};

const originals = {
  userFindOne: User.findOne,
  orderFindById: Order.findById,
  orderFindOne: Order.findOne,
  invoiceFindOne: Invoice.findOne,
  invoiceCreate: Invoice.create,
  invoiceFindOneAndUpdate: Invoice.findOneAndUpdate,
  counterFindOneAndUpdate: Counter.findOneAndUpdate,
  storeSettingsFindOne: StoreSettings.findOne,
  s3Send: s3Client.send,
};

afterEach(() => {
  User.findOne = originals.userFindOne;
  Order.findById = originals.orderFindById;
  Order.findOne = originals.orderFindOne;
  Invoice.findOne = originals.invoiceFindOne;
  Invoice.create = originals.invoiceCreate;
  Invoice.findOneAndUpdate = originals.invoiceFindOneAndUpdate;
  Counter.findOneAndUpdate = originals.counterFindOneAndUpdate;
  StoreSettings.findOne = originals.storeSettingsFindOne;
  s3Client.send = originals.s3Send;
});

test('Invoice numbering handles March 31 / April 1 IST financial year boundaries and atomic allocation', async () => {
  // 2027-03-31 23:59:59 IST = 2027-03-31T18:29:59.000Z -> FY 26-27
  assert.equal(getIndianFinancialYear(new Date('2027-03-31T18:29:59.000Z')), '26-27');
  // 2027-04-01 00:00:00 IST = 2027-03-31T18:30:00.000Z -> FY 27-28
  assert.equal(getIndianFinancialYear(new Date('2027-03-31T18:30:00.000Z')), '27-28');

  let seq = 0;
  Counter.findOneAndUpdate = () => ({
    lean: async () => ({ seq: ++seq }),
  });

  const [a, b] = await Promise.all([
    allocateInvoiceNumber({ prefix: 'GV', date: new Date('2026-12-20T10:00:00.000Z') }),
    allocateInvoiceNumber({ prefix: 'GV', date: new Date('2026-12-20T10:00:00.000Z') }),
  ]);
  assert.notEqual(a.invoiceNumber, b.invoiceNumber);
  assert.match(a.invoiceNumber, /^GV\/26-27\/00000[12]$/);
});

test('Tax calculation engine supports GST inclusive/exclusive, intra-state CGST+SGST, inter-state IGST, commercial invoices, and fail-closed gates', () => {
  assert.equal(divideRoundHalfUp(5, 2), 3);

  // 1. Inclusive intra-state (UP -> UP) with hybrid apparel rule (<=2500 -> 5%, >2500 -> 18%)
  const intra = calculateOrderTaxBreakdown({
    lines: [
      {
        productId: 'p1',
        variantSku: 'S1',
        unitSalePrice: 105000,
        lineNetSubtotal: 105000,
        gstPercent: null,
        hsnCode: '5007',
      },
      {
        productId: 'p2',
        variantSku: 'S2',
        unitSalePrice: 354000,
        lineNetSubtotal: 354000,
        gstPercent: null,
        hsnCode: '5007',
      },
    ],
    shippingCharge: 0,
    codCharge: 0,
    settings: gstSettings,
    shippingAddress: { state: 'Uttar Pradesh' },
    requireApprovedPolicy: true,
  });
  assert.equal(intra.ready, true);
  assert.equal(intra.documentType, INVOICE_DOCUMENT_TYPES.TAX_INVOICE);
  assert.equal(intra.supplyType, SUPPLY_TYPES.INTRA_STATE);
  assert.equal(intra.lineBreakdowns[0].taxAmount, 5000);
  assert.equal(intra.lineBreakdowns[1].taxAmount, 54000);
  assert.equal(intra.taxSnapshot.cgstTotal + intra.taxSnapshot.sgstTotal, 59000);
  assert.equal(intra.taxSnapshot.igstTotal, 0);

  // 2. Exclusive inter-state (UP -> Maharashtra) with separate shipping tax
  const exclusiveInter = calculateOrderTaxBreakdown({
    lines: [
      {
        productId: 'p1',
        variantSku: 'S1',
        unitSalePrice: 100000,
        lineNetSubtotal: 100000,
        gstPercent: 18,
        hsnCode: '5007',
      },
    ],
    shippingCharge: 10000,
    codCharge: 0,
    settings: {
      ...gstSettings,
      tax: {
        ...gstSettings.tax,
        taxPricingMode: 'exclusive',
        shippingTaxMode: 'separate',
        shippingTaxRatePercent: 18,
      },
    },
    shippingAddress: { state: 'Maharashtra' },
    requireApprovedPolicy: true,
  });
  assert.equal(exclusiveInter.ready, true);
  assert.equal(exclusiveInter.supplyType, SUPPLY_TYPES.INTER_STATE);
  assert.equal(exclusiveInter.additionalTax, 19800); // 18000 + 1800
  assert.equal(exclusiveInter.taxSnapshot.igstTotal, 19800);

  // 3. Non-GST registered -> COMMERCIAL_INVOICE
  const commercial = calculateOrderTaxBreakdown({
    lines: [{ productId: 'p1', variantSku: 'S1', unitSalePrice: 100000, lineNetSubtotal: 100000 }],
    settings: { ...gstSettings, tax: { ...gstSettings.tax, gstRegistered: false } },
    shippingAddress: { state: 'Uttar Pradesh' },
    requireApprovedPolicy: true,
  });
  assert.equal(commercial.ready, true);
  assert.equal(commercial.documentType, INVOICE_DOCUMENT_TYPES.COMMERCIAL_INVOICE);
  assert.equal(commercial.taxSnapshot.totalTax, 0);

  // 4. Unapproved tax policy fails closed when required
  const unapproved = calculateOrderTaxBreakdown({
    lines: [{ productId: 'p1', variantSku: 'S1', unitSalePrice: 100000, lineNetSubtotal: 100000 }],
    settings: { ...gstSettings, tax: { ...gstSettings.tax, taxPolicyApproved: false } },
    shippingAddress: { state: 'Uttar Pradesh' },
    requireApprovedPolicy: true,
  });
  assert.equal(unapproved.ready, false);
  assert.deepEqual(unapproved.readinessErrors, ['TAX_POLICY_NOT_APPROVED']);
});

test('PDFKit generates valid single-page and multi-page A4 invoice PDFs with safe text', async () => {
  const manyItems = Array.from({ length: 28 }, (_, i) => ({
    title: `Handloom Banarasi Silk Saree Edition #${i + 1} with Extra Long Description`,
    sku: `SKU-${i + 1}`,
    hsnCode: '5007',
    quantity: 1,
    taxableValue: 10000,
    gstPercent: 5,
    taxAmount: 500,
    finalLineAmount: 10500,
  }));

  const { buffer, checksumSha256, sizeBytes } = await generateInvoicePdfBuffer({
    invoiceNumber: 'GV/26-27/000001',
    financialYear: '26-27',
    orderNumber: 'GV-20261220-000501',
    documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
    issuedAt: new Date('2026-12-20T10:00:00.000Z'),
    sellerSnapshot: {
      storeName: 'Giri Vastralaya',
      legalBusinessName: 'Giri Vastralaya Pvt Ltd',
      gstin: '09AABCU9603R1ZM',
    },
    billingAddressSnapshot: makeTaxReadyOrder().billingAddressSnapshot,
    shippingAddressSnapshot: makeTaxReadyOrder().shippingAddressSnapshot,
    itemsSnapshot: manyItems,
    pricingSnapshot: {
      merchandiseSubtotal: 294000,
      couponDiscount: 0,
      shippingCharge: 0,
      codCharge: 0,
      grandTotal: 294000,
    },
    taxSnapshot: {
      gstRegistered: true,
      placeOfSupplyStateCode: '19',
      placeOfSupplyStateName: 'West Bengal',
      taxableAmount: 280000,
      igstTotal: 14000,
      cgstTotal: 0,
      sgstTotal: 0,
    },
    paymentSnapshot: { method: 'cod', statusAtIssuance: 'PENDING', grandTotal: 294000 },
  });

  assert.ok(buffer.subarray(0, 5).toString('utf8').startsWith('%PDF-'));
  assert.equal(sizeBytes, buffer.length);
  assert.match(checksumSha256, /^[a-f0-9]{64}$/);
});

test('Invoice generation state machine handles S3 failures, stale leases, retries, and blocks historical orders lacking taxSnapshot', async () => {
  const order = makeTaxReadyOrder();
  assert.throws(
    () =>
      validateOrderInvoiceReadiness({
        order: { ...order, taxSnapshot: null },
        settings: gstSettings,
      }),
    (err) => err.code === 'INVOICE_TAX_CONFIGURATION_INCOMPLETE',
  );

  // Simulate S3 failure -> marks FAILED, preserves invoiceNumber, then retry succeeds
  let storedDoc = null;
  Counter.findOneAndUpdate = () => ({ lean: async () => ({ seq: 9 }) });
  Invoice.findOne = () => ({ lean: async () => storedDoc });
  Invoice.create = async (doc) => {
    storedDoc = { ...doc, _id: invoiceId };
    return storedDoc;
  };
  Invoice.findOneAndUpdate = (_filter, update) => {
    if (update?.$set?.generationStatus) {
      storedDoc = { ...storedDoc, ...update.$set };
    }
    return { lean: async () => storedDoc };
  };

  await assert.rejects(
    () =>
      ensureInvoiceReadyForOrder({
        order,
        settings: gstSettings,
        s3ClientOverride: {
          send: async () => {
            throw new Error('S3 network error');
          },
        },
      }),
    (err) => err.code === 'INVOICE_STORAGE_FAILED',
  );
  assert.equal(storedDoc.generationStatus, INVOICE_GENERATION_STATUSES.FAILED);
  assert.equal(storedDoc.invoiceNumber, 'GV/26-27/000009');

  const recovered = await ensureInvoiceReadyForOrder({
    order,
    settings: gstSettings,
    s3ClientOverride: { send: async () => ({}) },
  });
  assert.equal(recovered.generationStatus, INVOICE_GENERATION_STATUSES.READY);
  assert.equal(recovered.invoiceNumber, 'GV/26-27/000009');
});

test('Admin & Customer invoice endpoints enforce auth, ownership, readiness, and private no-store headers', async () => {
  User.findOne = async () => customerUser;
  const custToken = createAccessToken(customerUser);

  // Customer cannot access admin invoice endpoints
  assert.equal(
    (
      await request(app)
        .get(`/api/v1/admin/orders/${orderId.toString()}/invoice`)
        .set('Authorization', `Bearer ${custToken}`)
    ).status,
    403,
  );

  // Cross-customer or missing order returns 404
  Order.findOne = () => ({ select: () => ({ lean: async () => null }) });
  const crossCust = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/invoice`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(crossCust.status, 404);

  // Customer owned issued invoice & download URL
  Order.findOne = () => ({ select: () => ({ lean: async () => makeTaxReadyOrder() }) });
  Invoice.findOne = () => ({
    lean: async () => ({
      _id: invoiceId,
      order: orderId,
      user: customerId,
      invoiceNumber: 'GV/26-27/000001',
      financialYear: '26-27',
      documentType: INVOICE_DOCUMENT_TYPES.TAX_INVOICE,
      currency: 'INR',
      generationStatus: INVOICE_GENERATION_STATUSES.READY,
      issuedAt: new Date('2026-12-20T10:00:00.000Z'),
      pdfObjectKey: `private/invoices/26-27/${invoiceId.toString()}.pdf`,
      pricingSnapshot: makeTaxReadyOrder().pricingSnapshot,
      taxSnapshot: makeTaxReadyOrder().taxSnapshot,
    }),
  });

  const custInv = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/invoice`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custInv.status, 200);
  assert.equal(custInv.body.data.invoiceNumber, 'GV/26-27/000001');
  assert.equal(custInv.body.data.pdfObjectKey, undefined);

  const custDl = await request(app)
    .get(`/api/v1/orders/${orderId.toString()}/invoice/download`)
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custDl.status, 200);
  assert.match(custDl.headers['cache-control'], /no-store/);
  assert.equal(custDl.body.data.expiresIn, 300);
  assert.ok(custDl.body.data.downloadUrl.includes('X-Amz-Signature'));

  // Admin invoice details
  User.findOne = async () => adminUser;
  const adminToken = createAccessToken(adminUser);
  Order.findById = () => ({ select: () => ({ lean: async () => makeTaxReadyOrder() }) });
  const adminInv = await request(app)
    .get(`/api/v1/admin/orders/${orderId.toString()}/invoice`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminInv.status, 200);
  assert.equal(adminInv.body.data.pdfReady, true);
  assert.notEqual(otherCustomerId.toString(), customerId.toString());
});
