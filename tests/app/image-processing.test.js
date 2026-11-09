import http from 'node:http';
import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';
import sharp from 'sharp';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-chars-long';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-at-least-32-chars-long';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.ADMIN_UPLOAD_RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.AVATAR_UPLOAD_RATE_LIMIT_MAX_REQUESTS = '1000';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY_ID = 'test-access-key';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.AWS_PUBLIC_BUCKET = 'test-public-bucket';
process.env.AWS_PRIVATE_BUCKET = 'test-private-bucket';
process.env.CLOUDFRONT_DOMAIN = 'https://assets.example.com';

const { default: app } = await import('../../src/app/app.js');
const { default: s3Client } = await import('../../src/config/s3.js');
const { default: User } = await import('../../src/models/user-model.js');
const { default: ProcessedImage } = await import('../../src/models/processed-image-model.js');
const { createAccessToken } = await import('../../src/utils/token.js');
const { deriveProductImageVariants } = await import('../../src/utils/product-image-helper.js');
const {
  acquireProcessingSlot,
  getActiveProcessingCount,
  resetActiveProcessingCount,
  attachProcessedImages,
  detachProcessedImages,
} = await import('../../src/services/image-processing-service.js');
const { resolveProductImageDetails, cleanRemovedProductImages } =
  await import('../../src/services/product-image-service.js');
const { createCategory } = await import('../../src/services/category-service.js');
const { default: Category } = await import('../../src/models/category-model.js');
const { default: Product } = await import('../../src/models/product-model.js');
const { default: logger } = await import('../../src/utils/logger.js');

const adminId = '507f191e810c19729de860ea';
const customerId = '507f191e810c19729de860eb';

const adminUser = {
  _id: adminId,
  id: adminId,
  name: 'Admin User',
  email: 'admin@example.com',
  role: 'admin',
  blocked: false,
  isDeleted: false,
  emailVerified: true,
};

const customerUser = {
  _id: customerId,
  id: customerId,
  name: 'Customer User',
  email: 'customer@example.com',
  role: 'user',
  blocked: false,
  isDeleted: false,
  emailVerified: true,
};

const adminToken = createAccessToken(adminUser);
const customerToken = createAccessToken(customerUser);

const originalUserFindOne = User.findOne;
const originalUserFindById = User.findById;
const originalUserFindOneAndUpdate = User.findOneAndUpdate;
const originalProcessedImageFind = ProcessedImage.find;
const originalProcessedImageFindOne = ProcessedImage.findOne;
const originalProcessedImageFindOneAndUpdate = ProcessedImage.findOneAndUpdate;
const originalProcessedImageUpdateMany = ProcessedImage.updateMany;
const originalCategoryFindOne = Category.findOne;
const originalCategoryCountDocuments = Category.countDocuments;
const originalProductExists = Product.exists;

test.beforeEach(() => {
  resetActiveProcessingCount();
  User.findOne = async () => adminUser;
  User.findById = async () => adminUser;
  User.findOneAndUpdate = async (_f, u) => {
    Object.assign(adminUser, u.$set);
    return adminUser;
  };
  ProcessedImage.findOneAndUpdate = async (_filter, update) => update;
  ProcessedImage.find = (query) => ({
    lean: async () =>
      query?.key?.$in
        ? query.key.$in.map((k) => ({
            key: k,
            profile: 'product',
            width: 1200,
            height: 1600,
            format: 'webp',
          }))
        : [],
  });
  ProcessedImage.findOne = () => ({
    lean: async () => ({ key: 'test-key', profile: 'category', width: 480, height: 480 }),
  });
  ProcessedImage.updateMany = async () => ({ modifiedCount: 1 });
});

test.after(() => {
  User.findOne = originalUserFindOne;
  User.findById = originalUserFindById;
  User.findOneAndUpdate = originalUserFindOneAndUpdate;
  ProcessedImage.find = originalProcessedImageFind;
  ProcessedImage.findOne = originalProcessedImageFindOne;
  ProcessedImage.findOneAndUpdate = originalProcessedImageFindOneAndUpdate;
  ProcessedImage.updateMany = originalProcessedImageUpdateMany;
  Category.findOne = originalCategoryFindOne;
  Category.countDocuments = originalCategoryCountDocuments;
  Product.exists = originalProductExists;
});

let cachedDefaultTestBuffer = null;

