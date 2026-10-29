import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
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
const { default: emailService } = await import('../../src/services/email-service.js');
const { default: googleAuthService } = await import('../../src/services/google-auth-service.js');
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: logger } = await import('../../src/utils/logger.js');
const { AppError } = await import('../../src/utils/app-error.js');

const originalGoogleVerify = googleAuthService.verifyGoogleIdToken;
const originalWelcomeEmail = emailService.sendWelcomeEmail;
const originalResetEmail = emailService.sendPasswordResetEmail;
const originalLoggerError = logger.error;
const originalSessionCreate = Session.create;
const originalSessionUpdateMany = Session.updateMany;
const originalUserCreate = User.create;
const originalUserFindOne = User.findOne;

let welcomeEmails;
let resetEmails;
let loggedErrors;
let sessionRevocations;
let dbUser;
let createdSessions;

const queryResult = (value) => ({
  select: () => ({
    select: () => queryResult(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  }),
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});

const configureDoubles = () => {
  welcomeEmails = [];
  resetEmails = [];
  loggedErrors = [];
  sessionRevocations = [];
  createdSessions = [];
  dbUser = null;

  logger.error = (entry) => {
    loggedErrors.push(entry);
    return logger;
  };

  emailService.sendWelcomeEmail = async (message) => {
    welcomeEmails.push(message);
  };

  emailService.sendPasswordResetEmail = async (message) => {
    resetEmails.push(message);
  };

  Session.create = async (data) => {
    const s = { _id: 'session-id-' + Math.random().toString(36).slice(2), revoked: false, ...data };
    createdSessions.push(s);
    return s;
  };

  Session.updateMany = async (filter, update) => {
    sessionRevocations.push({ filter, update });
    return { matchedCount: 1, modifiedCount: 1 };
  };

  User.create = async (data) => {
    dbUser = {
      _id: 'user-id-google-123',
      id: 'user-id-google-123',
      role: 'user',
      emailVerified: true,
      blocked: false,
      isDeleted: false,
      save: async () => dbUser,
      comparePassword: async () => false,
      ...data,
    };
    return dbUser;
  };

  User.findOne = (query) => {
    if (!dbUser) return queryResult(null);

    if (query.email && query.email === dbUser.email) {
      return queryResult(dbUser);
    }

    if (query.passwordResetTokenHash) {
      const isValid =
        query.passwordResetTokenHash === dbUser.passwordResetTokenHash &&
        dbUser.passwordResetExpiresAt instanceof Date &&
        dbUser.passwordResetExpiresAt > new Date();

      return queryResult(isValid ? dbUser : null);
    }

    return queryResult(null);
  };
};

test.beforeEach(configureDoubles);

test.after(() => {
  googleAuthService.verifyGoogleIdToken = originalGoogleVerify;
  emailService.sendWelcomeEmail = originalWelcomeEmail;
  emailService.sendPasswordResetEmail = originalResetEmail;
  logger.error = originalLoggerError;
  Session.create = originalSessionCreate;
  Session.updateMany = originalSessionUpdateMany;
  User.create = originalUserCreate;
  User.findOne = originalUserFindOne;
});

test('POST /api/v1/auth/google validates input and rejects missing idToken', async () => {
  const response = await request(app).post('/api/v1/auth/google').send({}).expect(400);

  assert.equal(response.body.code, 'VALIDATION_ERROR');
  assert.equal(
    response.body.errors.some((e) => e.field === 'body.idToken'),
    true,
  );
});

test('POST /api/v1/auth/google rejects invalid Google token with 401', async () => {
  googleAuthService.verifyGoogleIdToken = async () => {
    throw new AppError('Google authentication failed', 401, 'INVALID_GOOGLE_TOKEN');
  };

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'invalid.google.token' })
    .expect(401);

  assert.equal(response.body.code, 'INVALID_GOOGLE_TOKEN');
  assert.equal(
    loggedErrors.some((e) => JSON.stringify(e).includes('invalid.google.token')),
    false,
  );
});

test('POST /api/v1/auth/google creates a brand new user and issues auth session and welcome email', async () => {
  googleAuthService.verifyGoogleIdToken = async () => ({
    googleId: 'google-sub-12345',
    email: 'newgoogleuser@example.com',
    name: 'Rohit Sharma',
    picture: 'https://lh3.googleusercontent.com/photo.jpg',
  });

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'valid.new.user.token' })
    .expect(200);

  assert.equal(response.body.success, true);
  assert.equal(response.body.data.user.email, 'newgoogleuser@example.com');
  assert.equal(response.body.data.user.name, 'Rohit Sharma');
  assert.equal(response.body.data.user.emailVerified, true);
  assert.equal('password' in response.body.data.user, false);
  assert.equal(typeof response.body.data.accessToken, 'string');

  assert.match(response.headers['set-cookie'][0], /refreshToken=/);
  assert.match(response.headers['set-cookie'][0], /HttpOnly/);

  assert.equal(welcomeEmails.length, 1);
  assert.equal(welcomeEmails[0].recipient, 'newgoogleuser@example.com');
  assert.equal(welcomeEmails[0].name, 'Rohit Sharma');
  assert.equal(dbUser.googleId, 'google-sub-12345');
});

