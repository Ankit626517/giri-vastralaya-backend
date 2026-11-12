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
process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS = '15000';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: logger } = await import('../../src/utils/logger.js');
const { createRefreshToken, hashToken } = await import('../../src/utils/token.js');

const originalSessionCreate = Session.create;
const originalSessionFindOne = Session.findOne;
const originalSessionFindOneAndUpdate = Session.findOneAndUpdate;
const originalSessionUpdateMany = Session.updateMany;
const originalSessionUpdateOne = Session.updateOne;
const originalUserFindOne = User.findOne;
const originalLoggerWarn = logger.warn;

const testUser = {
  _id: 'user-reuse-123',
  id: 'user-reuse-123',
  name: 'Kavita Singh',
  email: 'kavita@example.com',
  role: 'user',
  emailVerified: true,
  blocked: false,
  isDeleted: false,
  comparePassword: async () => true,
};

let sessions = [];
let loggedWarnings = [];

const setupDoubles = () => {
  sessions = [];
  loggedWarnings = [];
  testUser.blocked = false;
  testUser.isDeleted = false;

  logger.warn = (entry) => {
    loggedWarnings.push(entry);
    if (typeof originalLoggerWarn === 'function') {
      originalLoggerWarn.call(logger, entry);
    }
  };

  User.findOne = (query) => {
    if (query.email) {
      return { select: async () => testUser };
    }
    if (query._id === testUser.id || query._id === testUser._id) {
      if (query.isDeleted === false && testUser.isDeleted) return Promise.resolve(null);
      return Promise.resolve(testUser);
    }
    return Promise.resolve(null);
  };

  Session.create = async (data) => {
    const newSession = {
      _id: `sess-${sessions.length + 1}`,
      revoked: false,
      tokenHistory: [],
      ...data,
    };
    sessions.push(newSession);
    return newSession;
  };

  Session.findOne = async (query) => {
    if (query['tokenHistory.tokenHash']) {
      return (
        sessions.find((s) => {
          if (query.user && s.user !== query.user) return false;
          return s.tokenHistory?.some((h) => h.tokenHash === query['tokenHistory.tokenHash']);
        }) || null
      );
    }

    return (
      sessions.find((s) => {
        if (query.user && s.user !== query.user) return false;
        if (query.tokenHash && s.tokenHash !== query.tokenHash) return false;
        if (query.revoked !== undefined && s.revoked !== query.revoked) return false;
        if (query.expiresAt?.$gt && s.expiresAt && s.expiresAt <= query.expiresAt.$gt) return false;
        return true;
      }) || null
    );
  };

  Session.findOneAndUpdate = async (filter, update) => {
    const target = sessions.find((s) => {
      if (filter._id && s._id !== filter._id) return false;
      if (filter.tokenHash && s.tokenHash !== filter.tokenHash) return false;
      if (filter.revoked !== undefined && s.revoked !== filter.revoked) return false;
      return true;
    });

    if (!target) return null;

    if (update.$set) {
      Object.assign(target, update.$set);
    }
    if (update.$push?.tokenHistory) {
      target.tokenHistory = target.tokenHistory || [];
      const items = update.$push.tokenHistory.$each || [update.$push.tokenHistory];
      target.tokenHistory.push(...items);
      const slice = update.$push.tokenHistory.$slice;
      if (typeof slice === 'number') {
        target.tokenHistory = target.tokenHistory.slice(slice);
      }
    }
    return target;
  };

  Session.updateMany = async (filter, update) => {
    let matchedCount = 0;
    let modifiedCount = 0;
    for (const s of sessions) {
      if (filter.user && s.user !== filter.user) continue;
      if (filter.revoked !== undefined && s.revoked !== filter.revoked) continue;
      matchedCount++;
      if (update.$set?.revoked !== undefined && s.revoked !== update.$set.revoked) {
        s.revoked = update.$set.revoked;
        modifiedCount++;
      }
    }
    return { matchedCount, modifiedCount };
  };

  Session.updateOne = async (filter, update) => {
    const target = sessions.find((s) => {
      if (filter.user && s.user !== filter.user) return false;
      if (filter.tokenHash && s.tokenHash !== filter.tokenHash) return false;
      if (filter.revoked !== undefined && s.revoked !== filter.revoked) return false;
      return true;
    });
    if (!target) return { matchedCount: 0, modifiedCount: 0 };
    if (update.$set?.revoked !== undefined) target.revoked = update.$set.revoked;
    return { matchedCount: 1, modifiedCount: 1 };
  };
};

test.beforeEach(setupDoubles);

