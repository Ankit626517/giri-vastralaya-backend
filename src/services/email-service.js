import nodemailer from 'nodemailer';

import {
  getEmailFrom,
  getEmailHost,
  getEmailPassword,
  getEmailPort,
  getEmailUsername,
  getStoreName,
} from '../config/env.js';

const createTransport = () => {
  const port = getEmailPort();

  return nodemailer.createTransport({
    host: getEmailHost(),
    port,
    secure: port === 465,
    auth: {
      user: getEmailUsername(),
      pass: getEmailPassword(),
    },
  });
};

export const sendPasswordResetEmail = async ({ recipient, resetUrl }) => {
  const storeName = getStoreName();

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Reset your ${storeName} password`,
    text: `Use this link to reset your password: ${resetUrl}`,
    html: `<p>Use the link below to reset your password.</p><p><a href="${resetUrl}">Reset password</a></p>`,
  });
};

export const sendVerificationEmail = async ({ recipient, verificationUrl }) => {
  const storeName = getStoreName();

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Verify your email address - ${storeName}`,
    text: `Welcome to ${storeName}! Please verify your email address using this link: ${verificationUrl}`,
    html: `<p>Welcome to ${storeName}!</p><p>Please verify your email address by clicking the link below:</p><p><a href="${verificationUrl}">Verify Email</a></p>`,
  });
};

