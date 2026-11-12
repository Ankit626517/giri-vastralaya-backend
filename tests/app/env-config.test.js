import assert from 'node:assert/strict';
import test from 'node:test';

const {
  getAwsAccessKeyId,
  getAwsPrivateBucket,
  getAwsPublicBucket,
  getAwsRegion,
  getAwsSecretAccessKey,
  getBcryptRounds,
  getRefreshTokenReuseGraceWindowMs,
  getStoreName,
  validateRequiredEnv,
} = await import('../../src/config/env.js');

test('Environment getters provide default fallback values when NODE_ENV is test', () => {
  const originalEnv = { ...process.env };
  try {
    process.env.NODE_ENV = 'test';
    delete process.env.STORE_NAME;
    delete process.env.AWS_REGION;
    delete process.env.AWS_S3_PUBLIC_BUCKET;
    delete process.env.AWS_S3_PRIVATE_BUCKET;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;

    assert.equal(getStoreName(), 'Giri Vastralaya');
    assert.equal(getAwsRegion(), 'ap-south-1');
    assert.equal(getAwsPublicBucket(), 'public-bucket');
    assert.equal(getAwsPrivateBucket(), 'private-bucket');
    assert.equal(getAwsAccessKeyId(), 'test-key-id');
    assert.equal(getAwsSecretAccessKey(), 'test-secret-key');
  } finally {
    process.env = originalEnv;
  }
});

