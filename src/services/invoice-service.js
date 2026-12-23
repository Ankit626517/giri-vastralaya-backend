import crypto from 'node:crypto';

import mongoose from 'mongoose';

import { RESERVATION_STATUSES } from '../constants/inventory-reservation-constants.js';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../constants/order-constants.js';
import {
  INVOICE_DOCUMENT_TYPES,
  INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
  INVOICE_GENERATION_LEASE_MS,
  INVOICE_GENERATION_STATUSES,
  INVOICE_TEMPLATE_VERSION,
} from '../constants/tax-constants.js';
import InventoryReservation from '../models/inventory-reservation-model.js';
import Invoice from '../models/invoice-model.js';
import Order from '../models/order-model.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { allocateInvoiceNumber } from './invoice-numbering-service.js';
import { generateInvoicePdfBuffer } from './invoice-pdf-service.js';
import { createPresignedReadUrl, headObject, putObject } from './s3-service.js';
import { getStoreSettings } from './store-settings-service.js';
import { resolveSellerStateCode } from './tax-calculation-service.js';

export const buildPrivateInvoiceKey = ({ financialYear, invoiceId, workerLockId = null }) =>
  workerLockId
    ? `private/invoices/${financialYear}/${invoiceId.toString()}-${workerLockId}.pdf`
    : `private/invoices/${financialYear}/${invoiceId.toString()}.pdf`;

const buildSafeInvoiceFilename = (invoiceNumber) => {
  const safe = String(invoiceNumber || 'invoice').replace(/[^A-Za-z0-9_-]+/g, '-');
  return `invoice-${safe}.pdf`;
};

export const formatAdminInvoice = (invoice, orderNumber = null) => ({
  invoiceId: invoice._id.toString(),
  orderId: invoice.order ? invoice.order.toString() : null,
  orderNumber: orderNumber || invoice.orderNumber || null,
  invoiceNumber: invoice.invoiceNumber,
  financialYear: invoice.financialYear,
  documentType: invoice.documentType,
  generationStatus: invoice.generationStatus,
  issuedAt: invoice.issuedAt || null,
  currency: invoice.currency,
  totals: {
    merchandiseSubtotal: invoice.pricingSnapshot?.merchandiseSubtotal ?? 0,
    couponDiscount: invoice.pricingSnapshot?.couponDiscount ?? 0,
    shippingCharge: invoice.pricingSnapshot?.shippingCharge ?? 0,
    codCharge: invoice.pricingSnapshot?.codCharge ?? 0,
    taxableAmount: invoice.taxSnapshot?.taxableAmount ?? 0,
    cgstTotal: invoice.taxSnapshot?.cgstTotal ?? 0,
    sgstTotal: invoice.taxSnapshot?.sgstTotal ?? 0,
    igstTotal: invoice.taxSnapshot?.igstTotal ?? 0,
    totalTax: invoice.taxSnapshot?.totalTax ?? 0,
    grandTotal: invoice.pricingSnapshot?.grandTotal ?? 0,
  },
  pdfReady:
    !invoice.isVoided &&
    invoice.generationStatus === INVOICE_GENERATION_STATUSES.READY &&
    Boolean(invoice.pdfObjectKey),
  pdfSizeBytes: invoice.pdfSizeBytes || null,
  generationAttempts: invoice.generationAttempts || 0,
  lastFailureCode: invoice.lastFailureCode || null,
  lastFailureReason: invoice.lastFailureReason || null,
  isVoided: Boolean(invoice.isVoided),
  voidedAt: invoice.voidedAt || null,
  voidedBy: invoice.voidedBy ? invoice.voidedBy.toString() : null,
  voidedByType: invoice.voidedByType || null,
  voidReason: invoice.voidReason || null,
  voidSource: invoice.voidSource || null,
});

