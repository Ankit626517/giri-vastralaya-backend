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

const emailService = {
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWelcomeEmail,
  sendOrderConfirmationEmail,
};

export default emailService;
