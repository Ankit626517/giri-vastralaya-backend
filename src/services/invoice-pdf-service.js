import crypto from 'node:crypto';

import PDFDocument from 'pdfkit';

import { INVOICE_DOCUMENT_TYPES, MAX_INVOICE_PDF_BYTES } from '../constants/tax-constants.js';
import { AppError } from '../utils/app-error.js';

const formatINR = (paise) => `Rs. ${(Number(paise || 0) / 100).toFixed(2)}`;

const formatDateIST = (dateInput) => {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(dt);
};

const safeText = (val, fallback = '-') => {
  if (val === null || val === undefined) return fallback;
  const cleaned = String(val)
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  return cleaned || fallback;
};

const formatAddressBlock = (addr) => {
  if (!addr) return '-';
  const lines = [
    safeText(addr.name, ''),
    safeText(addr.line1, ''),
    safeText(addr.line2, ''),
    addr.landmark ? `Landmark: ${safeText(addr.landmark, '')}` : '',
    [safeText(addr.city, ''), safeText(addr.state, ''), safeText(addr.pincode, '')]
      .filter(Boolean)
      .join(', '),
    addr.phone ? `Phone: ${safeText(addr.phone, '')}` : '',
  ].filter(Boolean);
  return lines.join('\n');
};

const getDocumentTitle = (documentType) => {
  if (documentType === INVOICE_DOCUMENT_TYPES.TAX_INVOICE) return 'TAX INVOICE';
  if (documentType === INVOICE_DOCUMENT_TYPES.BILL_OF_SUPPLY) return 'BILL OF SUPPLY';
  return 'COMMERCIAL INVOICE';
};

/**
 * Generates an A4 PDF invoice buffer synchronously from immutable invoice snapshots
 * with zero remote fetches (no external fonts, images, or URLs).
 */