export const sendWelcomeEmail = async ({ recipient, name }) => {
  const storeName = getStoreName();
  const greeting = name ? `Hello ${name},` : 'Hello,';

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Welcome to ${storeName}`,
    text: `${greeting}\n\nWelcome to ${storeName}! Your email address has been verified. You can now explore our collections and place orders.\n\nHappy shopping!`,
    html: `<p>${greeting}</p><p>Welcome to ${storeName}! Your email address has been verified. You can now explore our collections and place orders.</p><p>Happy shopping!</p>`,
  });
};

export const sendOrderConfirmationEmail = async ({
  recipient,
  name,
  orderNumber,
  grandTotalPaise,
  paymentMethod,
}) => {
  const storeName = getStoreName();
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const formattedAmount = `Rs. ${(grandTotalPaise / 100).toFixed(2)}`;
  const paymentNote =
    paymentMethod === 'cod'
      ? 'Payment Method: Cash on Delivery (payable upon delivery)'
      : 'Payment Method: Online Payment';

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Order Confirmed (${orderNumber}) - ${storeName}`,
    text: `${greeting}\n\nYour order ${orderNumber} has been confirmed.\nTotal: ${formattedAmount}\n${paymentNote}\n\nThank you for shopping with ${storeName}!`,
    html: `<p>${greeting}</p><p>Your order <strong>${orderNumber}</strong> has been confirmed.</p><p>Total: <strong>${formattedAmount}</strong></p><p>${paymentNote}</p><p>Thank you for shopping with ${storeName}!</p>`,
  });
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const sendOrderDispatchedEmail = async ({
  recipient,
  name,
  orderNumber,
  courierName,
  trackingNumber,
  trackingUrl = null,
  estimatedDeliveryDate = null,
  shippedAt = new Date(),
  invoiceNumber = null,
}) => {
  const storeName = getStoreName();
  const safeName = name ? escapeHtml(name) : null;
  const greetingText = name ? `Hello ${name},` : 'Hello,';
  const greetingHtml = safeName ? `Hello ${safeName},` : 'Hello,';
  const safeOrderNumber = escapeHtml(orderNumber);
  const safeCourier = escapeHtml(courierName);
  const safeTracking = escapeHtml(trackingNumber);
  const safeStore = escapeHtml(storeName);
  const shippedDateStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
  }).format(shippedAt instanceof Date ? shippedAt : new Date(shippedAt));

  const safeTrackingUrl =
    typeof trackingUrl === 'string' && trackingUrl.startsWith('https://') ? trackingUrl : null;

  const textLines = [
    greetingText,
    '',
    `Your order ${orderNumber} has been shipped.`,
    `Courier: ${courierName}`,
    `Tracking Number: ${trackingNumber}`,
    `Shipped On: ${shippedDateStr}`,
  ];
  if (estimatedDeliveryDate) {
    textLines.push(`Estimated Delivery Date: ${estimatedDeliveryDate}`);
  }
  if (invoiceNumber) {
    textLines.push(`Invoice Number: ${invoiceNumber} (available to download in My Orders)`);
  }
  if (safeTrackingUrl) {
    textLines.push(`Track your package: ${safeTrackingUrl}`);
  }
  textLines.push('', `Thank you for shopping with ${storeName}!`);

  const htmlParts = [
    `<p>${greetingHtml}</p>`,
    `<p>Your order <strong>${safeOrderNumber}</strong> has been shipped.</p>`,
    `<p>Courier: <strong>${safeCourier}</strong><br/>Tracking Number: <strong>${safeTracking}</strong><br/>Shipped On: ${escapeHtml(shippedDateStr)}`,
  ];
  if (estimatedDeliveryDate) {
    htmlParts.push(`<br/>Estimated Delivery Date: ${escapeHtml(estimatedDeliveryDate)}`);
  }
  if (invoiceNumber) {
    htmlParts.push(
      `<br/>Invoice Number: <strong>${escapeHtml(invoiceNumber)}</strong> (available in My Orders)`,
    );
  }
  htmlParts.push('</p>');
  if (safeTrackingUrl) {
    htmlParts.push(
      `<p><a href="${escapeHtml(safeTrackingUrl)}" rel="noopener noreferrer">Track Shipment</a></p>`,
    );
  }
  htmlParts.push(`<p>Thank you for shopping with ${safeStore}!</p>`);

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Order Shipped (${orderNumber}) - ${storeName}`,
    text: textLines.join('\n'),
    html: htmlParts.join(''),
  });
};

export const sendOrderCancellationEmail = async ({
  recipient,
  name,
  orderNumber,
  safeReason,
  reasonNote = null,
  paymentMethod,
  refundableAmountPaise = 0,
  refundStatus = null,
}) => {
  const storeName = getStoreName();
  const safeStore = escapeHtml(storeName);
  const safeName = name ? escapeHtml(name) : null;
  const greetingText = name ? `Hello ${name},` : 'Hello,';
  const greetingHtml = safeName ? `Hello ${safeName},` : 'Hello,';
  const safeOrderNumber = escapeHtml(orderNumber);
  const safeReasonText = safeReason || 'Order cancelled';
  const paymentLabel = paymentMethod === 'cod' ? 'Cash on Delivery' : 'Online Payment';

  const textLines = [
    greetingText,
    '',
    `Your order ${orderNumber} has been cancelled.`,
    `Reason: ${safeReasonText}`,
  ];
  if (reasonNote) {
    textLines.push(`Note: ${reasonNote}`);
  }
  textLines.push(`Payment Method: ${paymentLabel}`);

  const htmlParts = [
    `<p>${greetingHtml}</p>`,
    `<p>Your order <strong>${safeOrderNumber}</strong> has been cancelled.</p>`,
    `<p>Reason: ${escapeHtml(safeReasonText)}`,
  ];
  if (reasonNote) {
    htmlParts.push(`<br/>Note: ${escapeHtml(reasonNote)}`);
  }
  htmlParts.push(`<br/>Payment Method: ${escapeHtml(paymentLabel)}`);

  if (refundStatus && refundableAmountPaise > 0) {
    const formattedRefund = `Rs. ${(refundableAmountPaise / 100).toFixed(2)}`;
    textLines.push(
      `Refundable Amount: ${formattedRefund}`,
      'Refund Status: Obligation recorded and pending initiation (refund has not been initiated yet).',
    );
    htmlParts.push(
      `<br/>Refundable Amount: <strong>${escapeHtml(formattedRefund)}</strong>`,
      '<br/>Refund Status: Obligation recorded and pending initiation (refund has not been initiated yet).',
    );
  }

  textLines.push('', `Thank you for shopping with ${storeName}.`);
  htmlParts.push('</p>', `<p>Thank you for shopping with ${safeStore}.</p>`);

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Order Cancelled (${orderNumber}) - ${storeName}`,
    text: textLines.join('\n'),
    html: htmlParts.join(''),
  });
};

