import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';
import sharp from 'sharp';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars-long';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-chars-long';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.IMAGE_PROCESSING_RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.UPLOAD_RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY_ID = 'test-access-key';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.AWS_PUBLIC_BUCKET = 'test-public-bucket';
process.env.AWS_PRIVATE_BUCKET = 'test-private-bucket';

const { default: app } = await import('../../src/app/app.js');
const { default: s3Client } = await import('../../src/config/s3.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');

const originalProcessedImageFindOneAndUpdate = ProcessedImage.findOneAndUpdate;
ProcessedImage.findOneAndUpdate = async () => ({});

test.after(() => {
  ProcessedImage.findOneAndUpdate = originalProcessedImageFindOneAndUpdate;
});
const {
  deriveProductImageVariants,
  PROCESSED_PRODUCT_IMAGE_REGEX,
  STAGING_PRODUCT_IMAGE_REGEX,
} = await import('../../src/utils/product-image-helper.js');
const {
  processStagedProductImage,
  resetActiveProcessingCount,
  MAX_CONCURRENT_PROCESSING,
  SHARP_INPUT_PIXEL_LIMIT,
} = await import('../../src/services/image-processing-service.js');

const adminId = '507f191e810c19729de860ea';
const customerId = '507f191e810c19729de860eb';

const adminUser = {
  _id: adminId,
  id: adminId,
  role: 'admin',
  blocked: false,
  isDeleted: false,
};

const customerUser = {
  _id: customerId,
  id: customerId,
  role: 'user',
  blocked: false,
  isDeleted: false,
};

const adminToken = createAccessToken(adminUser);
const customerToken = createAccessToken(customerUser);

// 1. Key derivation helper unit tests
test('deriveProductImageVariants correctly derives thumb and medium keys from valid large key', () => {
  const largeKey = 'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-large.webp';
  const derived = deriveProductImageVariants(largeKey);

  assert.deepEqual(derived, {
    thumb: 'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-thumb.webp',
    medium: 'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-medium.webp',
    large: largeKey,
  });
});

test('deriveProductImageVariants rejects malformed, invalid, or non-processed keys', () => {
  const invalidKeys = [
    null,
    undefined,
    12345,
    '',
    '   ',
    'products/shirt-large.webp',
    'products/prod-img-12345-large.webp',
    'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a.webp',
    'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-thumb.webp',
    'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-medium.webp',
    'products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-large.jpg',
    '../products/prod-img-b0a649fb-e14b-486a-aa84-b049d5a8286a-large.webp',
  ];

  for (const badKey of invalidKeys) {
    assert.throws(
      () => deriveProductImageVariants(badKey),
      (err) => err.statusCode === 400 && err.code === 'INVALID_IMAGE_KEY_FORMAT',
    );
  }
});

// 2. Route security and permissions
test('Admin upload endpoints enforce authentication and admin-only authorization', async () => {
  User.findOne = async () => customerUser;

  // Unauthenticated
  await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .send({ fileType: 'image/jpeg', fileSize: 1024 })
    .expect(401);

  await request(app)
    .post('/api/v1/admin/uploads/process-product-image')
    .send({
      stagingKey: `products/incoming/${adminId}/b0a649fb-e14b-486a-aa84-b049d5a8286a.jpg`,
    })
    .expect(401);

  // Authenticated as non-admin customer -> 403 Forbidden
  await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ fileType: 'image/jpeg', fileSize: 1024 })
    .expect(403);

  await request(app)
    .post('/api/v1/admin/uploads/process-product-image')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({
      stagingKey: `products/incoming/${adminId}/b0a649fb-e14b-486a-aa84-b049d5a8286a.jpg`,
    })
    .expect(403);
});

// 3. Presigned upload request validation
test('POST /api/v1/admin/uploads/product-image validates fileType, size, and returns deterministic staging key', async () => {
  User.findOne = async () => adminUser;

  // Reject unsupported mime type (e.g., gif, svg)
  const badTypeRes = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ fileType: 'image/gif', fileSize: 1024 })
    .expect(400);

  assert.equal(badTypeRes.body.code, 'VALIDATION_ERROR');

  // Reject over 5 MB
  const tooLargeRes = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ fileType: 'image/jpeg', fileSize: 6 * 1024 * 1024 })
    .expect(400);

  assert.equal(tooLargeRes.body.code, 'VALIDATION_ERROR');

  // Success case
  const successRes = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ fileType: 'image/jpeg', fileSize: 1024 * 500 })
    .expect(200);

  assert.equal(successRes.body.success, true);
  assert.match(
    successRes.body.data.key,
    new RegExp(`^products/incoming/${adminId}/[0-9a-f-]{36}\\.jpg$`),
  );
  assert.equal(typeof successRes.body.data.uploadUrl, 'string');
});

