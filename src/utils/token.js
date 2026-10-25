import crypto from 'node:crypto';

import jwt from 'jsonwebtoken';

import {
  getJwtAccessExpiresIn,
  getJwtAccessSecret,
  getJwtRefreshExpiresIn,
  getJwtRefreshSecret,
} from '../config/env.js';

export const createAccessToken = (user) =>
  jwt.sign({ role: user.role }, getJwtAccessSecret(), {
    expiresIn: getJwtAccessExpiresIn(),
    subject: user.id,
  });

export const createRefreshToken = (user) =>
  jwt.sign({ type: 'refresh', jti: crypto.randomUUID() }, getJwtRefreshSecret(), {
    expiresIn: getJwtRefreshExpiresIn(),
    subject: user.id,
  });

export const verifyAccessToken = (token) => jwt.verify(token, getJwtAccessSecret());

export const verifyRefreshToken = (token) => {
  const payload = jwt.verify(token, getJwtRefreshSecret());

  if (payload.type !== 'refresh') {
    throw new jwt.JsonWebTokenError('Invalid refresh token');
  }

  return payload;
};

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const getTokenExpiryDate = (token) => {
  const payload = jwt.decode(token);

  if (!payload || typeof payload.exp !== 'number') {
    throw new Error('Token expiry is missing');
  }

  return new Date(payload.exp * 1000);
};
