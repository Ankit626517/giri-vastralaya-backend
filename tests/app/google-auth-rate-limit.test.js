import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '2';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.NODE_ENV = 'test';
process.env.PASSWORD_RESET_EXPIRES_IN_MINUTES = '15';
process.env.EMAIL_VERIFICATION_EXPIRES_IN_HOURS = '24';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';
process.env.STORE_NAME = 'Giri Vastralaya';

const { default: app } = await import('../../src/app/app.js');
const { default: googleAuthService } = await import('../../src/services/google-auth-service.js');
const { AppError } = await import('../../src/utils/app-error.js');

const originalGoogleVerify = googleAuthService.verifyGoogleIdToken;

test.after(() => {
  googleAuthService.verifyGoogleIdToken = originalGoogleVerify;
});

test('POST /api/v1/auth/google uses the strict authentication rate limit', async () => {
  googleAuthService.verifyGoogleIdToken = async () => {
    throw new AppError('Google authentication failed', 401, 'INVALID_GOOGLE_TOKEN');
  };

  await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'token-1' })
    .expect(401);

  await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'token-2' })
    .expect(401);

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'token-3' })
    .expect(429);

  assert.equal(response.body.code, 'AUTH_RATE_LIMITED');
});
