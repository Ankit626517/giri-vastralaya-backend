import 'dotenv/config';

const getRequiredEnv = (name) => {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
};

const getPositiveIntegerEnv = (name) => {
  const value = Number(getRequiredEnv(name));

  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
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

export const getClientUrl = () => getRequiredEnv('CLIENT_URL');

export const getEmailHost = () => getRequiredEnv('EMAIL_HOST');

export const getEmailPort = () => getPositiveIntegerEnv('EMAIL_PORT');

export const getEmailUsername = () => getRequiredEnv('EMAIL_USERNAME');

export const getEmailPassword = () => getRequiredEnv('EMAIL_PASSWORD');

export const getEmailFrom = () => getRequiredEnv('EMAIL_FROM');

export const getPasswordResetExpiresInMilliseconds = () =>
  getPositiveIntegerEnv('PASSWORD_RESET_EXPIRES_IN_MINUTES') * 60 * 1000;

export const getEmailVerificationExpiresInMilliseconds = () =>
  getPositiveIntegerEnv('EMAIL_VERIFICATION_EXPIRES_IN_HOURS') * 60 * 60 * 1000;