export const formatCustomerInvoice = (invoice, orderNumber = null) => ({
  invoiceNumber: invoice.invoiceNumber,
  financialYear: invoice.financialYear,
  documentType: invoice.documentType,
  orderNumber: orderNumber || invoice.orderNumber || null,
  issuedAt: invoice.issuedAt,
  currency: invoice.currency,
  totals: {
    merchandiseSubtotal: invoice.pricingSnapshot?.merchandiseSubtotal ?? 0,
    couponDiscount: invoice.pricingSnapshot?.couponDiscount ?? 0,
    shippingCharge: invoice.pricingSnapshot?.shippingCharge ?? 0,
    codCharge: invoice.pricingSnapshot?.codCharge ?? 0,
    taxableAmount: invoice.taxSnapshot?.taxableAmount ?? 0,
    cgstTotal: invoice.taxSnapshot?.cgstTotal ?? 0,
    sgstTotal: invoice.taxSnapshot?.sgstTotal ?? 0,
    igstTotal: invoice.taxSnapshot?.igstTotal ?? 0,
    totalTax: invoice.taxSnapshot?.totalTax ?? 0,
    grandTotal: invoice.pricingSnapshot?.grandTotal ?? 0,
  },
  downloadAvailable: Boolean(
    !invoice.isVoided &&
    invoice.generationStatus === INVOICE_GENERATION_STATUSES.READY &&
    invoice.issuedAt &&
    invoice.pdfObjectKey,
  ),
});

export const validateOrderInvoiceReadiness = ({ order, settings }) => {
  if (!settings?.tax?.taxPolicyApproved) {
    throw new AppError(
      'Tax policy is not approved in StoreSettings; invoice issuance is blocked',
      409,
      'INVOICE_TAX_CONFIGURATION_INCOMPLETE',
    );
  }

  if (!order.taxSnapshot || !order.billingAddressSnapshot) {
    throw new AppError(
      'Order lacks immutable tax or billing address snapshots required for invoice issuance',
      409,
      'INVOICE_TAX_CONFIGURATION_INCOMPLETE',
    );
  }

  const gstRegistered = Boolean(order.taxSnapshot.gstRegistered);
  if (gstRegistered) {
    if (
      !settings.tax.gstin ||
      !settings.tax.legalBusinessName ||
      !resolveSellerStateCode(settings)
    ) {
      throw new AppError(
        'Seller GSTIN, legalBusinessName, and seller state are required for GST invoices',
        409,
        'INVOICE_TAX_CONFIGURATION_INCOMPLETE',
      );
    }
  }

  const itemsTotal = (order.items || []).reduce((s, it) => s + (it.finalLineAmount || 0), 0);
  const expectedGrandTotal =
    itemsTotal +
    (order.pricingSnapshot?.shippingCharge || 0) +
    (order.pricingSnapshot?.codCharge || 0);

  if (expectedGrandTotal !== order.pricingSnapshot?.grandTotal) {
    throw new AppError(
      'Order line items do not reconcile with order grandTotal',
      409,
      'INVOICE_TOTAL_MISMATCH',
    );
  }

  return true;
};