test('POST /api/v1/auth/google safely links untrusted unverified password account by clearing password and sessions', async () => {
  dbUser = {
    _id: 'user-id-unverified',
    id: 'user-id-unverified',
    name: 'Victim Name',
    email: 'victim@example.com',
    password: 'attacker-created-password-hash',
    emailVerified: false,
    emailVerificationTokenHash: 'some-pending-hash',
    emailVerificationExpiresAt: new Date(Date.now() + 3600000),
    role: 'user',
    blocked: false,
    isDeleted: false,
    save: async () => dbUser,
    comparePassword: async () => false,
  };

  googleAuthService.verifyGoogleIdToken = async () => ({
    googleId: 'google-sub-victim',
    email: 'victim@example.com',
    name: 'Legitimate Owner',
  });

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'valid.victim.token' })
    .expect(200);

  assert.equal(response.body.success, true);
  assert.equal(dbUser.emailVerified, true);
  assert.equal(dbUser.googleId, 'google-sub-victim');
  assert.equal(dbUser.password, undefined);
  assert.equal(dbUser.emailVerificationTokenHash, undefined);
  assert.equal(dbUser.emailVerificationExpiresAt, undefined);

  // All previous sessions revoked
  assert.equal(sessionRevocations.length, 1);
  assert.deepEqual(sessionRevocations[0].filter, { user: dbUser.id, revoked: false });

  // Welcome email dispatched on activation
  assert.equal(welcomeEmails.length, 1);
  assert.equal(welcomeEmails[0].recipient, 'victim@example.com');
});

test('POST /api/v1/auth/google links to verified existing account preserving password', async () => {
  dbUser = {
    _id: 'user-id-verified',
    id: 'user-id-verified',
    name: 'Verified User',
    email: 'verified@example.com',
    password: 'valid-existing-password',
    emailVerified: true,
    role: 'user',
    blocked: false,
    isDeleted: false,
    save: async () => dbUser,
    comparePassword: async () => true,
  };

  googleAuthService.verifyGoogleIdToken = async () => ({
    googleId: 'google-sub-verified',
    email: 'verified@example.com',
    name: 'Verified User',
  });

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'valid.verified.token' })
    .expect(200);

  assert.equal(response.body.success, true);
  assert.equal(dbUser.googleId, 'google-sub-verified');
  assert.equal(dbUser.password, 'valid-existing-password');
  assert.equal(welcomeEmails.length, 0); // Already verified user, no duplicate welcome
});

test('POST /api/v1/auth/google rejects when email is already linked to a different Google account', async () => {
  dbUser = {
    _id: 'user-id-different-google',
    id: 'user-id-different-google',
    name: 'Linked User',
    email: 'linked@example.com',
    googleId: 'original-google-sub',
    emailVerified: true,
    blocked: false,
    isDeleted: false,
    save: async () => dbUser,
  };

  googleAuthService.verifyGoogleIdToken = async () => ({
    googleId: 'different-google-sub',
    email: 'linked@example.com',
    name: 'Different Google User',
  });

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'different.google.token' })
    .expect(409);

  assert.equal(response.body.code, 'GOOGLE_ACCOUNT_MISMATCH');
});

test('POST /api/v1/auth/google rejects blocked accounts with 403', async () => {
  dbUser = {
    _id: 'user-id-blocked',
    id: 'user-id-blocked',
    email: 'blocked@example.com',
    blocked: true,
    isDeleted: false,
  };

  googleAuthService.verifyGoogleIdToken = async () => ({
    googleId: 'google-sub-blocked',
    email: 'blocked@example.com',
    name: 'Blocked User',
  });

  const response = await request(app)
    .post('/api/v1/auth/google')
    .send({ idToken: 'blocked.token' })
    .expect(403);

  assert.equal(response.body.code, 'ACCOUNT_BLOCKED');
});

test('password-less Google user can set a password later via forgot-password flow', async () => {
  dbUser = {
    _id: 'user-id-nopass',
    id: 'user-id-nopass',
    name: 'Google Only User',
    email: 'googleonly@example.com',
    googleId: 'google-sub-nopass',
    emailVerified: true,
    password: undefined,
    passwordResetTokenHash: undefined,
    passwordResetExpiresAt: undefined,
    blocked: false,
    isDeleted: false,
    save: async () => dbUser,
    comparePassword: async () => false,
  };

  const forgotRes = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: 'googleonly@example.com' })
    .expect(200);

  assert.equal(forgotRes.body.success, true);
  assert.equal(resetEmails.length, 1);
  assert.equal(resetEmails[0].recipient, 'googleonly@example.com');

  const rawResetToken = new URL(resetEmails[0].resetUrl).pathname.split('/').at(-1);

  const resetRes = await request(app)
    .patch(`/api/v1/auth/reset-password/${rawResetToken}`)
    .send({ password: 'NewSecurePass123!' })
    .expect(200);

  assert.equal(resetRes.body.success, true);
  assert.equal(dbUser.password, 'NewSecurePass123!');
  assert.equal(dbUser.passwordResetTokenHash, undefined);
  assert.equal(dbUser.passwordResetExpiresAt, undefined);
});