test.after(() => {
  Session.create = originalSessionCreate;
  Session.findOne = originalSessionFindOne;
  Session.findOneAndUpdate = originalSessionFindOneAndUpdate;
  Session.updateMany = originalSessionUpdateMany;
  Session.updateOne = originalSessionUpdateOne;
  User.findOne = originalUserFindOne;
  logger.warn = originalLoggerWarn;
});

const getCookieValue = (res, name) => {
  const cookieHeader = res.headers['set-cookie'];
  if (!cookieHeader) return null;
  const match = cookieHeader.find((c) => c.startsWith(`${name}=`));
  return match ? match.split(';')[0] : null;
};

test('Refresh token rotation: normal refresh succeeds, records tokenHistory with rotatedAt, and returns 200', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePassword123!' })
    .expect(200);

  const initialCookie = getCookieValue(loginRes, 'refreshToken');
  const initialRawToken = initialCookie.slice('refreshToken='.length);
  const initialHash = hashToken(initialRawToken);

  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tokenHash, initialHash);
  assert.equal(sessions[0].tokenHistory.length, 0);

  const refreshRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', initialCookie)
    .expect(200);

  assert.equal(typeof refreshRes.body.data.accessToken, 'string');
  const newCookie = getCookieValue(refreshRes, 'refreshToken');
  assert.notEqual(newCookie, initialCookie);

  // Assert session document updated correctly
  assert.equal(sessions[0].tokenHistory.length, 1);
  assert.equal(sessions[0].tokenHistory[0].tokenHash, initialHash);
  assert.ok(sessions[0].tokenHistory[0].rotatedAt instanceof Date);
  assert.notEqual(sessions[0].tokenHash, initialHash);
  assert.equal(sessions[0].revoked, false);
});

test('Refresh token reuse: presenting previous token within grace window returns 409 REFRESH_CONCURRENT_RETRY and preserves cookie', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePassword123!' })
    .expect(200);

  const token1Cookie = getCookieValue(loginRes, 'refreshToken');

  // Rotate token 1 -> token 2
  await request(app).post('/api/v1/auth/refresh').set('Cookie', token1Cookie).expect(200);

  // Present token 1 again immediately (within 15s grace window)
  const reuseRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', token1Cookie)
    .expect(409);

  assert.equal(reuseRes.body.code, 'REFRESH_CONCURRENT_RETRY');
  assert.equal(reuseRes.body.message, 'Token refresh is already in progress, please retry');

  // Verify session is NOT revoked and cookie is NOT cleared
  assert.equal(sessions[0].revoked, false);
  const clearedCookie = getCookieValue(reuseRes, 'refreshToken');
  assert.equal(clearedCookie, null, 'Cookie must not be cleared or modified inside grace window');
});

test('Refresh token reuse: presenting previous token after grace window returns 401 TOKEN_REUSE_DETECTED, revokes all sessions, and clears cookie', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePassword123!' })
    .expect(200);

  const token1Cookie = getCookieValue(loginRes, 'refreshToken');

  // Rotate token 1 -> token 2
  await request(app).post('/api/v1/auth/refresh').set('Cookie', token1Cookie).expect(200);

  // Simulate token 1 being rotated 20 seconds ago (> 15000 ms grace window)
  sessions[0].tokenHistory[0].rotatedAt = new Date(Date.now() - 20000);

  // Create a second session on another device to prove ALL user sessions get revoked
  const rawTokenOtherDevice = createRefreshToken(testUser);
  sessions.push({
    _id: 'sess-other-device',
    user: testUser.id,
    tokenHash: hashToken(rawTokenOtherDevice),
    revoked: false,
    tokenHistory: [],
    expiresAt: new Date(Date.now() + 86400000),
  });

  assert.equal(sessions.filter((s) => !s.revoked).length, 2);

  // Present token 1 again after grace window
  const reuseRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', token1Cookie)
    .expect(401);

  assert.equal(reuseRes.body.code, 'TOKEN_REUSE_DETECTED');
  assert.equal(reuseRes.body.message, 'Invalid session. Please log in again.');

  // Verify ALL sessions of the user are now revoked
  assert.equal(sessions[0].revoked, true);
  assert.equal(sessions[1].revoked, true);

  // Verify cookie is cleared with Max-Age=0
  const clearedCookieHeader = reuseRes.headers['set-cookie']?.find((c) =>
    c.startsWith('refreshToken='),
  );
  assert.ok(clearedCookieHeader, 'Set-Cookie header must be present to clear refresh cookie');
  assert.match(clearedCookieHeader, /refreshToken=;/);

  // Verify security log was emitted without leaking the raw token or token hash
  const reuseLog = loggedWarnings.find((e) => e.code === 'REFRESH_TOKEN_REUSE_DETECTED');
  assert.ok(reuseLog, 'Security alert log must be emitted');
  assert.equal(reuseLog.userId, testUser.id);
  assert.equal(reuseLog.sessionId, sessions[0]._id);
  assert.ok(typeof reuseLog.elapsedMs === 'number');
  assert.equal('token' in reuseLog, false, 'Raw token must never be logged');
  assert.equal('tokenHash' in reuseLog, false, 'Token hash must not be logged in alert');
});

