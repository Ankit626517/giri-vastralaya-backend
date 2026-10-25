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

const emailService = {
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWelcomeEmail,
};

export default emailService;

