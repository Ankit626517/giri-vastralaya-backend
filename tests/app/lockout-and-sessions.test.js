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
process.env.MAX_LOGIN_ATTEMPTS = '3';
process.env.LOCKOUT_DURATION_MINUTES = '15';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { createGracefulShutdownHandler } = await import('../../src/server/server.js');
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { createAccessToken, createRefreshToken, hashToken } =
  await import('../../src/utils/token.js');

const originalSessionCreate = Session.create;
const originalSessionFind = Session.find;
const originalSessionFindOne = Session.findOne;
const originalSessionFindOneAndUpdate = Session.findOneAndUpdate;
const originalSessionUpdateMany = Session.updateMany;
const originalSessionUpdateOne = Session.updateOne;
const originalUserFindOne = User.findOne;
const originalUserFindById = User.findById;

test.after(() => {
  Session.create = originalSessionCreate;
  Session.find = originalSessionFind;
  Session.findOne = originalSessionFindOne;
  Session.findOneAndUpdate = originalSessionFindOneAndUpdate;
  Session.updateMany = originalSessionUpdateMany;
  Session.updateOne = originalSessionUpdateOne;
  User.findOne = originalUserFindOne;
  User.findById = originalUserFindById;
});

test('request ID accepts safe header, rejects unsafe header, and returns X-Request-Id header', async () => {
  const safeIdResponse = await request(app)
    .get('/api/v1/health')
    .set('X-Request-Id', 'trace-req-abc_123-test')
    .expect(200);

  assert.equal(safeIdResponse.headers['x-request-id'], 'trace-req-abc_123-test');

  const unsafeIdResponse = await request(app)
    .get('/api/v1/health')
    .set('X-Request-Id', '<script>alert(1)</script>')
    .expect(200);

  assert.notEqual(unsafeIdResponse.headers['x-request-id'], '<script>alert(1)</script>');
  assert.match(
    unsafeIdResponse.headers['x-request-id'],
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  );
});

test('account lockout increments failed attempts, locks on reaching threshold, and does not leak email existence', async () => {
  const mockUser = {
    _id: 'user-lockout-1',
    id: 'user-lockout-1',
    email: 'lockout@example.com',
    password: 'HashedPassword123!',
    loginAttempts: 0,
    lockUntil: null,
    blocked: false,
    comparePassword: async () => false,
    save: async () => mockUser,
  };

  User.findOne = () => ({
    select: async () => mockUser,
  });

  // 1st attempt: fails, loginAttempts = 1
  const response1 = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: mockUser.email, password: 'WrongPassword1!' })
    .expect(401);

  assert.equal(response1.body.code, 'INVALID_CREDENTIALS');
  assert.equal(mockUser.loginAttempts, 1);
  assert.equal(mockUser.lockUntil, null);

  // 2nd attempt: fails, loginAttempts = 2
  await request(app)
    .post('/api/v1/auth/login')
    .send({ email: mockUser.email, password: 'WrongPassword2!' })
    .expect(401);
  assert.equal(mockUser.loginAttempts, 2);

  // 3rd attempt: reaches MAX_LOGIN_ATTEMPTS (3), locks account
  const response3 = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: mockUser.email, password: 'WrongPassword3!' })
    .expect(401);

  assert.equal(response3.body.code, 'INVALID_CREDENTIALS');
  assert.equal(mockUser.loginAttempts, 3);
  assert.notEqual(mockUser.lockUntil, null);
  assert.equal(mockUser.lockUntil > new Date(), true);

  // 4th attempt: while locked, returns generic 401 without comparing password
  let passwordCompared = false;
  mockUser.comparePassword = async () => {
    passwordCompared = true;
    return true;
  };

  const responseLocked = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: mockUser.email, password: 'AnyPassword!' })
    .expect(401);

  assert.equal(responseLocked.body.code, 'INVALID_CREDENTIALS');
  assert.equal(passwordCompared, false);

  // Test compare against unknown email error response
  User.findOne = () => ({ select: async () => null });
  const unknownEmailResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'nonexistent@example.com', password: 'AnyPassword!' })
    .expect(401);

  assert.equal(responseLocked.body.code, unknownEmailResponse.body.code);
  assert.equal(responseLocked.body.message, unknownEmailResponse.body.message);

  // Successful login after lock expires resets counter
  mockUser.lockUntil = new Date(Date.now() - 1000); // expired
  mockUser.comparePassword = async () => true;
  User.findOne = () => ({ select: async () => mockUser });
  Session.create = async (data) => ({ _id: 'new-session-1', ...data });

  const successResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: mockUser.email, password: 'CorrectPassword123!' })
    .expect(200);

  assert.equal(mockUser.loginAttempts, 0);
  assert.equal(mockUser.lockUntil, undefined);
  assert.equal(typeof successResponse.body.data.accessToken, 'string');
});