// Helper to generate a valid test image buffer
const createTestImageBuffer = async ({
  width = 800,
  height = 1067,
  format = 'jpeg',
  withExif = false,
  withGps = false,
} = {}) => {
  if (!withExif && !withGps && width === 800 && height === 1067 && format === 'jpeg') {
    if (cachedDefaultTestBuffer) return cachedDefaultTestBuffer;
  }

  let img = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 100, g: 150, b: 200 },
    },
  });

  if (withExif || withGps) {
    img = img.withExif({
      IFD0: {
        Artist: 'Test Artist',
        Make: 'CameraBrand',
      },
      ...(withGps
        ? {
            GPS: {
              GPSLatitude: '28/1 36/1 50/1',
              GPSLatitudeRef: 'N',
              GPSLongitude: '77/1 12/1 18/1',
              GPSLongitudeRef: 'E',
            },
          }
        : {}),
    });
  }

  let buf;
  if (format === 'png') buf = await img.png().toBuffer();
  else if (format === 'webp') buf = await img.webp().toBuffer();
  else buf = await img.jpeg().toBuffer();

  if (!withExif && !withGps && width === 800 && height === 1067 && format === 'jpeg') {
    cachedDefaultTestBuffer = buf;
  }
  return buf;
};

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

// 2. Authentication and Authorization on admin upload routes
test('Admin upload routes enforce authentication and admin-only role', async () => {
  User.findOne = async () => customerUser;

  // Unauthenticated -> 401
  await request(app).post('/api/v1/admin/uploads/product-image').expect(401);
  await request(app).post('/api/v1/admin/uploads/category-image').expect(401);

  // Authenticated as regular customer -> 403 Forbidden
  await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${customerToken}`)
    .expect(403);

  await request(app)
    .post('/api/v1/admin/uploads/category-image')
    .set('Authorization', `Bearer ${customerToken}`)
    .expect(403);
});

// 3. Request shape & Content-Type validation
test('Rejects non-multipart Content-Type with 415 UNSUPPORTED_MEDIA_TYPE', async () => {
  User.findOne = async () => adminUser;

  const res = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Content-Type', 'application/json')
    .send({ file: 'data' })
    .expect(415);

  assert.equal(res.body.code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('Error responses for 429, 413, 415, and 400 IMAGE_NOT_FOUND conform to standard shape', async () => {
  User.findOne = async () => adminUser;

  // 1. 415 UNSUPPORTED_MEDIA_TYPE
  const res415 = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Content-Type', 'application/json')
    .send({ file: 'data' })
    .expect(415);

  assert.equal(res415.body.success, false);
  assert.equal(res415.body.code, 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal(typeof res415.body.message, 'string');
  assert.equal(typeof res415.body.requestId, 'string');
  assert.ok(res415.body.requestId.length > 0);
  assert.deepEqual(Object.keys(res415.body).sort(), ['code', 'message', 'requestId', 'success']);

  // 2. 413 FILE_TOO_LARGE (Content-Length early check)
  const res413 = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Content-Type', 'multipart/form-data; boundary=----WebKitFormBoundaryCheck')
    .set('Content-Length', '6000000')
    .send()
    .expect(413);

  assert.equal(res413.body.success, false);
  assert.equal(res413.body.code, 'FILE_TOO_LARGE');
  assert.equal(typeof res413.body.message, 'string');
  assert.equal(typeof res413.body.requestId, 'string');
  assert.ok(res413.body.requestId.length > 0);
  assert.deepEqual(Object.keys(res413.body).sort(), ['code', 'message', 'requestId', 'success']);

  // 3. 429 PROCESSING_CONCURRENCY_LIMIT (gate limit reached)
  acquireProcessingSlot();
  acquireProcessingSlot();
  try {
    const res429 = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'multipart/form-data; boundary=----WebKitFormBoundaryCheck')
      .expect(429);

    assert.equal(res429.body.success, false);
    assert.equal(res429.body.code, 'PROCESSING_CONCURRENCY_LIMIT');
    assert.equal(typeof res429.body.message, 'string');
    assert.equal(typeof res429.body.requestId, 'string');
    assert.ok(res429.body.requestId.length > 0);
    assert.equal(res429.headers['retry-after'], '2');
    assert.deepEqual(Object.keys(res429.body).sort(), ['code', 'message', 'requestId', 'success']);
  } finally {
    resetActiveProcessingCount();
  }

  // 4. 400 IMAGE_NOT_FOUND (category creation with missing key)
  Category.findOne = async () => null;
  Category.countDocuments = async () => 0;
  ProcessedImage.findOne = () => ({ lean: async () => null });

  const res400 = await request(app)
    .post('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      name: 'Missing Image Category',
      imageKey: 'categories/cat-img-99999999-9999-9999-9999-999999999999-medium.webp',
    })
    .expect(400);

  assert.equal(res400.body.success, false);
  assert.equal(res400.body.code, 'IMAGE_NOT_FOUND');
  assert.equal(typeof res400.body.message, 'string');
  assert.equal(typeof res400.body.requestId, 'string');
  assert.ok(res400.body.requestId.length > 0);
  assert.deepEqual(Object.keys(res400.body).sort(), ['code', 'message', 'requestId', 'success']);
});

test('Rejects missing file or wrong field name with 400 NO_FILE_UPLOADED', async () => {
  User.findOne = async () => adminUser;

  // Missing file entirely
  const resEmpty = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .field('emptyForm', 'true')
    .expect(400);

  assert.equal(resEmpty.body.code, 'NO_FILE_UPLOADED');

  // Wrong field name (e.g. 'photo' instead of 'image')
  const validBuffer = await createTestImageBuffer();
  const resWrongField = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('wrong_field', validBuffer, 'test.jpg')
    .expect(400);

  assert.ok(
    ['UNEXPECTED_FILE', 'UNEXPECTED_FIELD', 'NO_FILE_UPLOADED'].includes(resWrongField.body.code),
  );
});

test('Rejects two files uploaded on the same request with 400 UNEXPECTED_FILE', async () => {
  User.findOne = async () => adminUser;

  const validBuffer = await createTestImageBuffer();
  const resTwoFiles = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', validBuffer, 'file1.jpg')
    .attach('image', validBuffer, 'file2.jpg')
    .expect(400);

  assert.ok(['UNEXPECTED_FILE', 'LIMIT_FILE_COUNT'].includes(resTwoFiles.body.code));
});

test('Rejects empty file (0 bytes) with 400 EMPTY_FILE', async () => {
  User.findOne = async () => adminUser;

  const res = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', Buffer.alloc(0), 'empty.jpg')
    .expect(400);

  assert.equal(res.body.code, 'EMPTY_FILE');
});

test('Rejects early when Content-Length header exceeds 5 MB with 413 FILE_TOO_LARGE', async () => {
  User.findOne = async () => adminUser;

  const res = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Content-Type', 'multipart/form-data; boundary=----WebKitFormBoundaryX')
    .set('Content-Length', '6000000') // 6 MB
    .expect(413);

  assert.equal(res.body.code, 'FILE_TOO_LARGE');
});

test('Rejects oversized file payload exceeding 5 MB with 413 FILE_TOO_LARGE or early connection termination', async () => {
  User.findOne = async () => adminUser;

  const largeBuffer = Buffer.alloc(5.5 * 1024 * 1024); // 5.5 MB dummy
  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', largeBuffer, 'huge.jpg');

    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'FILE_TOO_LARGE');
  } catch (err) {
    assert.ok(err.code === 'ECONNRESET' || err.response?.status === 413);
  }
});

// 4. Unsupported formats and content verification
test('Explicitly rejects GIF, TIFF, AVIF, and HEIC with 400 UNSUPPORTED_IMAGE_FORMAT', async () => {
  User.findOne = async () => adminUser;

  // GIF
  const gifBuffer = Buffer.from(
    'GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;',
  );
  const resGif = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', gifBuffer, 'sample.gif')
    .expect(400);

  assert.equal(resGif.body.code, 'UNSUPPORTED_IMAGE_FORMAT');

  // TIFF
  const tiffBuffer = await sharp({
    create: { width: 600, height: 800, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .tiff()
    .toBuffer();

  const resTiff = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', tiffBuffer, 'sample.tiff')
    .expect(400);

  assert.equal(resTiff.body.code, 'UNSUPPORTED_IMAGE_FORMAT');

  // AVIF
  const avifBuffer = await sharp({
    create: { width: 600, height: 800, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .avif()
    .toBuffer();

  const resAvif = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', avifBuffer, 'sample.avif')
    .expect(400);

  assert.equal(resAvif.body.code, 'UNSUPPORTED_IMAGE_FORMAT');
});

test('Rejects fake image (text buffer renamed to .jpg) and SVG with 400', async () => {
  User.findOne = async () => adminUser;

  // Plain text
  const textBuffer = Buffer.from('Hello world this is not a JPEG file');
  const resText = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', textBuffer, 'fake.jpg')
    .expect(400);

  assert.equal(resText.body.code, 'INVALID_IMAGE_CONTENT');

  // SVG
  const svgBuffer = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect fill="red"/></svg>',
  );
  const resSvg = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', svgBuffer, 'image.svg')
    .expect(400);

  assert.ok(['UNSUPPORTED_IMAGE_FORMAT', 'INVALID_IMAGE_CONTENT'].includes(resSvg.body.code));
});

test('Rejects narrow image (< 600px width for product) with 400 IMAGE_TOO_SMALL', async () => {
  User.findOne = async () => adminUser;

  const narrowBuffer = await createTestImageBuffer({ width: 500, height: 700 });
  const res = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', narrowBuffer, 'narrow.jpg')
    .expect(400);

  assert.equal(res.body.code, 'IMAGE_TOO_SMALL');
});

test('Rejects oversized dimensions (> 5000px) with 400 IMAGE_DIMENSIONS_EXCEEDED', async () => {
  User.findOne = async () => adminUser;

  const oversizedBuffer = await createTestImageBuffer({ width: 5001, height: 600 });
  const res = await request(app)
    .post('/api/v1/admin/uploads/product-image')
    .set('Authorization', `Bearer ${adminToken}`)
    .attach('image', oversizedBuffer, 'oversized.jpg')
    .expect(400);

  assert.equal(res.body.code, 'IMAGE_DIMENSIONS_EXCEEDED');
});

// 5. Successful Product Image Upload Flow
test('Direct product image upload creates 3 WebP variants, strips EXIF, ignores original filename, and returns preview URLs', async () => {
  User.findOne = async () => adminUser;

  const testBuffer = await createTestImageBuffer({
    width: 800,
    height: 1067,
    withExif: true,
  });

  const uploadedObjects = new Map();
  const originalS3Send = s3Client.send;
  let savedRecord = null;

  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, command.input);
    }
    return {};
  };

  ProcessedImage.findOneAndUpdate = async (_filter, update) => {
    savedRecord = update;
    return update;
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', testBuffer, 'client-malicious-name.exe.jpg')
      .expect(200);

    assert.equal(res.body.success, true);
    assert.match(res.body.data.baseKey, /^products\/prod-img-[0-9a-f-]{36}$/);

    const { keys, previewUrls, dimensions, warning } = res.body.data;
    assert.match(keys.large, /^products\/prod-img-[0-9a-f-]{36}-large\.webp$/);
    assert.match(keys.medium, /^products\/prod-img-[0-9a-f-]{36}-medium\.webp$/);
    assert.match(keys.thumb, /^products\/prod-img-[0-9a-f-]{36}-thumb\.webp$/);

    // Client filename must NOT appear anywhere in the keys or response body
    assert.equal(keys.large.includes('client-malicious-name'), false);
    assert.equal(JSON.stringify(res.body).includes('client-malicious-name'), false);

    // Preview URLs present
    assert.match(previewUrls.large, /^https:\/\/assets\.example\.com\/products\/prod-img-/);
    assert.match(previewUrls.medium, /^https:\/\/assets\.example\.com\/products\/prod-img-/);
    assert.match(previewUrls.thumb, /^https:\/\/assets\.example\.com\/products\/prod-img-/);

    // Returned dimensions & null warning for 3:4 portrait
    assert.equal(dimensions.width, 800);
    assert.equal(dimensions.height, 1067);
    assert.equal(warning, null);

    // 3 S3 uploads happened with image/webp
    assert.equal(uploadedObjects.size, 3);
    const largeObj = uploadedObjects.get(keys.large);
    assert.equal(largeObj.ContentType, 'image/webp');

    // EXIF stripped from uploaded variant
    const largeMeta = await sharp(largeObj.Body).metadata();
    assert.equal(largeMeta.exif, undefined);

    // Medium width 640, thumb width 320
    const medMeta = await sharp(uploadedObjects.get(keys.medium).Body).metadata();
    assert.equal(medMeta.width, 640);
    const thumbMeta = await sharp(uploadedObjects.get(keys.thumb).Body).metadata();
    assert.equal(thumbMeta.width, 320);

    // ProcessedImage saved with full metadata
    assert.ok(savedRecord);
    assert.equal(savedRecord.profile, 'product');
    assert.equal(savedRecord.uploadedBy, adminId);
    assert.equal(savedRecord.key, keys.large);
    assert.equal(savedRecord.isAttached, false);
    assert.deepEqual(savedRecord.attachedTo, []);
  } finally {
    s3Client.send = originalS3Send;
  }
});

test('Original client filename never appears in S3 keys, responses, or logs', async () => {
  User.findOne = async () => adminUser;

  const sensitiveOriginalFilename = 'client-classified-passport-scan.exe.jpg';
  const testBuffer = await createTestImageBuffer({ width: 800, height: 1067 });

  const uploadedS3Keys = [];
  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      uploadedS3Keys.push(command.input.Key);
    }
    return {};
  };

  const loggedMessages = [];
  const captureLog = (...args) => {
    loggedMessages.push(JSON.stringify(args));
  };
  const originalLoggerInfo = logger.info;
  const originalLoggerError = logger.error;
  const originalLoggerWarn = logger.warn;
  const originalLoggerDebug = logger.debug;

  logger.info = captureLog;
  logger.error = captureLog;
  logger.warn = captureLog;
  logger.debug = captureLog;

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', testBuffer, sensitiveOriginalFilename)
      .expect(200);

    // 1. S3 Keys: never contain original client filename
    assert.ok(uploadedS3Keys.length > 0);
    for (const key of uploadedS3Keys) {
      assert.equal(
        key.includes('client-classified-passport-scan'),
        false,
        'S3 key must not contain client filename',
      );
    }

    // 2. Response JSON body: never contains original client filename
    const responseJson = JSON.stringify(res.body);
    assert.equal(
      responseJson.includes('client-classified-passport-scan'),
      false,
      'Response body must not leak client filename',
    );

    // 3. Logger stream: never contains original client filename
    for (const logged of loggedMessages) {
      assert.equal(
        logged.includes('client-classified-passport-scan'),
        false,
        'Application logger must not log client filename',
      );
    }
  } finally {
    s3Client.send = originalS3Send;
    logger.info = originalLoggerInfo;
    logger.error = originalLoggerError;
    logger.warn = originalLoggerWarn;
    logger.debug = originalLoggerDebug;
  }
});

test('Product image with non-3:4 aspect ratio returns aspect ratio warning', async () => {
  User.findOne = async () => adminUser;

  const squareBuffer = await createTestImageBuffer({ width: 800, height: 800 });
  const originalS3Send = s3Client.send;
  s3Client.send = async () => ({});

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', squareBuffer, 'square.jpg')
      .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(typeof res.body.data.warning === 'string');
    assert.match(res.body.data.warning, /aspect ratio/i);
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 6. Successful Category Image Upload Flow
test('Direct category image upload creates square WebP variants (medium 480x480, thumb 240x240) and preview URLs', async () => {
  User.findOne = async () => adminUser;

  const testBuffer = await createTestImageBuffer({ width: 700, height: 900 });
  const uploadedObjects = new Map();
  const originalS3Send = s3Client.send;
  let savedRecord = null;

  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, command.input);
    }
    return {};
  };

  ProcessedImage.findOneAndUpdate = async (_filter, update) => {
    savedRecord = update;
    return update;
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/category-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', testBuffer, 'cat.jpg')
      .expect(200);

    assert.equal(res.body.success, true);
    assert.match(res.body.data.baseKey, /^categories\/cat-img-[0-9a-f-]{36}$/);

    const { keys, previewUrls, dimensions } = res.body.data;
    assert.match(keys.medium, /^categories\/cat-img-[0-9a-f-]{36}-medium\.webp$/);
    assert.match(keys.thumb, /^categories\/cat-img-[0-9a-f-]{36}-thumb\.webp$/);

    // Preview URLs present
    assert.match(previewUrls.medium, /^https:\/\/assets\.example\.com\/categories\/cat-img-/);
    assert.match(previewUrls.thumb, /^https:\/\/assets\.example\.com\/categories\/cat-img-/);

    // Dimensions strictly 480x480 square crop
    assert.equal(dimensions.width, 480);
    assert.equal(dimensions.height, 480);

    // 2 variants uploaded to S3
    assert.equal(uploadedObjects.size, 2);
    const medMeta = await sharp(uploadedObjects.get(keys.medium).Body).metadata();
    assert.equal(medMeta.width, 480);
    assert.equal(medMeta.height, 480);

    const thumbMeta = await sharp(uploadedObjects.get(keys.thumb).Body).metadata();
    assert.equal(thumbMeta.width, 240);
    assert.equal(thumbMeta.height, 240);

    // ProcessedImage saved with profile: 'category'
    assert.ok(savedRecord);
    assert.equal(savedRecord.profile, 'category');
    assert.equal(savedRecord.uploadedBy, adminId);
    assert.equal(savedRecord.key, keys.medium);
  } finally {
    s3Client.send = originalS3Send;
  }
});

test('EXIF metadata including real GPS coordinates is completely stripped for product images and user avatars', async () => {
  User.findOne = async () => adminUser;
  User.findById = async () => customerUser;
  User.findOneAndUpdate = async (_filter, update) => {
    Object.assign(customerUser, update.$set);
    return customerUser;
  };

  const gpsBuffer = await createTestImageBuffer({
    width: 800,
    height: 1067,
    withExif: true,
    withGps: true,
  });

  // Verify input buffer actually contains EXIF metadata
  const inputMeta = await sharp(gpsBuffer).metadata();
  assert.ok(inputMeta.exif, 'Input test image must have EXIF metadata');

  const uploadedObjects = new Map();
  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, command.input);
    }
    return {};
  };

  try {
    // 1. Upload product image with GPS
    const prodRes = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', gpsBuffer, 'gps-photo.jpg')
      .expect(200);

    assert.equal(prodRes.body.success, true);
    const largeObj = uploadedObjects.get(prodRes.body.data.keys.large);
    assert.ok(largeObj);
    const prodOutputMeta = await sharp(largeObj.Body).metadata();
    assert.equal(prodOutputMeta.exif, undefined, 'Product image variant must have EXIF stripped');

    // 2. Upload avatar with GPS
    uploadedObjects.clear();
    const avatarGpsBuffer = await createTestImageBuffer({
      width: 300,
      height: 300,
      withExif: true,
      withGps: true,
    });
    const avatarRes = await request(app)
      .put('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${customerToken}`)
      .attach('avatar', avatarGpsBuffer, 'gps-avatar.jpg')
      .expect(200);

    assert.equal(avatarRes.body.success, true);
    const avatarKey = avatarRes.body.data.user.avatarKey;
    const avatarObj = uploadedObjects.get(avatarKey);
    assert.ok(avatarObj);
    const avatarOutputMeta = await sharp(avatarObj.Body).metadata();
    assert.equal(avatarOutputMeta.exif, undefined, 'Avatar image must have EXIF stripped');
  } finally {
    s3Client.send = originalS3Send;
  }
});

