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
const { default: Session } = await import('../../src/models/session-model.js');
const { default: User } = await import('../../src/models/user-model.js');

const originalSessionCreate = Session.create;
const originalSessionFindOne = Session.findOne;
const originalSessionFindOneAndUpdate = Session.findOneAndUpdate;
const originalSessionUpdateMany = Session.updateMany;
const originalSessionUpdateOne = Session.updateOne;
const originalUserFindOne = User.findOne;

const user = {
  _id: 'user-id-123',
  id: 'user-id-123',
  name: 'Asha Sharma',
  email: 'asha@example.com',
  role: 'user',
  emailVerified: false,
  blocked: false,
  comparePassword: async () => true,
};

let session;

const configureModelDoubles = () => {
  session = undefined;
  user.role = 'user';
  user.blocked = false;

  User.findOne = (query) => {
    if (query.email) {
      return { select: async () => user };
    }

    return Promise.resolve(user);
  };
  Session.create = async (data) => {
    session = { _id: 'session-id-123', revoked: false, tokenHistory: [], ...data };
    return session;
  };
  Session.findOne = async (query) => {
    if (!session) return null;
    if (query['tokenHistory.tokenHash']) {
      const match = session.tokenHistory?.some(
        (h) => h.tokenHash === query['tokenHistory.tokenHash'],
      );
      return match ? session : null;
    }
    if (
      session.user === query.user &&
      session.tokenHash === query.tokenHash &&
      session.revoked === false
    ) {
      return session;
    }

    return null;
  };
  Session.findOneAndUpdate = async (filter, update) => {
    if (
      !session ||
      session._id !== filter._id ||
      session.tokenHash !== filter.tokenHash ||
      session.revoked !== false
    ) {
      return null;
    }

    if (update.$set) {
      Object.assign(session, update.$set);
    }
    if (update.$push?.tokenHistory) {
      session.tokenHistory = session.tokenHistory || [];
      const items = update.$push.tokenHistory.$each || [update.$push.tokenHistory];
      session.tokenHistory.push(...items);
      const slice = update.$push.tokenHistory.$slice;
      if (typeof slice === 'number') {
        session.tokenHistory = session.tokenHistory.slice(slice);
      }
    }
    return session;
  };
  Session.updateMany = async (filter, update) => {
    if (session && session.user === filter.user) {
      session.revoked = update.$set?.revoked ?? true;
      return { matchedCount: 1, modifiedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  };
  Session.updateOne = async (filter, update) => {
    if (
      session &&
      session.user === filter.user &&
      session.tokenHash === filter.tokenHash &&
      session.revoked === false
    ) {
      session.revoked = update.$set.revoked;
      return { matchedCount: 1, modifiedCount: 1 };
    }

    return { matchedCount: 0, modifiedCount: 0 };
  };
};

const refreshCookieFrom = (response) =>
  response.headers['set-cookie'].find((cookie) => cookie.startsWith('refreshToken=')).split(';')[0];

test.beforeEach(configureModelDoubles);

test.after(() => {
  Session.create = originalSessionCreate;
  Session.findOne = originalSessionFindOne;
  Session.findOneAndUpdate = originalSessionFindOneAndUpdate;
  Session.updateMany = originalSessionUpdateMany;
  Session.updateOne = originalSessionUpdateOne;
  User.findOne = originalUserFindOne;
});

test('auth session flow hashes and rotates refresh tokens, then revokes them on logout', async () => {
  await request(app)
    .post('/api/v1/auth/refresh')
    .expect(401)
    .expect((response) => assert.equal(response.body.code, 'REFRESH_TOKEN_REQUIRED'));

  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: user.email, password: 'SecurePass123!' })
    .expect(200);

  const firstRefreshCookie = refreshCookieFrom(loginResponse);
  const firstRawRefreshToken = firstRefreshCookie.slice('refreshToken='.length);

  assert.equal(typeof loginResponse.body.data.accessToken, 'string');
  assert.equal('refreshToken' in loginResponse.body.data, false);
  assert.notEqual(session.tokenHash, firstRawRefreshToken);
  assert.match(loginResponse.headers['set-cookie'][0], /HttpOnly/);
  assert.match(loginResponse.headers['set-cookie'][0], /SameSite=Lax/);
  assert.doesNotMatch(loginResponse.headers['set-cookie'][0], /Secure/);

  await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', firstRefreshCookie)
    .send({ unexpected: true })
    .expect(400);

  const firstSessionHash = session.tokenHash;
  const refreshResponse = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', firstRefreshCookie)
    .expect(200);
  const secondRefreshCookie = refreshCookieFrom(refreshResponse);

  assert.equal(typeof refreshResponse.body.data.accessToken, 'string');
  assert.notEqual(secondRefreshCookie, firstRefreshCookie);
  assert.notEqual(session.tokenHash, firstSessionHash);

  await request(app)
    .get('/api/v1/test/protected')
    .expect(401)
    .expect((response) => assert.equal(response.body.code, 'AUTHENTICATION_REQUIRED'));

  await request(app)
    .get('/api/v1/test/protected')
    .set('Authorization', `Bearer ${refreshResponse.body.data.accessToken}`)
    .expect(200)
    .expect((response) => assert.equal(response.body.data.role, 'user'));

  await request(app)
    .get('/api/v1/test/admin')
    .set('Authorization', `Bearer ${refreshResponse.body.data.accessToken}`)
    .expect(403)
    .expect((response) => assert.equal(response.body.code, 'FORBIDDEN'));

  user.role = 'admin';
  await request(app)
    .get('/api/v1/test/admin')
    .set('Authorization', `Bearer ${refreshResponse.body.data.accessToken}`)
    .expect(200)
    .expect((response) => assert.equal(response.body.data.role, 'admin'));

  const logoutResponse = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', secondRefreshCookie)
    .expect(200);

  assert.equal(session.revoked, true);
  assert.match(logoutResponse.headers['set-cookie'][0], /refreshToken=;/);

  await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', secondRefreshCookie)
    .expect(401)
    .expect((response) => assert.equal(response.body.code, 'INVALID_REFRESH_TOKEN'));
});

test('protect rejects a blocked user', async () => {
  const loginResponse = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: user.email, password: 'SecurePass123!' })
    .expect(200);

  user.blocked = true;
  await request(app)
    .get('/api/v1/test/protected')
    .set('Authorization', `Bearer ${loginResponse.body.data.accessToken}`)
    .expect(401)
    .expect((response) => assert.equal(response.body.code, 'AUTHENTICATION_INVALID'));
});