export const sendAdminOrderCancellationEmail = async ({
  recipient,
  orderNumber,
  previousStatus,
  actorType,
  reasonCode,
  hasRefundObligation = false,
  hasPendingInventoryVerification = false,
}) => {
  const storeName = getStoreName();
  const safeStore = escapeHtml(storeName);
  const safeOrderNumber = escapeHtml(orderNumber);

  const textLines = [
    `Order ${orderNumber} was cancelled.`,
    `Previous Status: ${previousStatus || 'N/A'}`,
    `Cancelled By: ${actorType}`,
    `Reason Code: ${reasonCode}`,
    `Refund Obligation Created: ${hasRefundObligation ? 'Yes' : 'No'}`,
    `Inventory Verification Pending: ${hasPendingInventoryVerification ? 'Yes' : 'No'}`,
  ];

  const html = [
    `<p><strong>${safeStore}</strong> — Order Cancellation Alert</p>`,
    `<p>Order <strong>${safeOrderNumber}</strong> was cancelled.<br/>`,
    `Previous Status: ${escapeHtml(previousStatus || 'N/A')}<br/>`,
    `Cancelled By: ${escapeHtml(actorType)}<br/>`,
    `Reason Code: ${escapeHtml(reasonCode)}<br/>`,
    `Refund Obligation Created: ${hasRefundObligation ? 'Yes' : 'No'}<br/>`,
    `Inventory Verification Pending: ${hasPendingInventoryVerification ? 'Yes' : 'No'}</p>`,
  ].join('');

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `[Admin] Order Cancelled (${orderNumber}) - ${storeName}`,
    text: textLines.join('\n'),
    html,
  });
};

export const sendInventoryRestorationPendingEmail = async ({
  recipient,
  orderNumber,
  restorationId,
  itemCount = 0,
}) => {
  const storeName = getStoreName();
  const safeStore = escapeHtml(storeName);

  const text = [
    `Physical inventory verification is required for cancelled order ${orderNumber}.`,
    `Restoration ID: ${restorationId}`,
    `Line Items: ${itemCount}`,
    'Committed stock remains unavailable until verified in the admin panel.',
  ].join('\n');

  const html = [
    `<p><strong>${safeStore}</strong> — Inventory Verification Required</p>`,
    `<p>Cancelled order <strong>${escapeHtml(orderNumber)}</strong> has committed stock awaiting verification.<br/>`,
    `Restoration ID: ${escapeHtml(restorationId)}<br/>`,
    `Line Items: ${escapeHtml(itemCount)}</p>`,
    '<p>Stock remains unavailable until verified in the admin panel.</p>',
  ].join('');

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `[Admin] Inventory Verification Required (${orderNumber}) - ${storeName}`,
    text,
    html,
  });
};

export const sendLatePaymentRefundPendingEmail = async ({
  recipient,
  name,
  orderNumber,
  capturedAmountPaise = 0,
}) => {
  const storeName = getStoreName();
  const safeStore = escapeHtml(storeName);
  const safeName = name ? escapeHtml(name) : null;
  const greetingText = name ? `Hello ${name},` : 'Hello,';
  const greetingHtml = safeName ? `Hello ${safeName},` : 'Hello,';
  const formattedAmount = `Rs. ${(capturedAmountPaise / 100).toFixed(2)}`;

  const text = [
    greetingText,
    '',
    `We received a payment of ${formattedAmount} for your cancelled order ${orderNumber}.`,
    'Your order remains cancelled and will not be shipped.',
    'A refund obligation has been recorded for review and processing.',
    '',
    `Thank you for your patience, ${storeName}.`,
  ].join('\n');

  const html = [
    `<p>${greetingHtml}</p>`,
    `<p>We received a payment of <strong>${escapeHtml(formattedAmount)}</strong> for your cancelled order <strong>${escapeHtml(orderNumber)}</strong>.</p>`,
    '<p>Your order remains cancelled and will not be shipped. A refund obligation has been recorded for review and processing.</p>',
    `<p>Thank you for your patience, ${safeStore}.</p>`,
  ].join('');

  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: `Payment Received for Cancelled Order (${orderNumber}) - ${storeName}`,
    text,
    html,
  });
};

const emailService = {
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWelcomeEmail,
  sendOrderConfirmationEmail,
  sendOrderDispatchedEmail,
  sendOrderCancellationEmail,
  sendAdminOrderCancellationEmail,
  sendInventoryRestorationPendingEmail,
  sendLatePaymentRefundPendingEmail,
};

export default emailService;