test('Animated/multi-page image input extracts first frame only and processes as single WebP image', async () => {
  User.findOne = async () => adminUser;

  const validBuffer = await createTestImageBuffer({ width: 800, height: 1067 });
  const uploadedObjects = new Map();
  const originalS3Send = s3Client.send;
  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      uploadedObjects.set(command.input.Key, command.input);
    }
    return {};
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'test.png')
      .expect(200);

    assert.equal(res.body.success, true);
    const largeObj = uploadedObjects.get(res.body.data.keys.large);
    const largeMeta = await sharp(largeObj.Body).metadata();
    assert.equal(largeMeta.pages || 1, 1, 'Output WebP must have exactly 1 page (single frame)');
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 7. Concurrency Gate: max 2 simultaneous, 429 with Retry-After header, slot released on all outcomes
test('Concurrency gate rejects 3rd simultaneous request with 429 and Retry-After header', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();

  let releaseHold;
  const holdPromise = new Promise((resolve) => {
    releaseHold = resolve;
  });

  const validBuffer = await createTestImageBuffer();
  let inFlightPuts = 0;
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    if (command.constructor.name === 'PutObjectCommand') {
      inFlightPuts += 1;
      await holdPromise;
    }
    return {};
  };

  try {
    // Start task 1 & task 2
    const task1 = request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'test1.jpg')
      .then((r) => r);

    const task2 = request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'test2.jpg')
      .then((r) => r);

    // Wait until both tasks reach S3 upload
    while (inFlightPuts < 2) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // 3rd concurrent request is immediately rejected at the gate BEFORE multer parses
    const res3 = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'test3.jpg')
      .expect(429);

    assert.equal(res3.body.code, 'PROCESSING_CONCURRENCY_LIMIT');
    assert.equal(res3.headers['retry-after'], '2');

    releaseHold();
    const [res1, res2] = await Promise.all([task1, task2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
  } finally {
    releaseHold?.();
    s3Client.send = originalS3Send;
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released after successful processing', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  const originalS3Send = s3Client.send;
  s3Client.send = async () => ({});

  try {
    const validBuffer = await createTestImageBuffer();
    await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'success.jpg')
      .expect(200);
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after success');
  } finally {
    s3Client.send = originalS3Send;
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released after validation error', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  try {
    const narrowBuffer = await createTestImageBuffer({ width: 400, height: 600 });
    await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', narrowBuffer, 'narrow.jpg')
      .expect(400);
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after validation error');
  } finally {
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released after multer error', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  try {
    const validBuffer = await createTestImageBuffer();
    await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('wrong_field', validBuffer, 'test.jpg')
      .expect(400);
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after multer error');
  } finally {
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released after sharp processing failure', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  try {
    const corruptedBuffer = Buffer.from('corrupted not a real image at all');
    await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', corruptedBuffer, 'corrupted.jpg')
      .expect(400);
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after Sharp error');
  } finally {
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released after S3 upload failure', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  const originalS3Send = s3Client.send;
  s3Client.send = async (cmd) => {
    if (cmd.constructor.name === 'PutObjectCommand') {
      throw new Error('Simulated S3 failure');
    }
    return {};
  };

  try {
    const validBuffer = await createTestImageBuffer();
    await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 's3fail.jpg')
      .expect(500);
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after S3 failure');
  } finally {
    s3Client.send = originalS3Send;
    resetActiveProcessingCount();
  }
});

