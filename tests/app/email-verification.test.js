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
process.env.PASSWORD_RESET_EXPIRES_IN_MINUTES = '15';
process.env.EMAIL_VERIFICATION_EXPIRES_IN_HOURS = '24';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: emailService } = await import('../../src/services/email-service.js');
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: logger } = await import('../../src/utils/logger.js');
const { createAccessToken, hashToken } = await import('../../src/utils/token.js');

const originalEmailServiceVerification = emailService.sendVerificationEmail;
const originalEmailServiceWelcome = emailService.sendWelcomeEmail;
const originalLoggerError = logger.error;
const originalSessionCreate = Session.create;
const originalUserCreate = User.create;
const originalUserFindOne = User.findOne;

let sentVerificationEmails;
let sentWelcomeEmails;
let loggedErrors;
let dbUser;

const queryResult = (value) => ({
  select: async () => value,
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});

const configureDoubles = () => {
  sentVerificationEmails = [];
  sentWelcomeEmails = [];
  loggedErrors = [];
  dbUser = {
    _id: 'user-id-456',
    id: 'user-id-456',
    name: 'Kavita Singh',
    email: 'kavita@example.com',
    phone: '9876543210',
    role: 'user',
    emailVerified: false,
    blocked: false,
    isDeleted: false,
    password: 'stored-password-hash',
    emailVerificationTokenHash: undefined,
    emailVerificationExpiresAt: undefined,
    comparePassword: async (candidate) => candidate === 'SecurePass123!',
    save: async () => dbUser,
  };

  logger.error = (entry) => {
    loggedErrors.push(entry);
    return logger;
  };
  emailService.sendVerificationEmail = async (message) => {
    sentVerificationEmails.push(message);
  };
  emailService.sendWelcomeEmail = async (message) => {
    sentWelcomeEmails.push(message);
  };
  Session.create = async () => ({ _id: 'session-id-456' });
  User.create = async (data) => {
    Object.assign(dbUser, data);
    return dbUser;
  };
  User.findOne = (query) => {
    if (query.email) {
      return queryResult(query.email === dbUser.email ? dbUser : null);
    }

    if (query.emailVerificationTokenHash) {
      const isValid =
        query.emailVerificationTokenHash === dbUser.emailVerificationTokenHash &&
        dbUser.emailVerificationExpiresAt instanceof Date &&
        dbUser.emailVerificationExpiresAt > new Date();

      return queryResult(isValid ? dbUser : null);
    }

    if (query._id) {
      return queryResult(query._id === dbUser.id ? dbUser : null);
    }

    return queryResult(dbUser);
  };
};

test.beforeEach(configureDoubles);

test.after(() => {
  emailService.sendVerificationEmail = originalEmailServiceVerification;
  emailService.sendWelcomeEmail = originalEmailServiceWelcome;
  logger.error = originalLoggerError;
  Session.create = originalSessionCreate;
  User.create = originalUserCreate;
  User.findOne = originalUserFindOne;
});

test('registration sends a verification email and stores only hashed, expiring token', async () => {
  User.findOne = async () => null;

  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({
      name: 'Kavita Singh',
      email: 'kavita@example.com',
      password: 'SecurePass123!',
    })
    .expect(201);

  assert.equal(response.body.data.user.email, 'kavita@example.com');
  assert.equal(response.body.data.user.emailVerified, false);
  assert.equal(sentVerificationEmails.length, 1);
  assert.equal(sentVerificationEmails[0].recipient, 'kavita@example.com');
  assert.match(
    sentVerificationEmails[0].verificationUrl,
    /^http:\/\/client\.example\.test\/verify-email\/[a-f0-9]{64}$/,
  );

  const rawToken = new URL(sentVerificationEmails[0].verificationUrl).pathname.split('/').at(-1);
  assert.match(rawToken, /^[a-f0-9]{64}$/);
  assert.equal(dbUser.emailVerificationTokenHash, hashToken(rawToken));
  assert.notEqual(dbUser.emailVerificationTokenHash, rawToken);
  assert.equal(dbUser.emailVerificationExpiresAt > new Date(), true);
  assert.equal(loggedErrors.length, 0);
});

test('registration succeeds and logs error safely when verification email sending fails', async () => {
  User.findOne = async () => null;
  emailService.sendVerificationEmail = async () => {
    throw new Error('SMTP connection refused');
  };

  const response = await request(app)
    .post('/api/v1/auth/register')
    .send({
      name: 'Kavita Singh',
      email: 'kavita@example.com',
      password: 'SecurePass123!',
    })
    .expect(201);

  assert.equal(response.body.data.user.email, 'kavita@example.com');
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0].code, 'EMAIL_VERIFICATION_SEND_FAILED');
  assert.equal(JSON.stringify(loggedErrors[0]).includes('token'), false);
  assert.equal(JSON.stringify(loggedErrors[0]).includes('http'), false);
});

