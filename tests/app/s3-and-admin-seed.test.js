import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';
import sharp from 'sharp';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.AUTH_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.MAX_LOGIN_ATTEMPTS = '5';
process.env.LOCKOUT_DURATION_MINUTES = '15';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX_REQUESTS = '100';
process.env.RATE_LIMIT_WINDOW_MS = '60000';
process.env.UPLOAD_RATE_LIMIT_MAX_REQUESTS = '100';
process.env.UPLOAD_RATE_LIMIT_WINDOW_MS = '60000';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_S3_PUBLIC_BUCKET = 'test-public-bucket';
process.env.AWS_S3_PRIVATE_BUCKET = 'test-private-bucket';
process.env.AWS_ACCESS_KEY_ID = 'test-key';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';
process.env.ADMIN_SEED_EMAIL = 'admin.seed.test@example.com';
process.env.ADMIN_SEED_PASSWORD = 'AdminSeedPass123!';

const { default: app } = await import('../../src/app/app.js');
const {
  createPresignedReadUrl,
  createPresignedUploadUrl,
  deleteObject,
  generateAvatarKey,
  generatePrivateKey,
  getPublicUrl,
} = await import('../../src/services/s3-service.js');
const { seedAdmin } = await import('../../scripts/seed-admin.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: s3Client } = await import('../../src/config/s3.js');
const { createAccessToken } = await import('../../src/utils/token.js');

const originalUserFindOne = User.findOne;
const originalUserCreate = User.create;
const originalUserFindOneAndUpdate = User.findOneAndUpdate;

test.after(() => {
  User.findOne = originalUserFindOne;
  User.create = originalUserCreate;
  User.findOneAndUpdate = originalUserFindOneAndUpdate;
});

test('generateAvatarKey and generatePrivateKey produce safe server-controlled object keys', () => {
  const avatarKey = generateAvatarKey('user-123', 'image/png');
  assert.match(avatarKey, /^avatars\/user-123\/[0-9a-f-]{36}\.png$/);

  const privateKey = generatePrivateKey('returns', 'user-456', 'image/jpeg');
  assert.match(privateKey, /^private\/returns\/user-456\/[0-9a-f-]{36}\.jpg$/);

  const privateWebpKey = generatePrivateKey('try-on/../evil', 'user-789', 'image/webp');
  assert.match(privateWebpKey, /^private\/try-onevil\/user-789\/[0-9a-f-]{36}\.webp$/);
});

test('createPresignedUploadUrl validates file type and size before calling presigner', async () => {
  await assert.rejects(
    () =>
      createPresignedUploadUrl({
        key: 'avatars/1/test.exe',
        contentType: 'application/x-msdownload',
        contentLength: 1024,
      }),
    {
      name: 'Error',
      code: 'INVALID_FILE_TYPE',
      statusCode: 400,
    },
  );

  await assert.rejects(
    () =>
      createPresignedUploadUrl({
        key: 'avatars/1/large.png',
        contentType: 'image/png',
        contentLength: 6 * 1024 * 1024, // 6 MB > 5 MB
      }),
    {
      name: 'Error',
      code: 'FILE_TOO_LARGE',
      statusCode: 400,
    },
  );

  await assert.rejects(
    () =>
      createPresignedUploadUrl({
        key: 'avatars/1/zero.png',
        contentType: 'image/png',
        contentLength: 0,
      }),
    {
      name: 'Error',
      code: 'FILE_TOO_LARGE',
      statusCode: 400,
    },
  );
});

test('S3 service operations use S3 client offline signing cleanly without making network calls', async () => {
  let sentCommand = null;
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    sentCommand = command;
    return {};
  };

  try {
    const uploadResult = await createPresignedUploadUrl({
      key: 'avatars/user-1/photo.jpg',
      contentType: 'image/jpeg',
      contentLength: 2048,
      isPrivate: false,
    });

    assert.equal(typeof uploadResult.uploadUrl, 'string');
    assert.equal(uploadResult.key, 'avatars/user-1/photo.jpg');
    assert.equal(uploadResult.expiresIn, 900);

    const readUrl = await createPresignedReadUrl({
      key: 'avatars/user-1/photo.jpg',
      isPrivate: false,
      expiresIn: 300,
    });
    assert.equal(typeof readUrl, 'string');

    const deleteResult = await deleteObject({
      key: 'avatars/user-1/photo.jpg',
      isPrivate: false,
    });
    assert.equal(deleteResult.success, true);
    assert.equal(sentCommand.input.Bucket, 'test-public-bucket');
    assert.equal(sentCommand.input.Key, 'avatars/user-1/photo.jpg');
  } finally {
    s3Client.send = originalS3Send;
  }
});

