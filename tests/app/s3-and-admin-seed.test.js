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

test('POST /api/v1/uploads/avatar requires authentication', async () => {
  await request(app)
    .post('/api/v1/uploads/avatar')
    .send({ fileType: 'image/png', fileSize: 50000 })
    .expect(401);
});

test('POST /api/v1/uploads/avatar validates payload and generates presigned URL', async () => {
  const testUser = {
    _id: 'user-upload-123',
    id: 'user-upload-123',
    role: 'user',
    blocked: false,
    isDeleted: false,
  };

  User.findOne = async () => testUser;
  const accessToken = createAccessToken(testUser);

  // Validation failure: unsupported file type
  const badTypeResponse = await request(app)
    .post('/api/v1/uploads/avatar')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ fileType: 'image/gif', fileSize: 50000 })
    .expect(400);

  assert.equal(badTypeResponse.body.code, 'VALIDATION_ERROR');

  // Validation failure: file size too large (> 5 MB)
  const tooLargeResponse = await request(app)
    .post('/api/v1/uploads/avatar')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ fileType: 'image/jpeg', fileSize: 10 * 1024 * 1024 })
    .expect(400);

  assert.equal(tooLargeResponse.body.code, 'VALIDATION_ERROR');

  // Success case
  const successResponse = await request(app)
    .post('/api/v1/uploads/avatar')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ fileType: 'image/webp', fileSize: 150000 })
    .expect(200);

  assert.equal(successResponse.body.success, true);
  assert.equal(typeof successResponse.body.data.uploadUrl, 'string');
  assert.match(
    successResponse.body.data.key,
    /^avatars\/user-upload-123\/[0-9a-f-]{36}\.webp$/,
  );
  assert.equal(successResponse.body.data.expiresIn, 900);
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
  });

  assert.equal(result3.created, false);
  assert.equal(result3.updated, true);
  assert.equal(customerUser.role, 'admin');
  assert.equal(customerUser.emailVerified, true);
  assert.equal(savedAdmin, true);
});

test('PATCH /api/v1/users/me enforces avatar ownership and deletes old avatar on replace or removal', async () => {
  const currentUserId = 'user-avatar-owner-1';
  const testUser = {
    _id: currentUserId,
    id: currentUserId,
    role: 'user',
    blocked: false,
    isDeleted: false,
    avatarKey: `avatars/${currentUserId}/11111111-1111-1111-1111-111111111111.png`,
  };

  User.findOne = async () => testUser;
  User.findOneAndUpdate = async (_filter, update) => {
    Object.assign(testUser, update.$set);
    return testUser;
  };

  const accessToken = createAccessToken(testUser);

  // 1. Rejects avatar key belonging to another user
  const otherUserKeyResponse = await request(app)
    .patch('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ avatarKey: 'avatars/other-user-999/22222222-2222-2222-2222-222222222222.png' })
    .expect(400);

  assert.equal(otherUserKeyResponse.body.code, 'INVALID_AVATAR_KEY');

  // 2. Rejects avatar key with non-allowed extension or invalid format
  const badExtensionResponse = await request(app)
    .patch('/api/v1/users/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ avatarKey: `avatars/${currentUserId}/22222222-2222-2222-2222-222222222222.gif` })
    .expect(400);

  assert.equal(badExtensionResponse.body.code, 'INVALID_AVATAR_KEY');

  // Track S3 deletions
  const deletedKeys = [];
  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    if (command?.input?.Key) {
      deletedKeys.push(command.input.Key);
    }
    return {};
  };

  try {
    // 3. Replaces avatar with valid key -> old avatar is deleted from S3
    const newAvatarKey = `avatars/${currentUserId}/22222222-2222-2222-2222-222222222222.webp`;
    const replaceResponse = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ avatarKey: newAvatarKey })
      .expect(200);

    assert.equal(replaceResponse.body.data.user.avatarKey, newAvatarKey);
    assert.deepEqual(deletedKeys, [`avatars/${currentUserId}/11111111-1111-1111-1111-111111111111.png`]);

    // 4. Removes avatar by setting avatarKey: null -> previous avatar is deleted from S3
    const removeResponse = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ avatarKey: null })
      .expect(200);

    assert.equal(removeResponse.body.data.user.avatarKey, null);
    assert.deepEqual(deletedKeys, [
      `avatars/${currentUserId}/11111111-1111-1111-1111-111111111111.png`,
      newAvatarKey,
    ]);
  } finally {
    s3Client.send = originalS3Send;
  }
});