test('Refresh token reuse: history of multiple rotations detects reuse of any past token and caps at 5', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePassword123!' })
    .expect(200);

  let currentCookie = getCookieValue(loginRes, 'refreshToken');
  const pastCookies = [currentCookie];

  // Perform 6 rotations to test history accumulation and capping at 5
  for (let i = 0; i < 6; i++) {
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', currentCookie)
      .expect(200);
    currentCookie = getCookieValue(res, 'refreshToken');
    pastCookies.push(currentCookie);
  }

  // Session tokenHistory must be capped at 5
  assert.equal(sessions[0].tokenHistory.length, 5);

  // The 2nd rotated token (pastCookies[2]) should still be in the capped history (index 1 of 5)
  // Simulate it being outside the grace window
  sessions[0].tokenHistory.forEach((h) => {
    h.rotatedAt = new Date(Date.now() - 30000);
  });

  const reuseRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', pastCookies[2])
    .expect(401);

  assert.equal(reuseRes.body.code, 'TOKEN_REUSE_DETECTED');
  assert.equal(sessions[0].revoked, true);
});

test('Refresh token safety: unissued or unknown token returns 401 INVALID_REFRESH_TOKEN without revoking active sessions', async () => {
  // Setup an active legitimate session
  const legitimateRawToken = createRefreshToken(testUser);
  sessions.push({
    _id: 'sess-legit',
    user: testUser.id,
    tokenHash: hashToken(legitimateRawToken),
    revoked: false,
    tokenHistory: [],
    expiresAt: new Date(Date.now() + 86400000),
  });

  // Create an unissued but validly-signed refresh token for the same user
  const unissuedRawToken = createRefreshToken(testUser);

  const res = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', `refreshToken=${unissuedRawToken}`)
    .expect(401);

  assert.equal(res.body.code, 'INVALID_REFRESH_TOKEN');

  // Verify legitimate session was NOT revoked
  assert.equal(sessions[0].revoked, false);

  // Verify cookie was NOT cleared on invalid token
  const cookieHeader = res.headers['set-cookie'];
  assert.equal(cookieHeader, undefined, 'Cookie must not be cleared on INVALID_REFRESH_TOKEN');
});

test('Refresh token backward compatibility: legacy session without tokenHistory refreshes cleanly and initializes history', async () => {
  const legacyRawToken = createRefreshToken(testUser);
  // Simulate legacy MongoDB document missing the tokenHistory field completely
  const legacySession = {
    _id: 'sess-legacy',
    user: testUser.id,
    tokenHash: hashToken(legacyRawToken),
    revoked: false,
    expiresAt: new Date(Date.now() + 86400000),
    // tokenHistory intentionally undefined
  };
  sessions.push(legacySession);

  const res = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', `refreshToken=${legacyRawToken}`)
    .expect(200);

  assert.equal(typeof res.body.data.accessToken, 'string');
  assert.equal(legacySession.tokenHistory.length, 1);
  assert.equal(legacySession.tokenHistory[0].tokenHash, hashToken(legacyRawToken));
  assert.ok(legacySession.tokenHistory[0].rotatedAt instanceof Date);
});

test('Blocked user: reuse check still runs and revokes sessions, but blocked user never receives new tokens', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: testUser.email, password: 'SecurePassword123!' })
    .expect(200);

  const token1Cookie = getCookieValue(loginRes, 'refreshToken');

  // Rotate token 1 -> token 2
  const refreshRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', token1Cookie)
    .expect(200);
  const token2Cookie = getCookieValue(refreshRes, 'refreshToken');

  // Block the user
  testUser.blocked = true;

  // 1. Trying normal refresh with current token (token2) fails with AUTHENTICATION_INVALID (never issues tokens)
  const normalBlockedRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', token2Cookie)
    .expect(401);
  assert.equal(normalBlockedRes.body.code, 'AUTHENTICATION_INVALID');

  // 2. Replaying old token (token1) outside grace window still triggers reuse check and revokes all sessions
  sessions[0].tokenHistory[0].rotatedAt = new Date(Date.now() - 25000);
  const reuseBlockedRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', token1Cookie)
    .expect(401);

  assert.equal(reuseBlockedRes.body.code, 'TOKEN_REUSE_DETECTED');
  assert.equal(sessions[0].revoked, true);
});