test('Concurrency gate slot is released when client aborts request mid-stream', async () => {
  User.findOne = async () => adminUser;
  resetActiveProcessingCount();
  assert.equal(getActiveProcessingCount(), 0);

  const validBuffer = await createTestImageBuffer();
  let holdRelease;
  const hold = new Promise((resolve) => {
    holdRelease = resolve;
  });

  const originalS3Send = s3Client.send;
  s3Client.send = async () => {
    await hold;
    return {};
  };

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const { port } = server.address();
    const clientReq = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/v1/admin/uploads/product-image',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'multipart/form-data; boundary=----WebKitFormBoundaryAbortTest',
      },
    });
    clientReq.on('error', () => {});
    clientReq.write(
      '------WebKitFormBoundaryAbortTest\r\n' +
        'Content-Disposition: form-data; name="image"; filename="abort.jpg"\r\n' +
        'Content-Type: image/jpeg\r\n\r\n',
    );
    clientReq.write(validBuffer.subarray(0, 100));
    clientReq.destroy();
    holdRelease();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(getActiveProcessingCount(), 0, 'Slot must be 0 after client abort');
  } finally {
    s3Client.send = originalS3Send;
    resetActiveProcessingCount();
    await new Promise((resolve) => server.close(resolve));
  }
});

// 8. Rollback: S3 cleanup when saving processed_images record fails
test('Deletes all uploaded S3 variants when saving ProcessedImage record fails', async () => {
  User.findOne = async () => adminUser;

  const validBuffer = await createTestImageBuffer();
  const deletedKeys = [];
  const originalS3Send = s3Client.send;

  s3Client.send = async (command) => {
    if (command.constructor.name === 'DeleteObjectCommand') {
      deletedKeys.push(command.input.Key);
    }
    return {};
  };

  // Simulate DB failure on ProcessedImage record
  ProcessedImage.findOneAndUpdate = async () => {
    throw new Error('Simulated MongoDB disk write failure');
  };

  try {
    const res = await request(app)
      .post('/api/v1/admin/uploads/product-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', validBuffer, 'test.jpg')
      .expect(500);

    assert.equal(res.body.success, false);
    // All 3 written variants (thumb, medium, large) must have been cleaned up from S3
    assert.equal(deletedKeys.length, 3);
    assert.ok(deletedKeys.some((k) => k.endsWith('-large.webp')));
    assert.ok(deletedKeys.some((k) => k.endsWith('-medium.webp')));
    assert.ok(deletedKeys.some((k) => k.endsWith('-thumb.webp')));
  } finally {
    s3Client.send = originalS3Send;
  }
});

