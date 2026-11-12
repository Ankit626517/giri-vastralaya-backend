import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';
import mongoose from 'mongoose';

const isIntegrationEnabled = Boolean(process.env.MONGODB_INTEGRATION_URI);

test(
  'Integration Spec C2.8: two parallel refresh calls with identical token produce exactly one 200 rotation and one 409 concurrent retry',
  {
    skip: !isIntegrationEnabled
      ? 'Skipped: MONGODB_INTEGRATION_URI is not set. Real replica set race tests run in C2.8 with Atlas test cluster.'
      : false,
  },
  async () => {
    // Dynamic import to avoid side effects when skipped
    const { default: app } = await import('../../src/app/app.js');
    const { default: Session } = await import('../../src/models/session-model.js');
    const { default: User } = await import('../../src/models/user-model.js');
    const { createRefreshToken, hashToken } = await import('../../src/utils/token.js');

    // Connect to real integration test database
    await mongoose.connect(process.env.MONGODB_INTEGRATION_URI);

    const testEmail = `race-test-${Date.now()}@example.test`;
    const user = await User.create({
      name: 'Integration Race Tester',
      email: testEmail,
      password: 'SecurePassword123!',
      role: 'user',
      emailVerified: true,
      blocked: false,
      isDeleted: false,
    });

    const initialRefreshToken = createRefreshToken(user);
    const initialHash = hashToken(initialRefreshToken);

    const session = await Session.create({
      user: user._id,
      tokenHash: initialHash,
      deviceInfo: { userAgent: 'Integration Test Runner', ipAddress: '127.0.0.1' },
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revoked: false,
      tokenHistory: [],
    });

    try {
      const cookieHeader = `refreshToken=${initialRefreshToken}`;

      // Dispatch two concurrent HTTP POST /api/v1/auth/refresh requests simultaneously
      const [res1, res2] = await Promise.all([
        request(app).post('/api/v1/auth/refresh').set('Cookie', cookieHeader),
        request(app).post('/api/v1/auth/refresh').set('Cookie', cookieHeader),
      ]);

      const statuses = [res1.status, res2.status].sort();
      assert.deepEqual(
        statuses,
        [200, 409],
        'Two concurrent refreshes must produce exactly one 200 and one 409',
      );

      const successRes = res1.status === 200 ? res1 : res2;
      const retryRes = res1.status === 409 ? res1 : res2;

      assert.equal(typeof successRes.body.data.accessToken, 'string');
      assert.equal(retryRes.body.code, 'REFRESH_CONCURRENT_RETRY');

      // Verify real MongoDB document state
      const refreshedSession = await Session.findById(session._id);
      assert.equal(refreshedSession.revoked, false);
      assert.notEqual(refreshedSession.tokenHash, initialHash);
      assert.equal(refreshedSession.tokenHistory.length, 1);
      assert.equal(refreshedSession.tokenHistory[0].tokenHash, initialHash);
    } finally {
      await Session.deleteMany({ user: user._id });
      await User.deleteOne({ _id: user._id });
      await mongoose.disconnect();
    }
  },
);
