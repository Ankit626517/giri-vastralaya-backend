import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '2';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.NODE_ENV = 'test';
process.env.PASSWORD_RESET_EXPIRES_IN_MINUTES = '15';
process.env.EMAIL_VERIFICATION_EXPIRES_IN_HOURS = '24';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: User } = await import('../../src/models/user-model.js');

const originalUserFindOne = User.findOne;

test.after(() => {
  User.findOne = originalUserFindOne;
});

test('resend verification uses the strict authentication rate limit', async () => {
  User.findOne = () => ({ select: async () => null });

  await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'unknown-one@example.com' })
    .expect(200);

  await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'unknown-two@example.com' })
    .expect(200);

  const response = await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'unknown-three@example.com' })
    .expect(429);

  assert.equal(response.body.code, 'AUTH_RATE_LIMITED');
});