test('verify email marks user as verified, sends welcome email, and invalidates single-use token', async () => {
  User.findOne = async () => null;
  await request(app)
    .post('/api/v1/auth/register')
    .send({
      name: 'Kavita Singh',
      email: 'kavita@example.com',
      password: 'SecurePass123!',
    })
    .expect(201);

  const rawToken = new URL(sentVerificationEmails[0].verificationUrl).pathname.split('/').at(-1);

  // Restore User.findOne double for lookup
  User.findOne = (query) => {
    if (query.emailVerificationTokenHash) {
      const isValid =
        query.emailVerificationTokenHash === dbUser.emailVerificationTokenHash &&
        dbUser.emailVerificationExpiresAt instanceof Date &&
        dbUser.emailVerificationExpiresAt > new Date();

      return queryResult(isValid ? dbUser : null);
    }
    return queryResult(dbUser);
  };

  const verifyResponse = await request(app)
    .post(`/api/v1/auth/verify-email/${rawToken}`)
    .expect(200);

  assert.equal(verifyResponse.body.success, true);
  assert.equal(verifyResponse.body.message, 'Email verified successfully');
  assert.equal(dbUser.emailVerified, true);
  assert.equal(dbUser.emailVerificationTokenHash, undefined);
  assert.equal(dbUser.emailVerificationExpiresAt, undefined);

  // Welcome email must be sent after verification
  assert.equal(sentWelcomeEmails.length, 1);
  assert.equal(sentWelcomeEmails[0].recipient, 'kavita@example.com');
  assert.equal(sentWelcomeEmails[0].name, 'Kavita Singh');

  // Single-use check: attempting to verify again with the same token fails
  await request(app)
    .post(`/api/v1/auth/verify-email/${rawToken}`)
    .expect(400)
    .expect((res) => assert.equal(res.body.code, 'INVALID_OR_EXPIRED_VERIFICATION_TOKEN'));
});

test('resend verification gives generic response for unverified, verified, and unknown users', async () => {
  // Case 1: unverified user receives email
  dbUser.emailVerified = false;
  const unverifiedRes = await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'kavita@example.com' })
    .expect(200);

  assert.equal(sentVerificationEmails.length, 1);
  assert.equal(sentVerificationEmails[0].recipient, 'kavita@example.com');

  // Case 2: already-verified user gets same generic message, but no email is sent
  dbUser.emailVerified = true;
  const verifiedRes = await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'kavita@example.com' })
    .expect(200);

  assert.deepEqual(unverifiedRes.body, verifiedRes.body);
  assert.equal(sentVerificationEmails.length, 1); // unchanged

  // Case 3: unknown user gets same generic message, no email sent
  const unknownRes = await request(app)
    .post('/api/v1/auth/resend-verification')
    .send({ email: 'nonexistent@example.com' })
    .expect(200);

  assert.deepEqual(unverifiedRes.body, unknownRes.body);
  assert.equal(sentVerificationEmails.length, 1); // unchanged
});

test('login is not blocked for unverified users', async () => {
  dbUser.emailVerified = false;

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: dbUser.email, password: 'SecurePass123!' })
    .expect(200);

  assert.equal(loginResponse.body.data.user.emailVerified, false);
  assert.equal(typeof loginResponse.body.data.accessToken, 'string');
});

test('requireEmailVerified middleware blocks unverified users and permits verified users', async () => {
  dbUser.emailVerified = false;
  const accessToken = createAccessToken(dbUser);

  // Unverified user is rejected from verified-only route
  const blockedResponse = await request(app)
    .get('/api/v1/test/verified-only')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(403);

  assert.equal(blockedResponse.body.code, 'EMAIL_NOT_VERIFIED');

  // Verified user is permitted
  dbUser.emailVerified = true;
  const verifiedAccessToken = createAccessToken(dbUser);
  const allowedResponse = await request(app)
    .get('/api/v1/test/verified-only')
    .set('Authorization', `Bearer ${verifiedAccessToken}`)
    .expect(200);

  assert.equal(allowedResponse.body.data.emailVerified, true);
});

test('profile GET /api/v1/users/me exposes emailVerified flag', async () => {
  dbUser.emailVerified = false;
  const accessToken = createAccessToken(dbUser);

  const profileResponse = await request(app)
    .get('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(200);

  assert.equal(profileResponse.body.data.user.emailVerified, false);

  dbUser.emailVerified = true;
  const verifiedProfileResponse = await request(app)
    .get('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(200);

  assert.equal(verifiedProfileResponse.body.data.user.emailVerified, true);
});

test('store name constant defaults to Giri Vastralaya and formats EMAIL_FROM with display name', async () => {
  const { DEFAULT_STORE_NAME, getEmailFrom, getStoreName } =
    await import('../../src/config/env.js');

  assert.equal(DEFAULT_STORE_NAME, 'Giri Vastralaya');
  assert.equal(getStoreName(), 'Giri Vastralaya');

  process.env.EMAIL_FROM = 'authenticated-real@gmail.com';
  assert.equal(getEmailFrom(), '"Giri Vastralaya" <authenticated-real@gmail.com>');

  process.env.EMAIL_FROM = '"Giri Vastralaya" <authenticated-real@gmail.com>';
  assert.equal(getEmailFrom(), '"Giri Vastralaya" <authenticated-real@gmail.com>');

  process.env.STORE_NAME = 'Giri Vastralaya';
  assert.equal(getStoreName(), 'Giri Vastralaya');
});
