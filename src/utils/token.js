import jwt from 'jsonwebtoken';

import { getJwtAccessExpiresIn, getJwtAccessSecret } from '../config/env.js';

export const createAccessToken = (user) =>
  jwt.sign({ role: user.role }, getJwtAccessSecret(), {
    expiresIn: getJwtAccessExpiresIn(),
    subject: user.id,
  });
