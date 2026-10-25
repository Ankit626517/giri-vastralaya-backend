import 'dotenv/config';

const getRequiredEnv = (name) => {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
};

export const getDatabaseUri = () => getRequiredEnv('MONGODB_URI');

export const getPort = () => {
  const port = Number(getRequiredEnv('PORT'));

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error('PORT must be a positive integer');
  }

  return port;
};

export const getJwtAccessSecret = () => getRequiredEnv('JWT_ACCESS_SECRET');

export const getJwtAccessExpiresIn = () => getRequiredEnv('JWT_ACCESS_EXPIRES_IN');

export const getJwtRefreshSecret = () => getRequiredEnv('JWT_REFRESH_SECRET');

export const getJwtRefreshExpiresIn = () => getRequiredEnv('JWT_REFRESH_EXPIRES_IN');