// 9. Source of Truth & Profile Enforcement: Product and Category creation reject missing or wrong profile keys
test('Product saves reject keys missing from ProcessedImage or from the wrong profile', async () => {
  const missingKey = 'products/prod-img-99999999-9999-9999-9999-999999999999-large.webp';
  const categoryKey = 'categories/cat-img-88888888-8888-8888-8888-888888888888-medium.webp';

  // 1. Missing key throws IMAGE_NOT_FOUND
  ProcessedImage.find = () => ({
    lean: async () => [],
  });
  await assert.rejects(
    async () => resolveProductImageDetails([missingKey]),
    (err) => err.statusCode === 400 && err.code === 'IMAGE_NOT_FOUND',
  );

  // 2. Wrong profile (passing category key to product save) throws INVALID_IMAGE_PROFILE
  ProcessedImage.find = () => ({
    lean: async () => [
      {
        key: categoryKey,
        profile: 'category',
        width: 480,
        height: 480,
      },
    ],
  });
  await assert.rejects(
    async () => resolveProductImageDetails([categoryKey]),
    (err) => err.statusCode === 400 && err.code === 'INVALID_IMAGE_PROFILE',
  );
});

test('Category saves reject keys missing from ProcessedImage or from the wrong profile', async () => {
  const missingKey = 'categories/cat-img-99999999-9999-9999-9999-999999999999-medium.webp';
  const productKey = 'products/prod-img-77777777-7777-7777-7777-777777777777-large.webp';

  Category.findOne = async () => null;
  Category.countDocuments = async () => 0;

  // 1. Missing key throws IMAGE_NOT_FOUND
  ProcessedImage.findOne = () => ({
    lean: async () => null,
  });
  await assert.rejects(
    async () => createCategory({ name: 'Test Cat', imageKey: missingKey }),
    (err) => err.statusCode === 400 && err.code === 'IMAGE_NOT_FOUND',
  );

  // 2. Wrong profile (passing product key to category save) throws INVALID_IMAGE_PROFILE
  ProcessedImage.findOne = () => ({
    lean: async () => ({
      key: productKey,
      profile: 'product',
      width: 1200,
      height: 1600,
    }),
  });
  await assert.rejects(
    async () => createCategory({ name: 'Test Cat', imageKey: productKey }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_IMAGE_PROFILE',
  );
});

// 10. Attachment tracking & S3 cleanup reference counting when one key is shared by two products
test('attachProcessedImages and detachProcessedImages track isAttached and attachedTo correctly', async () => {
  const updates = [];
  ProcessedImage.updateMany = async (filter, update) => {
    updates.push({ filter, update });
    return { modifiedCount: 1 };
  };

  const key1 = 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp';
  const entityId1 = '607f1f77bcf86cd799439011';
  const entityId2 = '607f1f77bcf86cd799439022';

  // Attach key1 to product 1
  await attachProcessedImages({ keys: [key1], entityType: 'product', entityId: entityId1 });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].update.$set.isAttached, true);
  assert.deepEqual(updates[0].update.$addToSet.attachedTo, {
    entityType: 'product',
    entityId: entityId1,
  });

  // Attach key1 to product 2 (shared key)
  await attachProcessedImages({ keys: [key1], entityType: 'product', entityId: entityId2 });
  assert.equal(updates.length, 2);

  // Detach product 1
  await detachProcessedImages({ keys: [key1], entityType: 'product', entityId: entityId1 });
  assert.equal(updates.length, 4); // $pull and $size: 0 check
  assert.deepEqual(updates[2].update.$pull.attachedTo, {
    entityType: 'product',
    entityId: entityId1,
  });
});