test('getPublicUrl builds CloudFront URL when configured and falls back to presigned URL when empty', async () => {
  // 1. When CLOUDFRONT_DOMAIN is empty / unset:
  delete process.env.CLOUDFRONT_DOMAIN;
  const fallbackUrl = await getPublicUrl('avatars/user-1/photo.jpg');
  assert.equal(typeof fallbackUrl, 'string');
  assert.match(fallbackUrl, /https:\/\/test-public-bucket\.s3\./);

  // 2. When CLOUDFRONT_DOMAIN is configured:
  process.env.CLOUDFRONT_DOMAIN = 'cdn.example.test';
  const cdnUrl = await getPublicUrl('avatars/user-1/photo.jpg');
  assert.equal(cdnUrl, 'https://cdn.example.test/avatars/user-1/photo.jpg');

  delete process.env.CLOUDFRONT_DOMAIN;
});

test('PUT and DELETE /api/v1/users/me/avatar require authentication', async () => {
  await request(app).put('/api/v1/users/me/avatar').expect(401);
  await request(app).delete('/api/v1/users/me/avatar').expect(401);
});

test('admin seed script is idempotent and creates or promotes admin safely', async () => {
  let createdUserData = null;
  let savedAdmin = false;

  // 1. Initial run: admin does not exist yet -> creates new admin
  User.findOne = async () => null;
  User.create = async (data) => {
    createdUserData = data;
    return { ...data, _id: 'admin-seed-id-1' };
  };

  const result1 = await seedAdmin({
    email: 'new.admin@example.test',
    password: 'SecureAdminPass123!',
    confirm: true,
  });

  assert.equal(result1.created, true);
  assert.equal(createdUserData.role, 'admin');
  assert.equal(createdUserData.emailVerified, true);
  assert.equal(createdUserData.email, 'new.admin@example.test');
  assert.equal(createdUserData.password, 'SecureAdminPass123!');

  // 2. Second run: admin already exists -> idempotent skip
  User.findOne = async () => ({
    _id: 'admin-seed-id-1',
    email: 'new.admin@example.test',
    role: 'admin',
    emailVerified: true,
  });

  const result2 = await seedAdmin({
    email: 'new.admin@example.test',
    password: 'SecureAdminPass123!',
    confirm: true,
  });

  assert.equal(result2.created, false);
  assert.equal(result2.user.role, 'admin');

  // 3. Existing customer user exists with that email -> promotes to admin
  const customerUser = {
    _id: 'existing-cust-id',
    email: 'existing.cust@example.test',
    role: 'user',
    emailVerified: false,
    save: async () => {
      savedAdmin = true;
    },
  };
  User.findOne = async () => customerUser;

  const result3 = await seedAdmin({
    email: 'existing.cust@example.test',
    password: 'SecureAdminPass123!',
    confirm: true,
  });

  assert.equal(result3.created, false);
  assert.equal(result3.updated, true);
  assert.equal(customerUser.role, 'admin');
  assert.equal(customerUser.emailVerified, true);
  assert.equal(savedAdmin, true);
});

test('seedAdmin dry-run defaults: reports what it WOULD do without writing to MongoDB', async () => {
  let created = false;
  let saved = false;

  User.create = async () => {
    created = true;
    return {};
  };

  // 1. Dry run when no user exists -> reports would create without calling User.create
  User.findOne = async () => null;
  const dryCreate = await seedAdmin({
    email: 'dry.create@example.test',
    password: 'ValidSeedPassword123!',
    // confirm is omitted -> defaults to dry run
  });
  assert.equal(dryCreate.dryRun, true);
  assert.equal(dryCreate.action, 'create');
  assert.equal(dryCreate.created, false);
  assert.equal(created, false, 'User.create must not be called during dry run');

  // 2. Dry run when customer exists -> reports would promote without calling user.save
  const existingCustomer = {
    _id: 'cust-dry-1',
    email: 'dry.promote@example.test',
    role: 'user',
    save: async () => {
      saved = true;
    },
  };
  User.findOne = async () => existingCustomer;
  const dryPromote = await seedAdmin({
    email: 'dry.promote@example.test',
    // confirm omitted
  });
  assert.equal(dryPromote.dryRun, true);
  assert.equal(dryPromote.action, 'promote');
  assert.equal(dryPromote.updated, false);
  assert.equal(saved, false, 'user.save must not be called during dry run');
  assert.equal(existingCustomer.role, 'user', 'Role must remain unchanged in dry run');

  // 3. Dry run when admin already exists -> reports would change nothing
  const existingAdmin = {
    _id: 'admin-dry-1',
    email: 'dry.admin@example.test',
    role: 'admin',
  };
  User.findOne = async () => existingAdmin;
  const dryNone = await seedAdmin({
    email: 'dry.admin@example.test',
  });
  assert.equal(dryNone.dryRun, true);
  assert.equal(dryNone.action, 'none');
  assert.equal(dryNone.created, false);
});

