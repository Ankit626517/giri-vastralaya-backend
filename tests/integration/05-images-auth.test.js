import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import request from 'supertest';
import mongoose from 'mongoose';

import app from '../../src/app/app.js';
import ProcessedImage from '../../src/models/processed-image-model.js';
import Product from '../../src/models/product-model.js';
import Session from '../../src/models/session-model.js';
import User from '../../src/models/user-model.js';
import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import {
  attachProcessedImages,
  detachProcessedImages,
} from '../../src/services/image-processing-service.js';
import { cleanRemovedProductImages } from '../../src/services/product-image-service.js';
import { s3Storage } from '../integration-setup.js';
import { createRefreshToken, hashToken } from '../../src/utils/token.js';

describe('Integration 05: Images & Authentication', () => {
  before(async () => {
    // Ensure all schema indexes (including Sessions TTL index) exist
    await migrateIndexes({ apply: true });
  });

  it('16. Processed image attach, detach, and shared-key rules with S3 mock', async () => {
    const sharedKey = 'products/prod-img-00000000-0000-0000-0000-000000000099-large.webp';
    const variantKeys = [
      'products/prod-img-00000000-0000-0000-0000-000000000099-thumb.webp',
      'products/prod-img-00000000-0000-0000-0000-000000000099-medium.webp',
      'products/prod-img-00000000-0000-0000-0000-000000000099-large.webp',
    ];

    // Seed mock S3 storage
    s3Storage.set(sharedKey, Buffer.from('mock-master'));
    for (const vk of variantKeys) {
      s3Storage.set(vk, Buffer.from('mock-variant'));
    }

    const imgDoc = await ProcessedImage.create({
      key: sharedKey,
      profile: 'product',
      originalFilename: 'pattern.png',
      variants: {
        thumb: variantKeys[0],
        medium: variantKeys[1],
        large: variantKeys[2],
      },
      width: 1200,
      height: 1600,
      sizeBytes: 50000,
      format: 'webp',
      isAttached: false,
    });

    const prodAId = new mongoose.Types.ObjectId();
    const prodBId = new mongoose.Types.ObjectId();

    // A. Attach to Product A
    await attachProcessedImages({
      keys: [sharedKey],
      entityType: 'product',
      entityId: prodAId,
    });

    const attachedDoc = await ProcessedImage.findById(imgDoc._id);
    assert.equal(attachedDoc.isAttached, true);
    assert.equal(attachedDoc.attachedTo[0].entityId.toString(), prodAId.toString());

    // Create 2 products referencing sharedKey
    await Product.create({
      _id: prodAId,
      title: 'Product A Shared Img',
      slug: `prod-a-shared-${Date.now()}`,
      category: new mongoose.Types.ObjectId(),
      gender: 'men',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 100000,
      description: 'Product A shared img description',
      isActive: false,
      imageKeys: [sharedKey],
      variants: [
        {
          sku: `SHR-SKU-A-${Date.now()}`,
          size: 'M',
          color: 'Blue',
          colorHex: '#0000FF',
          stock: 10,
        },
      ],
    });

    await Product.create({
      _id: prodBId,
      title: 'Product B Shared Img',
      slug: `prod-b-shared-${Date.now()}`,
      category: new mongoose.Types.ObjectId(),
      gender: 'women',
      fabric: 'Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: 120000,
      description: 'Product B shared img description',
      isActive: false,
      imageKeys: [sharedKey],
      variants: [
        {
          sku: `SHR-SKU-B-${Date.now()}`,
          size: 'L',
          color: 'Blue',
          colorHex: '#0000FF',
          stock: 10,
        },
      ],
    });

    // B. Clean Product A images -> S3 keys must NOT be deleted because Product B still references sharedKey
    await cleanRemovedProductImages({
      productId: prodAId,
      currentImageKeys: [sharedKey],
      newImageKeys: [],
    });

    for (const vk of variantKeys) {
      assert.ok(s3Storage.has(vk), `Variant ${vk} must be preserved while Product B references it`);
    }

    // C. Clean Product B images -> Now S3 keys SHOULD be deleted
    await Product.deleteOne({ _id: prodAId });
    await cleanRemovedProductImages({
      productId: prodBId,
      currentImageKeys: [sharedKey],
      newImageKeys: [],
    });

    for (const vk of variantKeys) {
      assert.equal(
        s3Storage.has(vk),
        false,
        `Variant ${vk} must be deleted when no product references it`,
      );
    }

    // Detach and clean up
    await detachProcessedImages({
      keys: [sharedKey],
      entityType: 'product',
      entityId: prodBId,
    });
    await Product.deleteOne({ _id: prodBId });
    await ProcessedImage.deleteOne({ _id: imgDoc._id });
  });

  it('17. Sessions TTL index exists & concurrent refresh produces one 200 and one 409', async () => {
    // A. Verify TTL index exists on sessions collection
    const indexes = await Session.collection.indexes();
    const ttlIndex = indexes.find((idx) => idx.expireAfterSeconds !== undefined);
    assert.ok(ttlIndex, 'Sessions collection must have a TTL index on expiresAt');
    assert.equal(ttlIndex.expireAfterSeconds, 0);

    // B. Setup User and Session for concurrent refresh race
    const testEmail = `race-refresh-${Date.now()}@example.test`;
    const user = await User.create({
      name: 'Concurrent Refresh Tester',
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
      deviceInfo: { userAgent: 'Integration Runner', ipAddress: '127.0.0.1' },
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revoked: false,
      tokenHistory: [],
    });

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
      'Concurrent refreshes must result in exactly one 200 and one 409',
    );

    const successRes = res1.status === 200 ? res1 : res2;
    const retryRes = res1.status === 409 ? res1 : res2;

    assert.equal(typeof successRes.body.data.accessToken, 'string');
    assert.equal(retryRes.body.code, 'REFRESH_CONCURRENT_RETRY');

    // Verify Session state in Atlas: not revoked, hash updated, tokenHistory has 1 entry
    const liveSession = await Session.findById(session._id);
    assert.equal(liveSession.revoked, false);
    assert.notEqual(liveSession.tokenHash, initialHash);
    assert.equal(liveSession.tokenHistory.length, 1);
    assert.equal(liveSession.tokenHistory[0].tokenHash, initialHash);

    await Session.deleteMany({ user: user._id });
    await User.deleteOne({ _id: user._id });
  });

  it('18. Refresh token reuse detection revokes all sessions across devices', async () => {
    const testEmail = `reuse-test-${Date.now()}@example.test`;
    const user = await User.create({
      name: 'Reuse Tester',
      email: testEmail,
      password: 'SecurePassword123!',
      role: 'user',
      emailVerified: true,
      blocked: false,
      isDeleted: false,
    });

    const oldToken = createRefreshToken(user);
    const oldHash = hashToken(oldToken);

    const currentToken = createRefreshToken(user);
    const currentHash = hashToken(currentToken);

    // Active session with oldToken in history
    await Session.create({
      user: user._id,
      tokenHash: currentHash,
      deviceInfo: { userAgent: 'Browser A', ipAddress: '127.0.0.1' },
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revoked: false,
      tokenHistory: [{ tokenHash: oldHash, rotatedAt: new Date(Date.now() - 30000) }],
    });

    // Second active session for same user on another device
    await Session.create({
      user: user._id,
      tokenHash: hashToken(createRefreshToken(user)),
      deviceInfo: { userAgent: 'Browser B', ipAddress: '127.0.0.1' },
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      revoked: false,
      tokenHistory: [],
    });

    // Replay old compromised token
    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `refreshToken=${oldToken}`);

    assert.equal(reuseRes.status, 401);
    assert.equal(reuseRes.body.code, 'TOKEN_REUSE_DETECTED');

    // All sessions for this user must now be revoked
    const activeSessionsCount = await Session.countDocuments({ user: user._id, revoked: false });
    assert.equal(activeSessionsCount, 0, 'All sessions must be revoked on reuse detection');

    await Session.deleteMany({ user: user._id });
    await User.deleteOne({ _id: user._id });
  });

  it('19. Account lockout test: expired lockout (lockUntil in past) unlocks immediately without sleeping', async () => {
    const testEmail = `lockout-test-${Date.now()}@example.test`;
    const user = await User.create({
      name: 'Lockout Tester',
      email: testEmail,
      password: 'SecurePassword123!',
      role: 'user',
      emailVerified: true,
      blocked: false,
      isDeleted: false,
    });

    // 1. When lockUntil is in the future -> login returns 401/429
    user.loginAttempts = 5;
    user.lockUntil = new Date(Date.now() + 60000); // 1 minute in the future
    await user.save();

    const lockedRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: 'SecurePassword123!' });
    assert.equal(lockedRes.status, 401);
    assert.equal(lockedRes.body.code, 'INVALID_CREDENTIALS');

    // 2. Set lockUntil in the PAST (no sleeping!)
    user.loginAttempts = 5;
    user.lockUntil = new Date(Date.now() - 5000); // 5 seconds in the PAST
    await user.save();

    const unlockedRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: 'SecurePassword123!' });

    assert.equal(
      unlockedRes.status,
      200,
      'Login must succeed immediately when lockUntil is in the past',
    );
    assert.ok(unlockedRes.body.data.accessToken);

    // Clean up
    await Session.deleteMany({ user: user._id });
    await User.deleteOne({ _id: user._id });
  });
});