test('In production mode, validateRequiredEnv requires all critical variables and prints only variable names', () => {
  const originalEnv = { ...process.env };

  const fullValidProductionEnv = {
    ...process.env,
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://user:pass@example.test:27017/prod',
    PORT: '5000',
    JWT_ACCESS_SECRET: 'prod-access-secret-1234567890',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_SECRET: 'prod-refresh-secret-1234567890',
    JWT_REFRESH_EXPIRES_IN: '7d',
    CLIENT_URL: 'https://girivastralaya.com',
    ADMIN_URL: 'https://admin.girivastralaya.com',
    EMAIL_HOST: 'smtp.example.test',
    EMAIL_PORT: '587',
    EMAIL_USERNAME: 'mailer@example.test',
    EMAIL_PASSWORD: 'prod-email-password',
    EMAIL_FROM: 'noreply@girivastralaya.com',
    STORE_NAME: 'Giri Vastralaya Production',
    GOOGLE_CLIENT_ID: 'prod-google-client-id.apps.googleusercontent.com',
    AWS_REGION: 'ap-south-1',
    AWS_S3_PUBLIC_BUCKET: 'prod-public-bucket',
    AWS_S3_PRIVATE_BUCKET: 'prod-private-bucket',
    AWS_ACCESS_KEY_ID: 'PROD_KEY_ID',
    AWS_SECRET_ACCESS_KEY: 'PROD_SECRET_KEY',
    CLOUDFRONT_DOMAIN: 'd111111abcdef8.cloudfront.net',
    BCRYPT_ROUNDS: '12',
  };

  const requiredProductionKeys = [
    'MONGODB_URI',
    'PORT',
    'JWT_ACCESS_SECRET',
    'JWT_ACCESS_EXPIRES_IN',
    'JWT_REFRESH_SECRET',
    'JWT_REFRESH_EXPIRES_IN',
    'CLIENT_URL',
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

  try {
    // 1. With all variables present, validation passes
    process.env = { ...fullValidProductionEnv };
    assert.doesNotThrow(() => validateRequiredEnv());

    // 2. For each key, if omitted in production, it throws stating only the variable name
    for (const key of requiredProductionKeys) {
      process.env = { ...fullValidProductionEnv };
      delete process.env[key];

      assert.throws(
        () => validateRequiredEnv(),
        (err) => {
          assert.equal(err instanceof Error, true);
          assert.equal(err.message, `Missing required environment variable in production: ${key}`);
          // Crucial security check: ensures error message never leaks any variable value
          assert.equal(
            err.message.includes('prod-access-secret'),
            false,
            'Error message must not leak values',
          );
          return true;
        },
      );
    }
  } finally {
    process.env = originalEnv;
  }
});

test('getBcryptRounds defaults to 12 and validateRequiredEnv fails in production if BCRYPT_ROUNDS < 12', () => {
  const originalEnv = { ...process.env };
  try {
    // 1. Default to 12
    delete process.env.BCRYPT_ROUNDS;
    assert.equal(getBcryptRounds(), 12);

    // 2. Explicit parse
    process.env.BCRYPT_ROUNDS = '14';
    assert.equal(getBcryptRounds(), 14);

    // 3. Fails in production if < 12
    process.env.NODE_ENV = 'production';
    process.env.BCRYPT_ROUNDS = '10';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/prod';
    process.env.PORT = '5000';
    process.env.JWT_ACCESS_SECRET = 'secret1';
    process.env.JWT_ACCESS_EXPIRES_IN = '15m';
    process.env.JWT_REFRESH_SECRET = 'secret2';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.CLIENT_URL = 'https://client.example.test';
    process.env.ADMIN_URL = 'https://admin.example.test';
    process.env.EMAIL_HOST = 'smtp.example.test';
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_USERNAME = 'user';
    process.env.EMAIL_PASSWORD = 'password';
    process.env.EMAIL_FROM = 'noreply@example.test';
    process.env.STORE_NAME = 'Store';
    process.env.GOOGLE_CLIENT_ID = 'google';
    process.env.AWS_REGION = 'ap-south-1';
    process.env.AWS_S3_PUBLIC_BUCKET = 'pub';
    process.env.AWS_S3_PRIVATE_BUCKET = 'priv';
    process.env.AWS_ACCESS_KEY_ID = 'id';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret';
    process.env.CLOUDFRONT_DOMAIN = 'domain';

    assert.throws(
      () => validateRequiredEnv(),
      /Production security violation: BCRYPT_ROUNDS must be at least 12/,
    );
  } finally {
    process.env = originalEnv;
  }
});

test('getRefreshTokenReuseGraceWindowMs defaults to 15000 and validateRequiredEnv validates range 0-120000', () => {
  const originalEnv = { ...process.env };
  try {
    // 1. Default fallback when unset
    delete process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS;
    assert.equal(getRefreshTokenReuseGraceWindowMs(), 15000);

    // 2. Custom valid integer in range
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '30000';
    assert.equal(getRefreshTokenReuseGraceWindowMs(), 30000);

    // 3. Lower bound (0 ms)
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '0';
    assert.equal(getRefreshTokenReuseGraceWindowMs(), 0);

    // 4. Upper bound (120000 ms)
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '120000';
    assert.equal(getRefreshTokenReuseGraceWindowMs(), 120000);

    // 5. Invalid: negative number
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '-1';
    assert.throws(
      () => getRefreshTokenReuseGraceWindowMs(),
      /REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS must be an integer between 0 and 120000/,
    );

    // 6. Invalid: exceeds 120000
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '120001';
    assert.throws(
      () => getRefreshTokenReuseGraceWindowMs(),
      /REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS must be an integer between 0 and 120000/,
    );

    // 7. Invalid: non-integer
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = 'not-a-number';
    assert.throws(
      () => getRefreshTokenReuseGraceWindowMs(),
      /REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS must be an integer between 0 and 120000/,
    );

    // 8. Fails startup in production if invalid
    process.env.NODE_ENV = 'production';
    process.env.BCRYPT_ROUNDS = '12';
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '999999';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/prod';
    process.env.PORT = '5000';
    process.env.JWT_ACCESS_SECRET = 'secret1';
    process.env.JWT_ACCESS_EXPIRES_IN = '15m';
    process.env.JWT_REFRESH_SECRET = 'secret2';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.CLIENT_URL = 'https://client.example.test';
    process.env.ADMIN_URL = 'https://admin.example.test';
    process.env.EMAIL_HOST = 'smtp.example.test';
    process.env.EMAIL_PORT = '587';
    process.env.EMAIL_USERNAME = 'user';
    process.env.EMAIL_PASSWORD = 'password';
    process.env.EMAIL_FROM = 'noreply@example.test';
    process.env.STORE_NAME = 'Store';
    process.env.GOOGLE_CLIENT_ID = 'google';
    process.env.AWS_REGION = 'ap-south-1';
    process.env.AWS_S3_PUBLIC_BUCKET = 'pub';
    process.env.AWS_S3_PRIVATE_BUCKET = 'priv';
    process.env.AWS_ACCESS_KEY_ID = 'id';
    process.env.AWS_SECRET_ACCESS_KEY = 'secret';
    process.env.CLOUDFRONT_DOMAIN = 'domain';

    assert.throws(
      () => validateRequiredEnv(),
      /REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS must be an integer between 0 and 120000/,
    );
  } finally {
    process.env = originalEnv;
  }
});