// 4. Real Sharp processing: standard image with 3 variants, deterministic keys, and EXIF stripping
test('Process real image: creates 3 WebP variants, strips EXIF, returns dimensions, and deletes staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  // Create real test image (800x1067 portrait ~ 3:4) with embedded EXIF
  const originalBuffer = await sharp({
    create: {
      width: 800,
      height: 1067,
      channels: 3,
      background: { r: 100, g: 150, b: 200 },
    },
  })
    .withExif({
      IFD0: {
        Artist: 'Test Photographer',
        Make: 'AntigravityCamera',
      },
    })
    .jpeg()
    .toBuffer();

  const stagedUuid = 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.jpg`;

  const uploadedObjects = new Map();
  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;

    if (cmdName === 'HeadObjectCommand') {
      if (command.input.Key === stagingKey) {
        return { ContentLength: originalBuffer.length };
      }
      const err = new Error('Not Found');
      err.name = 'NotFound';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }

    if (cmdName === 'GetObjectCommand') {
      if (command.input.Key === stagingKey) {
        return { Body: originalBuffer };
      }
      const err = new Error('Not Found');
      err.name = 'NotFound';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }

    if (cmdName === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, {
        body: command.input.Body,
        contentType: command.input.ContentType,
      });
      return {};
    }

    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }

    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(200);

    assert.equal(res.body.success, true);
    assert.equal(res.body.data.baseKey, `products/prod-img-${stagedUuid}`);
    assert.equal(
      res.body.data.keys.large,
      `products/prod-img-${stagedUuid}-large.webp`,
    );
    assert.equal(
      res.body.data.keys.medium,
      `products/prod-img-${stagedUuid}-medium.webp`,
    );
    assert.equal(
      res.body.data.keys.thumb,
      `products/prod-img-${stagedUuid}-thumb.webp`,
    );

    // Returned dimensions of large image
    assert.equal(res.body.data.dimensions.width, 800);
    assert.equal(res.body.data.dimensions.height, 1067);
    assert.equal(res.body.data.warning, null);

    // Verify all 3 variants were uploaded to S3 in WebP format
    assert.equal(uploadedObjects.size, 3);
    const largeObj = uploadedObjects.get(`products/prod-img-${stagedUuid}-large.webp`);
    assert.ok(largeObj);
    assert.equal(largeObj.contentType, 'image/webp');

    // Verify EXIF was stripped from the large WebP output
    const largeMeta = await sharp(largeObj.body).metadata();
    assert.equal(largeMeta.format, 'webp');
    assert.equal(largeMeta.exif, undefined);

    // Verify thumb and medium sizes
    const thumbObj = uploadedObjects.get(`products/prod-img-${stagedUuid}-thumb.webp`);
    const thumbMeta = await sharp(thumbObj.body).metadata();
    assert.equal(thumbMeta.width, 320);

    const medObj = uploadedObjects.get(`products/prod-img-${stagedUuid}-medium.webp`);
    const medMeta = await sharp(medObj.body).metadata();
    assert.equal(medMeta.width, 640);

    // Verify staged original was deleted after upload
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 5. Aspect ratio warning when far from 3:4 portrait
test('Process square image: succeeds and returns non-null warning when aspect ratio deviates from 3:4', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const squareBuffer = await sharp({
    create: {
      width: 800,
      height: 800,
      channels: 3,
      background: { r: 50, g: 200, b: 50 },
    },
  })
    .png()
    .toBuffer();

  const stagedUuid = 'c1c2c3c4-d5d6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.png`;

  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: squareBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: squareBuffer };
    if (cmdName === 'PutObjectCommand') return {};
    if (cmdName === 'DeleteObjectCommand') return {};
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(typeof res.body.data.warning === 'string');
    assert.match(res.body.data.warning, /aspect ratio/i);
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 6. Fake image (plain text renamed to .jpg)
test('Process fake image (text renamed to .jpg): rejects with 400 and deletes staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const fakeBuffer = Buffer.from('This is a text file, not a real JPEG image!');
  const stagedUuid = 'f1f2f3f4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.jpg`;

  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: fakeBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: fakeBuffer };
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(400);

    assert.equal(res.body.code, 'INVALID_IMAGE_CONTENT');
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 7. SVG image rejection
test('Process SVG image: rejects with 400 and deletes staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const svgBuffer = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="red"/></svg>',
  );
  const stagedUuid = 'e1e2e3e4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.webp`;

  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: svgBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: svgBuffer };
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(400);

    assert.equal(res.body.code, 'INVALID_IMAGE_CONTENT');
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 8. Oversized dimensions (> 5000px)
test('Process oversized dimensions (>5000px): rejects with 400 and deletes staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const oversizedBuffer = await sharp({
    create: {
      width: 5001,
      height: 600,
      channels: 3,
      background: { r: 10, g: 10, b: 10 },
    },
  })
    .png()
    .toBuffer();

  const stagedUuid = 'd1d2d3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.png`;

  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: oversizedBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: oversizedBuffer };
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(400);

    assert.equal(res.body.code, 'IMAGE_DIMENSIONS_EXCEEDED');
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 9. Narrow image (< 600px width)
test('Process narrow image (<600px width): rejects with 400 and deletes staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const narrowBuffer = await sharp({
    create: {
      width: 500,
      height: 700,
      channels: 3,
      background: { r: 10, g: 10, b: 10 },
    },
  })
    .png()
    .toBuffer();

  const stagedUuid = 'b1b2b3b4-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.png`;

  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: narrowBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: narrowBuffer };
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(400);

    assert.equal(res.body.code, 'IMAGE_TOO_SMALL');
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 10. Staged object size check before download (> 5 MB)
test('Head request on staged object over 5 MB: does not download, deletes from S3, and returns 400', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const stagedUuid = '91929394-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.jpg`;

  let getObjectCalled = false;
  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') {
      return { ContentLength: 5.5 * 1024 * 1024 }; // 5.5 MB
    }
    if (cmdName === 'GetObjectCommand') {
      getObjectCalled = true;
      return {};
    }
    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(400);

    assert.equal(res.body.code, 'FILE_TOO_LARGE');
    assert.equal(getObjectCalled, false, 'Should not download file when size > 5 MB');
    assert.ok(deletedKeys.includes(stagingKey));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 11. Partial-failure cleanup (written variants deleted, staged file preserved)
