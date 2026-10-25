import nodemailer from 'nodemailer';

import {
  getEmailFrom,
  getEmailHost,
  getEmailPassword,
  getEmailPort,
  getEmailUsername,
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
  await createTransport().sendMail({
    from: getEmailFrom(),
    to: recipient,
    subject: 'Reset your Giri Vastralaya password',
    text: `Use this link to reset your password: ${resetUrl}`,
    html: `<p>Use the link below to reset your password.</p><p><a href="${resetUrl}">Reset password</a></p>`,
  });
};

const emailService = { sendPasswordResetEmail };

export default emailService;