export const buildInvoiceSnapshotsFromOrder = ({ order, settings }) => {
  validateOrderInvoiceReadiness({ order, settings });

  const sellerSnapshot = {
    storeName: settings.general?.storeName || 'Giri Vastralaya',
    legalBusinessName:
      settings.tax?.legalBusinessName || settings.general?.storeName || 'Giri Vastralaya',
    gstRegistered: Boolean(order.taxSnapshot.gstRegistered),
    gstin: order.taxSnapshot.gstRegistered ? settings.tax?.gstin || null : null,
    stateCode: order.taxSnapshot.sellerStateCode || resolveSellerStateCode(settings),
    businessAddress: settings.general?.businessAddress || null,
    supportEmail: settings.general?.supportEmail || null,
    supportPhone: settings.general?.supportPhone || null,
  };

  return {
    documentType:
      order.taxSnapshot.documentType ||
      (order.taxSnapshot.gstRegistered
        ? INVOICE_DOCUMENT_TYPES.TAX_INVOICE
        : INVOICE_DOCUMENT_TYPES.COMMERCIAL_INVOICE),
    sellerSnapshot,
    customerSnapshot: order.customerSnapshot,
    billingAddressSnapshot: order.billingAddressSnapshot,
    shippingAddressSnapshot: order.shippingAddressSnapshot,
    itemsSnapshot: (order.items || []).map((item) => ({
      productId: item.product ? item.product.toString() : null,
      title: item.title,
      sku: item.sku,
      variantAttributes: item.variantAttributes || {},
      hsnCode: item.hsnCode ?? null,
      quantity: item.quantity,
      unitMrp: item.unitMrp,
      unitSalePrice: item.unitSalePrice,
      productDiscount: item.productDiscount,
      allocatedCouponDiscount: item.allocatedCouponDiscount,
      taxableValue: item.taxableValue ?? item.finalLineAmount,
      gstPercent: item.gstPercent ?? 0,
      taxAmount: item.taxAmount ?? 0,
      cgstAmount: item.cgstAmount ?? 0,
      sgstAmount: item.sgstAmount ?? 0,
      igstAmount: item.igstAmount ?? 0,
      finalLineAmount: item.finalLineAmount,
    })),
    pricingSnapshot: order.pricingSnapshot,
    taxSnapshot: order.taxSnapshot,
    paymentSnapshot: {
      method: order.paymentMethod,
      statusAtIssuance: order.paymentStatus,
      grandTotal: order.pricingSnapshot.grandTotal,
    },
  };
};

/**
 * Ensures an Invoice PDF is generated, uploaded to private S3, and marked READY.
 * Uses durable MongoDB state (PENDING/GENERATING/READY/FAILED) with worker fencing
 * and 5-minute stale lease recovery. Never runs S3 inside a MongoDB transaction.
 */