test('sessions API lists active sessions, identifies current session, and omits token hashes', async () => {
  const testUser = {
    _id: 'user-sessions-123',
    id: 'user-sessions-123',
    role: 'user',
    blocked: false,
    isDeleted: false,
  };

  User.findOne = async () => testUser;

  const rawCurrentRefreshToken = createRefreshToken(testUser);
  const currentTokenHash = hashToken(rawCurrentRefreshToken);
  const otherTokenHash = hashToken('other-raw-refresh-token');

  const mockSessions = [
    {
      _id: 'sess-1',
      id: 'sess-1',
      user: testUser.id,
      tokenHash: currentTokenHash,
      deviceInfo: { userAgent: 'Chrome on Windows', ip: '127.0.0.1' },
      createdAt: new Date('2026-10-25T10:00:00Z'),
      expiresAt: new Date(Date.now() + 86400000),
      revoked: false,
    },
    {
      _id: 'sess-2',
      id: 'sess-2',
      user: testUser.id,
      tokenHash: otherTokenHash,
      deviceInfo: { userAgent: 'Safari on iPhone', ip: '192.168.1.5' },
      createdAt: new Date('2026-10-25T11:00:00Z'),
      expiresAt: new Date(Date.now() + 86400000),
      revoked: false,
    },
  ];

  Session.find = () => ({
    sort: async () => mockSessions,
  });

  const accessToken = createAccessToken(testUser);

  const response = await request(app)
    .get('/api/v1/users/me/sessions')
    .set('Authorization', `Bearer ${accessToken}`)
    .set('Cookie', `refreshToken=${rawCurrentRefreshToken}`)
    .expect(200);

  assert.equal(response.body.success, true);
  assert.equal(response.body.data.sessions.length, 2);

  const currentSession = response.body.data.sessions.find((s) => s.id === 'sess-1');
  const otherSession = response.body.data.sessions.find((s) => s.id === 'sess-2');

  assert.equal(currentSession.isCurrent, true);
  assert.equal(otherSession.isCurrent, false);
  assert.equal('tokenHash' in currentSession, false);
  assert.equal('tokenHash' in otherSession, false);
  assert.equal(currentSession.deviceInfo.userAgent, 'Chrome on Windows');
  assert.equal(otherSession.deviceInfo.userAgent, 'Safari on iPhone');
});

test('DELETE /api/v1/users/me/sessions/:id revokes a single session of the user', async () => {
  const testUser = {
    _id: 'user-sessions-123',
    id: 'user-sessions-123',
    role: 'user',
    blocked: false,
    isDeleted: false,
  };

  User.findOne = async () => testUser;

  const rawCurrentRefreshToken = createRefreshToken(testUser);
  const targetSession = {
    _id: 'sess-to-delete',
    id: 'sess-to-delete',
    user: testUser.id,
    tokenHash: hashToken('some-other-token'),
    revoked: false,
    expiresAt: new Date(Date.now() + 86400000),
  };

  Session.findOneAndUpdate = async (filter, update) => {
    if (
      filter._id === 'sess-to-delete' &&
      filter.user === testUser.id &&
      filter.revoked === false
    ) {
      targetSession.revoked = update.$set.revoked;
      return targetSession;
    }
    return null;
  };

  const accessToken = createAccessToken(testUser);

  // Revoking nonexistent or another user's session returns 404
  await request(app)
    .delete('/api/v1/users/me/sessions/unknown-id')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(404);

  // Revoking own session succeeds
  const deleteResponse = await request(app)
    .delete('/api/v1/users/me/sessions/sess-to-delete')
    .set('Authorization', `Bearer ${accessToken}`)
    .set('Cookie', `refreshToken=${rawCurrentRefreshToken}`)
    .expect(200);

  assert.equal(deleteResponse.body.success, true);
  assert.equal(targetSession.revoked, true);
});

test('DELETE /api/v1/users/me/sessions revokes all other sessions except current', async () => {
  const testUser = {
    _id: 'user-sessions-123',
    id: 'user-sessions-123',
    role: 'user',
    blocked: false,
    isDeleted: false,
  };

  User.findOne = async () => testUser;

  const rawCurrentRefreshToken = createRefreshToken(testUser);
  const currentTokenHash = hashToken(rawCurrentRefreshToken);

  let updateFilter = null;
  Session.updateMany = async (filter) => {
    updateFilter = filter;
    return { matchedCount: 3, modifiedCount: 3 };
  };

  const accessToken = createAccessToken(testUser);

  const response = await request(app)
    .delete('/api/v1/users/me/sessions')
    .set('Authorization', `Bearer ${accessToken}`)
    .set('Cookie', `refreshToken=${rawCurrentRefreshToken}`)
    .expect(200);

  assert.equal(response.body.success, true);
  assert.equal(response.body.data.revokedCount, 3);
  assert.equal(updateFilter.user, testUser.id);
  assert.equal(updateFilter.tokenHash.$ne, currentTokenHash);
  assert.equal(updateFilter.revoked, false);
});

test('createGracefulShutdownHandler shuts down server and database cleanly', async () => {
  let serverClosed = false;
  let dbDisconnected = false;
  let exitCode = null;

  const mockServer = {
    close: (cb) => {
      serverClosed = true;
      cb();
    },
  };

  const mockDisconnectDb = async () => {
    dbDisconnected = true;
  };

  const mockExit = (code) => {
    exitCode = code;
  };

  const mockLogger = {
    info: () => {},
    error: () => {},
  };

  const handler = createGracefulShutdownHandler(mockServer, {
    timeoutMs: 1000,
    disconnectDb: mockDisconnectDb,
    exitProcess: mockExit,
    logger: mockLogger,
  });

  await handler('SIGTERM');

  assert.equal(serverClosed, true);
  assert.equal(dbDisconnected, true);
  assert.equal(exitCode, 0);
});