test('Partial-failure midway during upload deletes already written variants and keeps staged file', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const validBuffer = await sharp({
    create: {
      width: 800,
      height: 1067,
      channels: 3,
      background: { r: 80, g: 80, b: 80 },
    },
  })
    .jpeg()
    .toBuffer();

  const stagedUuid = '81828384-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.jpg`;

  let putCallCount = 0;
  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: validBuffer.length };
    if (cmdName === 'GetObjectCommand') return { Body: validBuffer };

    if (cmdName === 'PutObjectCommand') {
      putCallCount += 1;
      // Fail on the 3rd upload (large variant)
      if (putCallCount === 3) {
        throw new Error('Simulated S3 network disconnect during large upload');
      }
      return {};
    }

    if (cmdName === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
      return {};
    }

    return {};
  };

  try {
    await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(500);

    // Staging file must NOT be deleted
    assert.equal(
      deletedKeys.includes(stagingKey),
      false,
      'Staging key should NOT be deleted on upload failure',
    );

    // The first two variants written before failure MUST be cleaned up
    assert.ok(
      deletedKeys.includes(`products/prod-img-${stagedUuid}-thumb.webp`),
      'Thumb variant should be cleaned up on failure',
    );
    assert.ok(
      deletedKeys.includes(`products/prod-img-${stagedUuid}-medium.webp`),
      'Medium variant should be cleaned up on failure',
    );
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 12. Double-process request (404 Not Found)
test('Double-process request for already processed/deleted staged file returns 404', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  const stagedUuid = '71727374-e5f6-7a8b-9c0d-1e2f3a4b5c6d';
  const stagingKey = `products/incoming/${adminId}/${stagedUuid}.jpg`;

  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    if (command.constructor.name === 'HeadObjectCommand') {
      const err = new Error('Not Found');
      err.name = 'NotFound';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey })
      .expect(404);

    assert.equal(res.body.code, 'STAGED_IMAGE_NOT_FOUND');
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 13. Concurrency limit (at most 2 images processing at same time -> 3rd rejected with 429)
test('Concurrency limit: rejects with 429 when 2 images are already processing', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  // Create a deferred promise to hold the first 2 operations in flight
  let releaseHold;
  const holdPromise = new Promise((resolve) => {
    releaseHold = resolve;
  });

  const validBuffer = await sharp({
    create: {
      width: 800,
      height: 1067,
      channels: 3,
      background: { r: 50, g: 50, b: 50 },
    },
  })
    .jpeg()
    .toBuffer();

  let inFlightGetCount = 0;
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    const cmdName = command.constructor.name;
    if (cmdName === 'HeadObjectCommand') return { ContentLength: validBuffer.length };
    if (cmdName === 'GetObjectCommand') {
      inFlightGetCount += 1;
      await holdPromise; // hold processing until released
      return { Body: validBuffer };
    }
    if (cmdName === 'PutObjectCommand') return {};
    if (cmdName === 'DeleteObjectCommand') return {};
    return {};
  };

  try {
    const key1 = `products/incoming/${adminId}/11111111-1111-1111-1111-111111111111.jpg`;
    const key2 = `products/incoming/${adminId}/22222222-2222-2222-2222-222222222222.jpg`;
    const key3 = `products/incoming/${adminId}/33333333-3333-3333-3333-333333333333.jpg`;

    // Start 1st and 2nd processing tasks in background (calling .then dispatches the request)
    const task1Promise = request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey: key1 })
      .then((res) => res);

    const task2Promise = request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey: key2 })
      .then((res) => res);

    // Wait until both task 1 and task 2 are actively holding S3 download
    while (inFlightGetCount < 2) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    // 3rd concurrent request should immediately be rejected with 429
    const res3 = await request(app)
      .post('/api/v1/admin/uploads/process-product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stagingKey: key3 })
      .expect(429);

    assert.equal(res3.body.code, 'PROCESSING_CONCURRENCY_LIMIT');

    // Unblock the first 2 tasks and wait for them to finish
    releaseHold();
    const [res1, res2] = await Promise.all([task1Promise, task2Promise]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
  } finally {
    releaseHold?.();
    s3Client.send = originalS3Send;
    resetActiveProcessingCount();
  }
});