export const ensureInvoiceReadyForOrder = async ({
  order,
  settings = null,
  now = new Date(),
  s3ClientOverride = undefined,
  pdfGeneratorOverride = null,
}) => {
  const resolvedSettings = settings || (await getStoreSettings());
  const snapshots = buildInvoiceSnapshotsFromOrder({ order, settings: resolvedSettings });

  let invoice = await Invoice.findOne({ order: order._id }).lean();

  if (
    invoice &&
    (invoice.isVoided || invoice.generationStatus === INVOICE_GENERATION_STATUSES.VOIDED)
  ) {
    throw new AppError(
      'Invoice preparation has been voided because the order was cancelled',
      409,
      'INVOICE_PREPARATION_VOIDED',
    );
  }

  if (
    invoice &&
    invoice.generationStatus === INVOICE_GENERATION_STATUSES.READY &&
    invoice.pdfObjectKey
  ) {
    try {
      await headObject({ key: invoice.pdfObjectKey, isPrivate: true, client: s3ClientOverride });
      return invoice;
    } catch {
      // Object missing in S3; fall through to re-acquire generation lease without changing invoiceNumber
    }
  }

  if (!invoice) {
    const { invoiceNumber, financialYear } = await allocateInvoiceNumber({
      prefix: resolvedSettings.tax?.invoicePrefix || 'GV',
      date: now,
    });
    const newId = new mongoose.Types.ObjectId();
    try {
      const created = await Invoice.create({
        _id: newId,
        order: order._id,
        user: order.user,
        invoiceNumber,
        financialYear,
        currency: order.currency,
        generationStatus: INVOICE_GENERATION_STATUSES.PENDING,
        templateVersion: INVOICE_TEMPLATE_VERSION,
        ...snapshots,
      });
      invoice = created?.toObject ? created.toObject() : created;
    } catch (err) {
      if (err.code === 11000) {
        invoice = await Invoice.findOne({ order: order._id }).lean();
      } else {
        throw err;
      }
    }
  }

  if (!invoice) {
    throw new AppError('Failed to initialize invoice record', 500, 'INVOICE_GENERATION_FAILED');
  }

  if (invoice.generationStatus === INVOICE_GENERATION_STATUSES.READY && invoice.pdfObjectKey) {
    return invoice;
  }

  const workerLockId = crypto.randomUUID();
  const staleCutoff = new Date(now.getTime() - INVOICE_GENERATION_LEASE_MS);

  const locked = await Invoice.findOneAndUpdate(
    {
      _id: invoice._id,
      isVoided: { $ne: true },
      generationStatus: { $ne: INVOICE_GENERATION_STATUSES.VOIDED },
      $or: [
        {
          generationStatus: {
            $in: [INVOICE_GENERATION_STATUSES.PENDING, INVOICE_GENERATION_STATUSES.FAILED],
          },
        },
        {
          generationStatus: INVOICE_GENERATION_STATUSES.GENERATING,
          generationStartedAt: { $lte: staleCutoff },
        },
        {
          generationStatus: INVOICE_GENERATION_STATUSES.READY,
          pdfObjectKey: null,
        },
      ],
    },
    {
      $set: {
        generationStatus: INVOICE_GENERATION_STATUSES.GENERATING,
        workerLockId,
        generationStartedAt: now,
        lastFailureCode: null,
        lastFailureReason: null,
      },
      $inc: { generationAttempts: 1 },
    },
    { returnDocument: 'after' },
  ).lean();

  if (!locked) {
    throw new AppError(
      'Invoice generation is currently in progress by another worker; please retry shortly',
      409,
      'INVOICE_GENERATION_IN_PROGRESS',
    );
  }

  const pdfKey = buildPrivateInvoiceKey({
    financialYear: locked.financialYear,
    invoiceId: locked._id,
    workerLockId,
  });

  try {
    const generateFn = pdfGeneratorOverride || generateInvoicePdfBuffer;
    const { buffer, checksumSha256, sizeBytes } = await generateFn({
      ...locked,
      orderNumber: order.orderNumber,
      issuedAt: locked.issuedAt || now,
    });

    await putObject({
      key: pdfKey,
      body: buffer,
      contentType: 'application/pdf',
      cacheControl: 'private, no-store',
      isPrivate: true,
      client: s3ClientOverride,
    });

    const finalized = await Invoice.findOneAndUpdate(
      {
        _id: locked._id,
        generationStatus: INVOICE_GENERATION_STATUSES.GENERATING,
        workerLockId,
        isVoided: { $ne: true },
      },
      {
        $set: {
          generationStatus: INVOICE_GENERATION_STATUSES.READY,
          pdfObjectKey: pdfKey,
          pdfChecksum: checksumSha256,
          pdfSizeBytes: sizeBytes,
          generationCompletedAt: new Date(),
          workerLockId: null,
        },
      },
      { returnDocument: 'after' },
    ).lean();

    if (!finalized) {
      throw new AppError(
        'Invoice generation lease was superseded by another worker',
        409,
        'INVOICE_CONCURRENT_MODIFICATION',
      );
    }

    return finalized;
  } catch (err) {
    const failureCode = err.code || 'INVOICE_GENERATION_FAILED';
    const failureReason = String(err.message || 'Invoice generation failed').slice(0, 450);

    await Invoice.findOneAndUpdate(
      {
        _id: locked._id,
        generationStatus: INVOICE_GENERATION_STATUSES.GENERATING,
        workerLockId,
      },
      {
        $set: {
          generationStatus: INVOICE_GENERATION_STATUSES.FAILED,
          lastFailureCode: failureCode,
          lastFailureReason: failureReason,
          workerLockId: null,
        },
      },
    );

    if (err instanceof AppError) throw err;
    throw new AppError('Failed to generate or store invoice PDF', 502, 'INVOICE_STORAGE_FAILED');
  }
};

