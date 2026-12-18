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

export const getStoreName = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('STORE_NAME').trim();
  }
  return process.env.STORE_NAME?.trim() || DEFAULT_STORE_NAME;
};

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

export const getAwsRegion = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('AWS_REGION').trim();
  }
  return process.env.AWS_REGION?.trim() || 'ap-south-1';
};

export const getAwsPublicBucket = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('AWS_S3_PUBLIC_BUCKET').trim();
  }
  return process.env.AWS_S3_PUBLIC_BUCKET?.trim() || 'public-bucket';
};

export const getAwsPrivateBucket = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('AWS_S3_PRIVATE_BUCKET').trim();
  }
  return process.env.AWS_S3_PRIVATE_BUCKET?.trim() || 'private-bucket';
};

export const getAwsAccessKeyId = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('AWS_ACCESS_KEY_ID').trim();
  }
  return process.env.AWS_ACCESS_KEY_ID?.trim() || 'test-key-id';
};

export const getAwsSecretAccessKey = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('AWS_SECRET_ACCESS_KEY').trim();
  }
  return process.env.AWS_SECRET_ACCESS_KEY?.trim() || 'test-secret-key';
};

export const getCloudFrontDomain = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('CLOUDFRONT_DOMAIN').trim();
  }
  return process.env.CLOUDFRONT_DOMAIN?.trim() || null;
};

export const getAdminUrl = () => {
  if (process.env.NODE_ENV === 'production') {
    return getRequiredEnv('ADMIN_URL').trim();
  }
  return process.env.ADMIN_URL?.trim() || 'http://localhost:5174';
};

export const getAdminSeedEmail = () => getRequiredEnv('ADMIN_SEED_EMAIL');
export const getAdminSeedPassword = () => getRequiredEnv('ADMIN_SEED_PASSWORD');

export const getBcryptRounds = () => {
  const raw = process.env.BCRYPT_ROUNDS;
  if (!raw) return 12;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? 12 : parsed;
};

export const DEFAULT_REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = 15000;

/**
 * Trade-off: A shorter grace window reduces replay exposure if a token is stolen,
 * but increases the risk of a false-positive reuse detection (which revokes all
 * sessions across every device) if high network jitter or client dropped responses
 * cause a retried request to arrive after the window expires.
 * Range: 0 to 120,000 ms (default: 15,000 ms).
 */
export const getRefreshTokenReuseGraceWindowMs = () => {
  const raw = process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return DEFAULT_REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 120000) {
    throw new Error(
      `REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS must be an integer between 0 and 120000 (received: ${raw})`,
    );
  }
  return parsed;
};

export const validateRequiredEnv = () => {
  const isProd = process.env.NODE_ENV === 'production';

  const requiredInAll = [
    'MONGODB_URI',
    'PORT',
    'JWT_ACCESS_SECRET',
    'JWT_ACCESS_EXPIRES_IN',
    'JWT_REFRESH_SECRET',
    'JWT_REFRESH_EXPIRES_IN',
    'CLIENT_URL',
  ];

  const requiredInProduction = [
    ...requiredInAll,
    'ADMIN_URL',
    'EMAIL_HOST',
    'EMAIL_PORT',
    'EMAIL_USERNAME',
    'EMAIL_PASSWORD',
    'EMAIL_FROM',
    'STORE_NAME',
    'GOOGLE_CLIENT_ID',
    'AWS_REGION',
    'AWS_S3_PUBLIC_BUCKET',
    'AWS_S3_PRIVATE_BUCKET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'CLOUDFRONT_DOMAIN',
  ];

  const listToCheck = isProd ? requiredInProduction : requiredInAll;

  for (const name of listToCheck) {
    const val = process.env[name];
    if (!val || typeof val !== 'string' || !val.trim()) {
      throw new Error(`Missing required environment variable in production: ${name}`);
    }
  }

  if (isProd) {
    const bcryptRounds = getBcryptRounds();
    if (bcryptRounds < 12) {
      throw new Error(
        `Production security violation: BCRYPT_ROUNDS must be at least 12 (received: ${bcryptRounds})`,
      );
    }

    getRefreshTokenReuseGraceWindowMs();
  }
};

export const getRazorpayKeyId = () => process.env.RAZORPAY_KEY_ID?.trim() || '';

export const getRazorpayKeySecret = () => process.env.RAZORPAY_KEY_SECRET?.trim() || '';

export const getRazorpayWebhookSecret = () => process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';

export const isRazorpayConfigured = () => Boolean(getRazorpayKeyId() && getRazorpayKeySecret());

export const getRazorpayConfig = () => {
  const keyId = getRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();
  if (!keyId || !keySecret) {
    return null;
  }
  return { keyId, keySecret };
};
