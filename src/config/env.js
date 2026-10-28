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

export const DEFAULT_STORE_NAME = 'Giri Vastralaya';

export const getStoreName = () => process.env.STORE_NAME?.trim() || DEFAULT_STORE_NAME;

export const getEmailFrom = () => {
  const from = getRequiredEnv('EMAIL_FROM').trim();
  const storeName = getStoreName();

  if (from.includes('<') && from.includes('>')) {
    return from;
  }

  return `"${storeName}" <${from}>`;
};

export const getPasswordResetExpiresInMilliseconds = () => {
  const value = process.env.PASSWORD_RESET_EXPIRES_IN_MINUTES;
  if (!value) return 15 * 60 * 1000;
  return getPositiveIntegerEnv('PASSWORD_RESET_EXPIRES_IN_MINUTES') * 60 * 1000;
};

export const getEmailVerificationExpiresInMilliseconds = () => {
  const value = process.env.EMAIL_VERIFICATION_EXPIRES_IN_HOURS;
  if (!value) return 24 * 60 * 60 * 1000;
  return getPositiveIntegerEnv('EMAIL_VERIFICATION_EXPIRES_IN_HOURS') * 60 * 60 * 1000;
};

export const getGoogleClientId = () => getRequiredEnv('GOOGLE_CLIENT_ID');

export const getMaxLoginAttempts = () => {
  const value = process.env.MAX_LOGIN_ATTEMPTS;
  if (!value) return 5;
  return getPositiveIntegerEnv('MAX_LOGIN_ATTEMPTS');
};

export const getLockoutDurationInMilliseconds = () => {
  const value = process.env.LOCKOUT_DURATION_MINUTES;
  if (!value) return 15 * 60 * 1000;
  return getPositiveIntegerEnv('LOCKOUT_DURATION_MINUTES') * 60 * 1000;
};

export const getAwsRegion = () => process.env.AWS_REGION?.trim() || 'ap-south-1';
export const getAwsPublicBucket = () => process.env.AWS_S3_PUBLIC_BUCKET?.trim() || 'public-bucket';
export const getAwsPrivateBucket = () => process.env.AWS_S3_PRIVATE_BUCKET?.trim() || 'private-bucket';
export const getAwsAccessKeyId = () => process.env.AWS_ACCESS_KEY_ID?.trim() || 'test-key-id';
export const getAwsSecretAccessKey = () => process.env.AWS_SECRET_ACCESS_KEY?.trim() || 'test-secret-key';
export const getCloudFrontDomain = () => process.env.CLOUDFRONT_DOMAIN?.trim() || null;

export const getAdminSeedEmail = () => getRequiredEnv('ADMIN_SEED_EMAIL');
export const getAdminSeedPassword = () => getRequiredEnv('ADMIN_SEED_PASSWORD');