export const retryOrderInvoiceGeneration = async ({
  orderId,
  adminId,
  requestId = null,
  s3ClientOverride = undefined,
  pdfGeneratorOverride = null,
}) => {
  const order = await Order.findById(orderId).lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (
    order.status !== ORDER_STATUSES.PROCESSING &&
    order.status !== ORDER_STATUSES.SHIPPED &&
    order.status !== ORDER_STATUSES.DELIVERED
  ) {
    throw new AppError(
      `Invoice cannot be generated for order in status '${order.status}'`,
      409,
      'INVALID_ORDER_TRANSITION',
    );
  }

  if (
    order.paymentMethod === PAYMENT_METHODS.ONLINE &&
    order.paymentStatus !== PAYMENT_STATUSES.PAID
  ) {
    throw new AppError(
      'Online order must be PAID before generating an invoice',
      409,
      'ORDER_PAYMENT_NOT_PAID',
    );
  }

  const reservation = await InventoryReservation.findOne({ order: order._id })
    .select('status')
    .lean();
  if (!reservation || reservation.status !== RESERVATION_STATUSES.COMMITTED) {
    throw new AppError(
      'Order inventory reservation must be COMMITTED before generating an invoice',
      409,
      'INVENTORY_RESERVATION_NOT_COMMITTED',
    );
  }

  const invoice = await ensureInvoiceReadyForOrder({
    order,
    s3ClientOverride,
    pdfGeneratorOverride,
  });

  logger.info('Admin ensured invoice generation', {
    requestId,
    orderId: order._id.toString(),
    invoiceId: invoice._id.toString(),
    invoiceNumber: invoice.invoiceNumber,
    adminId: adminId.toString(),
  });

  return formatAdminInvoice(invoice, order.orderNumber);
};

export const getAdminInvoiceDetails = async ({ orderId }) => {
  const order = await Order.findById(orderId).select('orderNumber').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const invoice = await Invoice.findOne({ order: order._id }).lean();
  if (!invoice) {
    throw new AppError('Invoice not found for order', 404, 'INVOICE_NOT_FOUND');
  }

  return formatAdminInvoice(invoice, order.orderNumber);
};

export const getAdminInvoiceDownloadUrl = async ({ orderId, s3ClientOverride = undefined }) => {
  const order = await Order.findById(orderId).select('orderNumber').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const invoice = await Invoice.findOne({ order: order._id }).lean();
  if (!invoice) {
    throw new AppError('Invoice not found for order', 404, 'INVOICE_NOT_FOUND');
  }

  if (
    invoice.isVoided ||
    invoice.generationStatus === INVOICE_GENERATION_STATUSES.VOIDED ||
    invoice.generationStatus !== INVOICE_GENERATION_STATUSES.READY ||
    !invoice.pdfObjectKey ||
    !invoice.issuedAt
  ) {
    throw new AppError(
      invoice.isVoided || invoice.generationStatus === INVOICE_GENERATION_STATUSES.VOIDED
        ? 'Invoice preparation has been voided'
        : 'Invoice is not yet issued or ready for download',
      409,
      invoice.isVoided || invoice.generationStatus === INVOICE_GENERATION_STATUSES.VOIDED
        ? 'INVOICE_PREPARATION_VOIDED'
        : 'INVOICE_NOT_READY',
    );
  }

  const filename = buildSafeInvoiceFilename(invoice.invoiceNumber);
  const downloadUrl = await createPresignedReadUrl({
    key: invoice.pdfObjectKey,
    isPrivate: true,
    expiresIn: INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
    responseContentDisposition: `attachment; filename="${filename}"`,
    responseContentType: 'application/pdf',
    client: s3ClientOverride,
  });

  return {
    invoiceNumber: invoice.invoiceNumber,
    downloadUrl,
    expiresIn: INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
  };
};

export const getCustomerInvoiceDetails = async ({ orderId, userId }) => {
  const order = await Order.findOne({ _id: orderId, user: userId }).select('orderNumber').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const invoice = await Invoice.findOne({ order: order._id, user: userId }).lean();
  if (!invoice || !invoice.issuedAt || invoice.isVoided) {
    throw new AppError('Invoice not available for this order yet', 404, 'INVOICE_NOT_FOUND');
  }

  return formatCustomerInvoice(invoice, order.orderNumber);
};