export const generateInvoicePdfBuffer = async (invoice) =>
  new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
        info: {
          Title: `Invoice ${safeText(invoice.invoiceNumber)}`,
          Author: safeText(
            invoice.sellerSnapshot?.legalBusinessName || invoice.sellerSnapshot?.storeName,
          ),
        },
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('error', (err) => reject(err));
      doc.on('end', () => {
        const buffer = Buffer.concat(chunks);
        if (buffer.length === 0 || buffer.length > MAX_INVOICE_PDF_BYTES) {
          return reject(
            new AppError(
              'Generated invoice PDF exceeds permitted size limits',
              500,
              'INVOICE_GENERATION_FAILED',
            ),
          );
        }
        const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        return resolve({
          buffer,
          checksumSha256,
          sizeBytes: buffer.length,
        });
      });

      const pageWidth = doc.page.width - 80;
      const seller = invoice.sellerSnapshot || {};
      const tax = invoice.taxSnapshot || {};
      const pricing = invoice.pricingSnapshot || {};
      const payment = invoice.paymentSnapshot || {};
      const isGst = Boolean(tax.gstRegistered);

      // Header
      doc
        .font('Helvetica-Bold')
        .fontSize(18)
        .text(safeText(seller.storeName, 'Giri Vastralaya'), 40, 40);
      doc.font('Helvetica').fontSize(9);
      const sellerSub = [
        seller.legalBusinessName ? `Legal Name: ${safeText(seller.legalBusinessName)}` : '',
        seller.businessAddress
          ? formatAddressBlock(seller.businessAddress).replace(/\n/g, ', ')
          : '',
        isGst && seller.gstin ? `GSTIN: ${safeText(seller.gstin)}` : '',
        seller.supportEmail ? `Email: ${safeText(seller.supportEmail)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      if (sellerSub) {
        doc.text(sellerSub, 40, 62, { width: 320 });
      }

      doc
        .font('Helvetica-Bold')
        .fontSize(14)
        .text(getDocumentTitle(invoice.documentType), 370, 40, { width: 185, align: 'right' });
      doc
        .font('Helvetica')
        .fontSize(9)
        .text(
          [
            `Invoice No: ${safeText(invoice.invoiceNumber)}`,
            `Invoice Date: ${formatDateIST(invoice.issuedAt || new Date())}`,
            `Order No: ${safeText(invoice.orderNumber)}`,
            `Financial Year: ${safeText(invoice.financialYear)}`,
            tax.placeOfSupplyStateName
              ? `Place of Supply: ${safeText(tax.placeOfSupplyStateName)} (${safeText(tax.placeOfSupplyStateCode)})`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          370,
          60,
          { width: 185, align: 'right' },
        );

      doc.moveDown(1.5);
      const addrTop = Math.max(doc.y, 125);
      doc
        .moveTo(40, addrTop)
        .lineTo(40 + pageWidth, addrTop)
        .strokeColor('#CBD5E1')
        .stroke();

      // Billing & Shipping Addresses
      const addrY = addrTop + 10;
      doc.font('Helvetica-Bold').fontSize(10).text('Billing Address', 40, addrY);
      doc
        .font('Helvetica')
        .fontSize(9)
        .text(formatAddressBlock(invoice.billingAddressSnapshot), 40, addrY + 14, { width: 245 });
      const billEndY = doc.y;

      doc.font('Helvetica-Bold').fontSize(10).text('Shipping Address', 305, addrY);
      doc
        .font('Helvetica')
        .fontSize(9)
        .text(formatAddressBlock(invoice.shippingAddressSnapshot), 305, addrY + 14, { width: 245 });
      const shipEndY = doc.y;

      let cursorY = Math.max(billEndY, shipEndY) + 16;

      const drawTableHeader = (y) => {
        doc.rect(40, y, pageWidth, 20).fill('#F1F5F9');
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
        doc.text('Item / SKU', 44, y + 6, { width: 180 });
        doc.text('HSN', 226, y + 6, { width: 42 });
        doc.text('Qty', 270, y + 6, { width: 28, align: 'right' });
        doc.text('Taxable', 302, y + 6, { width: 65, align: 'right' });
        doc.text('GST', 370, y + 6, { width: 45, align: 'right' });
        doc.text('Tax Amt', 418, y + 6, { width: 58, align: 'right' });
        doc.text('Total', 480, y + 6, { width: 70, align: 'right' });
        return y + 24;
      };

      cursorY = drawTableHeader(cursorY);

      for (const item of invoice.itemsSnapshot || []) {
        const titleText = `${safeText(item.title)} (${safeText(item.sku)})`;
        doc.font('Helvetica').fontSize(8);
        const titleHeight = doc.heightOfString(titleText, { width: 180 });
        const rowHeight = Math.max(titleHeight + 8, 20);

        if (cursorY + rowHeight > doc.page.height - 130) {
          doc.addPage();
          cursorY = drawTableHeader(40);
        }

        doc.fillColor('#1E293B').font('Helvetica').fontSize(8);
        doc.text(titleText, 44, cursorY, { width: 180 });
        doc.text(safeText(item.hsnCode, '-'), 226, cursorY, { width: 42 });
        doc.text(String(item.quantity || 1), 270, cursorY, { width: 28, align: 'right' });
        doc.text(formatINR(item.taxableValue ?? item.finalLineAmount), 302, cursorY, {
          width: 65,
          align: 'right',
        });
        doc.text(isGst ? `${item.gstPercent ?? 0}%` : '0%', 370, cursorY, {
          width: 45,
          align: 'right',
        });
        doc.text(formatINR(item.taxAmount ?? 0), 418, cursorY, { width: 58, align: 'right' });
        doc.text(formatINR(item.finalLineAmount), 480, cursorY, { width: 70, align: 'right' });

        cursorY += rowHeight;
        doc
          .moveTo(40, cursorY - 3)
          .lineTo(40 + pageWidth, cursorY - 3)
          .strokeColor('#E2E8F0')
          .stroke();
      }

      if (cursorY + 150 > doc.page.height - 40) {
        doc.addPage();
        cursorY = 40;
      }

      cursorY += 12;

      // Summary Box
      const summaryLeft = 320;
      const summaryRows = [
        ['Merchandise Subtotal', formatINR(pricing.merchandiseSubtotal)],
        ...(pricing.couponDiscount > 0
          ? [['Coupon Discount', `- ${formatINR(pricing.couponDiscount)}`]]
          : []),
        ['Shipping Charge', formatINR(pricing.shippingCharge)],
        ...(pricing.codCharge > 0 ? [['COD Charge', formatINR(pricing.codCharge)]] : []),
        ...(isGst
          ? [
              ['Total Taxable Value', formatINR(tax.taxableAmount)],
              ...(tax.cgstTotal > 0 ? [['CGST', formatINR(tax.cgstTotal)]] : []),
              ...(tax.sgstTotal > 0 ? [['SGST', formatINR(tax.sgstTotal)]] : []),
              ...(tax.igstTotal > 0 ? [['IGST', formatINR(tax.igstTotal)]] : []),
            ]
          : []),
      ];

      doc.font('Helvetica').fontSize(9).fillColor('#334155');
      for (const [label, val] of summaryRows) {
        doc.text(label, summaryLeft, cursorY, { width: 130 });
        doc.text(val, summaryLeft + 135, cursorY, { width: 100, align: 'right' });
        cursorY += 14;
      }

      doc
        .moveTo(summaryLeft, cursorY + 2)
        .lineTo(40 + pageWidth, cursorY + 2)
        .strokeColor('#0F172A')
        .stroke();
      cursorY += 8;
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A');
      doc.text('Grand Total', summaryLeft, cursorY, { width: 130 });
      doc.text(formatINR(pricing.grandTotal), summaryLeft + 135, cursorY, {
        width: 100,
        align: 'right',
      });

      // Payment Status at Issuance (never mark COD PENDING as paid)
      const paymentY = cursorY + 26;
      doc.font('Helvetica').fontSize(8.5).fillColor('#475569');
      doc.text(
        `Payment Method: ${safeText(payment.method).toUpperCase()} | Payment Status at Issuance: ${safeText(payment.statusAtIssuance)}`,
        40,
        paymentY,
      );
      doc.text(
        'This is a computer-generated invoice issued from authoritative order snapshots.',
        40,
        paymentY + 14,
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });

export default {
  generateInvoicePdfBuffer,
};
