import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { createRequestLogger, sanitizeRequestPath } = await import(
  '../../src/middlewares/request-logger-middleware.js'
);
const { scrubSensitiveMessage } = await import('../../src/middlewares/error-middleware.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: logger } = await import('../../src/utils/logger.js');

const SECRET_RESET_TOKEN = 'SUPER_SECRET_RESET_TOKEN_abcdef1234567890';
const SECRET_VERIFY_TOKEN = 'SUPER_SECRET_VERIFY_TOKEN_fedcba0987654321';

test('sanitizeRequestPath scrubs secret tokens and retains route templates', () => {
  // Matched route
  const reqWithRoute = {
    baseUrl: '/api/v1/auth',
    route: { path: '/reset-password/:token' },
    originalUrl: `/api/v1/auth/reset-password/${SECRET_RESET_TOKEN}`,
  };
  assert.equal(
    sanitizeRequestPath(reqWithRoute),
    '/api/v1/auth/reset-password/:token',
  );

  // Unmatched / 404 raw path
  const req404Reset = {
    originalUrl: `/api/v1/auth/reset-password/${SECRET_RESET_TOKEN}`,
  };
  assert.equal(
    sanitizeRequestPath(req404Reset),
    '/api/v1/auth/reset-password/:token',
  );

  const req404Verify = {
    originalUrl: `/api/v1/auth/verify-email/${SECRET_VERIFY_TOKEN}`,
  };
  assert.equal(
    sanitizeRequestPath(req404Verify),
    '/api/v1/auth/verify-email/:token',
  );
});

test('scrubSensitiveMessage scrubs sensitive URL paths from error text', () => {
  const rawMsg = `Route /api/v1/auth/reset-password/${SECRET_RESET_TOKEN} was not found`;
  const cleanMsg = scrubSensitiveMessage(rawMsg);
  assert.equal(cleanMsg.includes(SECRET_RESET_TOKEN), false);
  assert.equal(
    cleanMsg,
    'Route /api/v1/auth/reset-password/:token was not found',
  );
});

test('HTTP request logger never writes secret reset or verify tokens to stream across cases', async () => {
  const capturedLogs = [];
  const originalHttp = logger.http;
  logger.http = (msg) => {
    capturedLogs.push(msg);
  };

  const originalFindOne = User.findOne;
  const originalSave = User.prototype.save;

  User.findOne = async () => null; // simulates invalid/expired token
  User.prototype.save = async function () {
    return this;
  };

  try {
    // 1. Invalid reset token attempt (returns 400 invalid or expired)
    await request(app)
      .patch(`/api/v1/auth/reset-password/${SECRET_RESET_TOKEN}`)
      .send({ password: 'ValidNewPass123!' })
      .expect(400);

    // 2. Validation failure case (body too short)
    await request(app)
      .patch(`/api/v1/auth/reset-password/${SECRET_RESET_TOKEN}`)
      .send({ password: 'short' })
      .expect(400);

    // 3. Invalid verify email token attempt
    await request(app)
      .post(`/api/v1/auth/verify-email/${SECRET_VERIFY_TOKEN}`)
      .expect(400);

    // 4. 404 Not found request containing a token
    await request(app)
      .get(`/api/v1/auth/reset-password/${SECRET_RESET_TOKEN}`)
      .expect(404);

    const logOutput = capturedLogs.join('\n');

    // Assert secret tokens never appear anywhere in logged output
    assert.equal(
      logOutput.includes(SECRET_RESET_TOKEN),
      false,
      'Reset token must not appear in logs',
    );
    assert.equal(
      logOutput.includes(SECRET_VERIFY_TOKEN),
      false,
      'Verify token must not appear in logs',
    );

    // Assert template tokens were logged instead
    assert.equal(
      logOutput.includes('/api/v1/auth/reset-password/:token'),
      true,
      'Route template pattern should be logged',
    );
    assert.equal(
      logOutput.includes('/api/v1/auth/verify-email/:token'),
      true,
      'Route template pattern should be logged',
    );
  } finally {
    logger.http = originalHttp;
    User.findOne = originalFindOne;
    User.prototype.save = originalSave;
  }
});

test('Error middleware and request logger never write request bodies, passwords, Authorization headers, or cookies on 4xx or 5xx errors', async () => {
  const capturedLogs = [];
  const logCapture = (...args) => {
    capturedLogs.push(JSON.stringify(args));
  };

  const originalHttp = logger.http;
  const originalError = logger.error;
  const originalWarn = logger.warn;
  const originalInfo = logger.info;

  logger.http = logCapture;
  logger.error = logCapture;
  logger.warn = logCapture;
  logger.info = logCapture;

  const originalFindOne = User.findOne;

  const FAKE_PASSWORD = 'RECOGNIZABLE_FAKE_PASSWORD_9999!';
  const FAKE_AUTH_HEADER = 'Bearer RECOGNIZABLE_BEARER_AUTH_TOKEN_7777';
  const FAKE_COOKIE = 'refreshToken=RECOGNIZABLE_COOKIE_SECRET_3333';

  try {
    // 1. Trigger 401 Unauthorized error with bad login credentials
    User.findOne = () => ({
      select: async () => null,
    });

    const res401 = await request(app)
      .post('/api/v1/auth/login')
      .set('Authorization', FAKE_AUTH_HEADER)
      .set('Cookie', FAKE_COOKIE)
      .send({
        email: 'test-leak-check@example.test',
        password: FAKE_PASSWORD,
      });

    assert.equal(res401.status, 401);

    // 2. Trigger 500 Internal Server Error with unexpected database crash
    User.findOne = () => ({
      select: async () => {
        throw new Error('Simulated internal failure');
      },
    });

    const res500 = await request(app)
      .post('/api/v1/auth/login')
      .set('Authorization', FAKE_AUTH_HEADER)
      .set('Cookie', FAKE_COOKIE)
      .send({
        email: 'test-leak-check@example.test',
        password: FAKE_PASSWORD,
      });

    assert.equal(res500.status, 500);

    const allCapturedOutput = capturedLogs.join('\n');

    // Assert that sensitive body fields, headers, and cookies are never in log output
    assert.equal(
      allCapturedOutput.includes(FAKE_PASSWORD),
      false,
      'Password from request body must never appear in any log output',
    );
    assert.equal(
      allCapturedOutput.includes('RECOGNIZABLE_BEARER_AUTH_TOKEN_7777'),
      false,
      'Authorization header value must never appear in any log output',
    );
    assert.equal(
      allCapturedOutput.includes('RECOGNIZABLE_COOKIE_SECRET_3333'),
      false,
      'Cookie header value must never appear in any log output',
    );
  } finally {
    logger.http = originalHttp;
    logger.error = originalError;
    logger.warn = originalWarn;
    logger.info = originalInfo;
    User.findOne = originalFindOne;
  }
});