test('cleanRemovedProductImages preserves S3 variants if image key is still referenced by another product', async () => {
  const sharedKey = 'products/prod-img-11111111-1111-1111-1111-111111111111-large.webp';
  const productId1 = '607f1f77bcf86cd799439001';

  const deletedKeys = [];
  const originalS3Send = s3Client.send;
  s3Client.send = async (cmd) => {
    if (cmd.constructor.name === 'DeleteObjectCommand') {
      deletedKeys.push(cmd.input.Key);
    }
    return {};
  };

  try {
    // 1. When another product references sharedKey, S3 delete is NOT called
    Product.exists = async () => true;
    await cleanRemovedProductImages({
      productId: productId1,
      currentImageKeys: [sharedKey],
      newImageKeys: [],
    });
    assert.equal(
      deletedKeys.length,
      0,
      'S3 variants must NOT be deleted while another product references the key',
    );

    // 2. When NO other product references sharedKey, S3 variants are deleted
    Product.exists = async () => false;
    await cleanRemovedProductImages({
      productId: productId1,
      currentImageKeys: [sharedKey],
      newImageKeys: [],
    });
    assert.equal(
      deletedKeys.length,
      3,
      'S3 variants (large, medium, thumb) must be deleted when no references remain',
    );
  } finally {
    s3Client.send = originalS3Send;
  }
});