test('seedAdmin refuses to create new admin if ADMIN_SEED_PASSWORD is missing or weak (< 12 chars)', async () => {
  User.findOne = async () => null;

  const originalEnvPass = process.env.ADMIN_SEED_PASSWORD;
  delete process.env.ADMIN_SEED_PASSWORD;

  try {
    // 1. Missing password
    await assert.rejects(
      () =>
        seedAdmin({
          email: 'new.admin@example.test',
          password: '',
        }),
      /ADMIN_SEED_PASSWORD is required to create a new admin user/,
    );

    // 2. Weak password (< 12 characters)
    await assert.rejects(
      () =>
        seedAdmin({
          email: 'new.admin@example.test',
          password: 'Short123!', // 9 characters
        }),
      /ADMIN_SEED_PASSWORD must be at least 12 characters long/,
    );

    // 3. Exactly 11 characters -> still rejected
    await assert.rejects(
      () =>
        seedAdmin({
          email: 'new.admin@example.test',
          password: 'ElevenChars', // 11 characters
        }),
      /ADMIN_SEED_PASSWORD must be at least 12 characters long/,
    );
  } finally {
    if (originalEnvPass) {
      process.env.ADMIN_SEED_PASSWORD = originalEnvPass;
    }
  }
});

test('seedAdmin promoting existing user never touches password and requires no seed password', async () => {
  const originalUserPasswordHash = '$2b$12$OriginalExistingCustomerPasswordHash12345';
  let saved = false;

  const existingCustomer = {
    _id: 'cust-to-promote-123',
    email: 'customer@example.test',
    password: originalUserPasswordHash,
    role: 'user',
    emailVerified: false,
    save: async () => {
      saved = true;
    },
  };

  User.findOne = async () => existingCustomer;

  // Promoting without passing any password option or env password
  const originalEnvPass = process.env.ADMIN_SEED_PASSWORD;
  delete process.env.ADMIN_SEED_PASSWORD;

  try {
    const result = await seedAdmin({
      email: 'customer@example.test',
      confirm: true,
    });

    assert.equal(result.dryRun, false);
    assert.equal(result.created, false);
    assert.equal(result.updated, true);
    assert.equal(existingCustomer.role, 'admin');
    assert.equal(existingCustomer.emailVerified, true);
    assert.equal(saved, true);
    // Crucial security assertion: existing password was never modified or cleared
    assert.equal(existingCustomer.password, originalUserPasswordHash);
  } finally {
    if (originalEnvPass) {
      process.env.ADMIN_SEED_PASSWORD = originalEnvPass;
    }
  }
});

test('PATCH /api/v1/users/me rejects avatarKey (moved to dedicated avatar endpoints)', async () => {
  const currentUserId = 'user-avatar-owner-1';
  const testUser = {
    _id: currentUserId,
    id: currentUserId,
    role: 'user',
    blocked: false,
    isDeleted: false,
  };

  User.findOne = async () => testUser;
  const accessToken = createAccessToken(testUser);

  const response = await request(app)
    .patch('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ avatarKey: 'avatars/user-avatar-owner-1/some-key.webp' })
    .expect(400);

  assert.equal(response.body.code, 'VALIDATION_ERROR');
});

test('PUT and DELETE /api/v1/users/me/avatar updates avatar, deletes old S3 avatar, and clears avatar', async () => {
  const currentUserId = 'user-avatar-owner-2';
  const testUser = {
    _id: currentUserId,
    id: currentUserId,
    role: 'user',
    blocked: false,
    isDeleted: false,
    avatarKey: `avatars/${currentUserId}/11111111-1111-1111-1111-111111111111.webp`,
    save: async function () {
      return this;
    },
  };

  User.findOne = async () => testUser;
  User.findById = async () => testUser;
  User.findOneAndUpdate = async (_filter, update) => {
    Object.assign(testUser, update.$set);
    return testUser;
  };

  const accessToken = createAccessToken(testUser);
  const deletedKeys = [];
  const uploadedObjects = new Map();
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, command.input);
      return {};
    }
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const avatarBuffer = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: { r: 120, g: 150, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();

    // 1. PUT avatar replaces old avatar, returns 200, cleans up previous S3 file
    const uploadRes = await request(app)
      .put('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('avatar', avatarBuffer, 'avatar.jpg')
      .expect(200);

    assert.equal(uploadRes.body.success, true);
    assert.match(
      uploadRes.body.data.user.avatarKey,
      new RegExp(`^avatars/${currentUserId}/[0-9a-f-]{36}\\.webp$`),
    );
    assert.ok(uploadRes.body.data.avatarUrl);
    assert.equal(
      deletedKeys.includes(`avatars/${currentUserId}/11111111-1111-1111-1111-111111111111.webp`),
      true,
    );

    const newKey = uploadRes.body.data.user.avatarKey;
    assert.ok(uploadedObjects.has(newKey));

    // 2. DELETE avatar removes newly uploaded avatar from S3 and clears user.avatarKey
    const deleteRes = await request(app)
      .delete('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    assert.equal(deleteRes.body.success, true);
    assert.equal(deleteRes.body.data.user.avatarKey, null);
    assert.ok(deletedKeys.includes(newKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});
