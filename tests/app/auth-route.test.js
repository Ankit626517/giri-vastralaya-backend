import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '10';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.NODE_ENV = 'test';
process.env.EMAIL_VERIFICATION_EXPIRES_IN_HOURS = '24';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: emailService } = await import('../../src/services/email-service.js');
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');

const originalCreate = User.create;
const originalFindOne = User.findOne;
const originalSessionCreate = Session.create;
const originalSendVerificationEmail = emailService.sendVerificationEmail;

const testUser = {
  id: 'user-id-123',
  name: 'Asha Sharma',
  email: 'asha@example.com',
  role: 'user',
  emailVerified: false,
};

emailService.sendVerificationEmail = async () => {};

test.after(() => {
  User.create = originalCreate;
  User.findOne = originalFindOne;
  Session.create = originalSessionCreate;
  emailService.sendVerificationEmail = originalSendVerificationEmail;
});

test('POST /api/v1/auth/register creates a user without exposing a password', async () => {
  User.findOne = async () => null;
  User.create = async (data) => ({ ...testUser, ...data });

  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: testUser.name, email: testUser.email, password: 'SecurePass123!' })
    .expect(201);

  assert.equal(response.body.data.user.email, testUser.email);
  assert.equal('password' in response.body.data.user, false);
});

test('POST /api/v1/auth/register returns field errors for invalid input', async () => {
  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'A', email: 'not-an-email', password: 'short' })
    .expect(400);

  assert.equal(response.body.code, 'VALIDATION_ERROR');
  assert.equal(
    response.body.errors.some((error) => error.field === 'body.email'),
    true,
  );
});

test('POST /api/v1/auth/register rejects a duplicate email', async () => {
  User.findOne = async () => testUser;

  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: testUser.name, email: testUser.email, password: 'SecurePass123!' })
    .expect(409);

  assert.equal(response.body.code, 'EMAIL_ALREADY_EXISTS');
});

test('POST /api/v1/auth/login returns an access token and no password', async () => {
  Session.create = async () => null;
  User.findOne = () => ({
    select: async () => ({ ...testUser, password: 'hash', comparePassword: async () => true }),
  });

  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePass123!' })
    .expect(200);

  assert.equal(typeof response.body.data.accessToken, 'string');
  assert.equal('password' in response.body.data.user, false);
});

test('POST /api/v1/auth/login uses the same error for an unknown email and wrong password', async () => {
  const requestId = 'req-auth-test-id';
  User.findOne = () => ({ select: async () => null });
  const unknownEmailResponse = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Request-Id', requestId)
    .send({ email: 'unknown@example.com', password: 'SecurePass123!' })
    .expect(401);

  User.findOne = () => ({
    select: async () => ({ ...testUser, password: 'hash', comparePassword: async () => false }),
  });
  const wrongPasswordResponse = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Request-Id', requestId)
    .send({ email: testUser.email, password: 'WrongPass123!' })
    .expect(401);

  assert.deepEqual(unknownEmailResponse.body, wrongPasswordResponse.body);
});

test('authentication routes use the stricter rate limit', async () => {
  let response;

  for (let requestNumber = 0; requestNumber < 10; requestNumber += 1) {
    response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'unknown@example.com', password: 'SecurePass123!' });

    if (response.status === 429) {
      break;
    }
  }

  assert.equal(response.status, 429);
  assert.equal(response.body.code, 'AUTH_RATE_LIMITED');
});