export const getCustomerInvoiceDownloadUrl = async ({
  orderId,
  userId,
  s3ClientOverride = undefined,
}) => {
  const order = await Order.findOne({ _id: orderId, user: userId }).select('orderNumber').lean();
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const invoice = await Invoice.findOne({ order: order._id, user: userId }).lean();
  if (!invoice || !invoice.issuedAt || invoice.isVoided) {
    throw new AppError('Invoice not available for this order yet', 404, 'INVOICE_NOT_FOUND');
  }

  if (invoice.generationStatus !== INVOICE_GENERATION_STATUSES.READY || !invoice.pdfObjectKey) {
    throw new AppError('Invoice PDF is not ready for download', 409, 'INVOICE_NOT_READY');
  }

  const filename = buildSafeInvoiceFilename(invoice.invoiceNumber);
  const downloadUrl = await createPresignedReadUrl({
    key: invoice.pdfObjectKey,
    isPrivate: true,
    expiresIn: INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
    responseContentDisposition: `attachment; filename="${filename}"`,
    responseContentType: 'application/pdf',
    client: s3ClientOverride,
  });

  return {
    invoiceNumber: invoice.invoiceNumber,
    downloadUrl,
    expiresIn: INVOICE_DOWNLOAD_URL_EXPIRES_SECONDS,
  };
};

/**
 * Voids an unissued invoice preparation record inside the cancellation transaction.
 * Preserves invoiceNumber, financialYear, snapshots, and generation history.
 * Invalidates active workerLockId so stale workers cannot finalize the invoice.
 * Legally issued invoices (issuedAt != null) block normal cancellation with 409 INVOICE_ALREADY_ISSUED.
 */
export const voidInvoicePreparationInSession = async ({
  orderId,
  actorType,
  actorId = null,
  reason = 'order_cancelled',
  source = 'CUSTOMER_API',
  now = new Date(),
  session = null,
}) => {
  const sessionOpt = session ? { session } : {};
  const invoice = await Invoice.findOne({ order: orderId }, null, sessionOpt).lean();

  if (!invoice) {
    return { status: 'NONE', voided: false, invoice: null };
  }

  if (invoice.issuedAt) {
    throw new AppError(
      'Order already has a legally issued invoice and requires manual reconciliation',
      409,
      'INVOICE_ALREADY_ISSUED',
    );
  }

  if (invoice.isVoided || invoice.generationStatus === INVOICE_GENERATION_STATUSES.VOIDED) {
    return { status: 'ALREADY_VOIDED', voided: false, invoice };
  }

  const voided = await Invoice.findOneAndUpdate(
    { _id: invoice._id, issuedAt: null, isVoided: { $ne: true } },
    {
      $set: {
        generationStatus: INVOICE_GENERATION_STATUSES.VOIDED,
        isVoided: true,
        voidedAt: now,
        voidedBy: actorId,
        voidedByType: actorType,
        voidReason: reason,
        voidSource: source,
        cancellationOrderId: orderId,
        workerLockId: null,
      },
    },
    { returnDocument: 'after', ...sessionOpt },
  ).lean();

  return {
    status: 'VOIDED',
    voided: true,
    invoice: voided || invoice,
  };
};

export default {
  buildPrivateInvoiceKey,
  formatAdminInvoice,
  formatCustomerInvoice,
  validateOrderInvoiceReadiness,
  buildInvoiceSnapshotsFromOrder,
  ensureInvoiceReadyForOrder,
  retryOrderInvoiceGeneration,
  getAdminInvoiceDetails,
  getAdminInvoiceDownloadUrl,
  getCustomerInvoiceDetails,
  getCustomerInvoiceDownloadUrl,
  voidInvoicePreparationInSession,
};
