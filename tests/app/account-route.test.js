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
const { createAccessToken } = await import('../../src/utils/token.js');

const originalEmailSender = emailService.sendPasswordResetEmail;
const originalLoggerError = logger.error;
const originalSessionUpdateMany = Session.updateMany;

const originalUserFindOne = User.findOne;
const originalUserFindOneAndUpdate = User.findOneAndUpdate;

let emailMessages;
let sessionRevocations;
let loggedErrors;
let user;

const queryResult = (value) => ({
  select: async () => value,
  then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});

const configureModelDoubles = () => {
  emailMessages = [];
  sessionRevocations = [];
  loggedErrors = [];
  user = {
    _id: 'user-id-123',
    id: 'user-id-123',
    name: 'Asha Sharma',
    email: 'asha@example.com',
    phone: '9876543210',
    avatarKey: 'avatars/asha.webp',
    bodyMeasurements: { height: 165, weight: 58, bodyType: 'rectangle', fitPreference: 'regular' },
    role: 'user',
    emailVerified: false,
    blocked: false,
    isDeleted: false,
    password: 'stored-password-hash',
    comparePassword: async (candidate) => candidate === 'CurrentPass123!',
    save: async () => user,
  };

  logger.error = (entry) => {
    loggedErrors.push(entry);
    return logger;
  };
  emailService.sendPasswordResetEmail = async (message) => {
    emailMessages.push(message);
  };
  Session.updateMany = async (filter, update) => {
    sessionRevocations.push({ filter, update });
    return { matchedCount: 1, modifiedCount: 1 };
  };
  User.findOne = (query) => {
    if (query.email) {
      return queryResult(query.email === user.email ? user : null);
    }

    if (query.passwordResetTokenHash) {
      const hasValidToken =
        query.passwordResetTokenHash === user.passwordResetTokenHash &&
        user.passwordResetExpiresAt instanceof Date &&
        user.passwordResetExpiresAt > new Date();

      return queryResult(hasValidToken ? user : null);
    }

    return queryResult(user);
  };
  User.findOneAndUpdate = async (_filter, update) => {
    Object.assign(user, update.$set);
    return user;
  };
};

const getResetToken = async () => {
  const response = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: user.email })
    .expect(200);
  const resetToken = new URL(emailMessages[0].resetUrl).pathname.split('/').at(-1);

  return { response, resetToken };
};

test.beforeEach(configureModelDoubles);

test.after(() => {
  emailService.sendPasswordResetEmail = originalEmailSender;
  logger.error = originalLoggerError;
  Session.updateMany = originalSessionUpdateMany;
  User.findOne = originalUserFindOne;
  User.findOneAndUpdate = originalUserFindOneAndUpdate;
});

test('forgot password hides account existence and emails only a hashed, expiring reset token', async () => {
  const { response: existingUserResponse, resetToken } = await getResetToken();
  const unknownUserResponse = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: 'unknown@example.com' })
    .expect(200);

  assert.deepEqual(existingUserResponse.body, unknownUserResponse.body);
  assert.equal(emailMessages.length, 1);
  assert.equal(emailMessages[0].recipient, user.email);
  assert.match(emailMessages[0].resetUrl, /^http:\/\/client\.example\.test\/reset-password\//);
  assert.match(resetToken, /^[a-f0-9]{64}$/);
  assert.notEqual(user.passwordResetTokenHash, resetToken);
  assert.equal(user.passwordResetExpiresAt > new Date(), true);
  assert.equal(loggedErrors.length, 0);
});

test('forgot password keeps its generic response when reset email delivery fails and never logs tokens', async () => {
  emailService.sendPasswordResetEmail = async () => {
    throw new Error('SMTP unavailable');
  };

  const existingUserResponse = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: user.email })
    .expect(200);
  const unknownUserResponse = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: 'unknown@example.com' })
    .expect(200);

  assert.deepEqual(existingUserResponse.body, unknownUserResponse.body);
  assert.equal(user.passwordResetTokenHash, undefined);
  assert.equal(user.passwordResetExpiresAt, undefined);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0].code, 'PASSWORD_RESET_EMAIL_FAILED');
  assert.equal(JSON.stringify(loggedErrors[0]).includes('token'), false);
  assert.equal(JSON.stringify(loggedErrors[0]).includes('http'), false);
});

test('reset password validates input, consumes the reset token, and revokes all sessions', async () => {
  const { resetToken } = await getResetToken();

  await request(app)
    .patch(`/api/v1/auth/reset-password/${resetToken}`)
    .send({ password: 'short' })
    .expect(400)
    .expect((response) => assert.equal(response.body.code, 'VALIDATION_ERROR'));

  const resetResponse = await request(app)
    .patch(`/api/v1/auth/reset-password/${resetToken}`)
    .send({ password: 'ResetPass123!' })
    .expect(200);

  assert.equal(resetResponse.body.data, null);
  assert.equal(user.passwordResetTokenHash, undefined);
  assert.equal(user.passwordResetExpiresAt, undefined);
  assert.equal(sessionRevocations.length, 1);
  assert.deepEqual(sessionRevocations[0].filter, { user: user.id, revoked: false });

  await request(app)
    .patch(`/api/v1/auth/reset-password/${resetToken}`)
    .send({ password: 'AnotherPass123!' })
    .expect(400)
    .expect((response) => assert.equal(response.body.code, 'INVALID_OR_EXPIRED_RESET_TOKEN'));
});

test('profile endpoints expose and update only safe fields and require authentication', async () => {
  const accessToken = createAccessToken(user);

  await request(app).get('/api/v1/users/me').expect(401);

  const profileResponse = await request(app)
    .get('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(200);

  assert.equal(profileResponse.body.data.user.email, user.email);
  assert.equal(profileResponse.body.data.user.emailVerified, false);
  assert.equal('role' in profileResponse.body.data.user, false);
  assert.equal('password' in profileResponse.body.data.user, false);

  await request(app)
    .patch('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ role: 'admin' })
    .expect(400)
    .expect((response) => assert.equal(response.body.code, 'VALIDATION_ERROR'));

  const updateResponse = await request(app)
    .patch('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      name: 'Asha Verma',
      bodyMeasurements: { height: 166, fitPreference: 'loose' },
    })
    .expect(200);

  assert.equal(updateResponse.body.data.user.name, 'Asha Verma');
  assert.equal(updateResponse.body.data.user.emailVerified, false);
  assert.equal(updateResponse.body.data.user.bodyMeasurements.height, 166);
  assert.equal('role' in updateResponse.body.data.user, false);
});

test('change password requires the current password and revokes all sessions after success', async () => {
  const accessToken = createAccessToken(user);

  await request(app)
    .patch('/api/v1/users/me/password')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ currentPassword: 'WrongPass123!', newPassword: 'ChangedPass123!' })
    .expect(401)
    .expect((response) => assert.equal(response.body.code, 'INVALID_CURRENT_PASSWORD'));

  const response = await request(app)
    .patch('/api/v1/users/me/password')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ currentPassword: 'CurrentPass123!', newPassword: 'ChangedPass123!' })
    .expect(200);

  assert.equal(response.body.data, null);
  assert.equal(sessionRevocations.length, 1);
  assert.match(response.headers['set-cookie'][0], /refreshToken=;/);
});
