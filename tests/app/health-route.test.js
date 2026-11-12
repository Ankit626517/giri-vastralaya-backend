import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import request from 'supertest';

process.env.ADMIN_URL = 'http://admin.example.test';
process.env.CLIENT_URL = 'http://client.example.test';
process.env.RATE_LIMIT_MAX_REQUESTS = '10';
process.env.RATE_LIMIT_WINDOW_MS = '60000';

const { default: app } = await import('../../src/app/app.js');
const { getLogDirectory } = await import('../../src/utils/logger.js');

test('GET /api/v1/health returns the standard success response', async () => {
  const healthResponse = await request(app).get('/api/v1/health').expect(200);

  assert.deepEqual(healthResponse.body, {
    success: true,
    message: 'Server is healthy',
    data: {
      status: 'ok',
    },
  });
});

test('GET /api/v1/health rejects unexpected query fields with field errors', async () => {
  const response = await request(app).get('/api/v1/health?unexpected=value').expect(400);

  assert.equal(response.body.success, false);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
  assert.equal(response.body.errors[0].field, 'query.unexpected');
});

test('unknown routes return the standard error response', async () => {
  const notFoundResponse = await request(app).get('/api/v1/unknown').expect(404);

  assert.equal(notFoundResponse.body.success, false);
  assert.equal(notFoundResponse.body.code, 'NOT_FOUND');
  assert.equal(notFoundResponse.body.message, 'Route /api/v1/unknown was not found');
  assert.equal(typeof notFoundResponse.body.requestId, 'string');
  assert.equal(notFoundResponse.headers['x-request-id'], notFoundResponse.body.requestId);
});

test('Swagger UI is not mounted', async () => {
  await request(app).get('/api-docs').expect(404);
});

test('CORS permits configured origins and blocks unconfigured origins', async () => {
  const allowedResponse = await request(app)
    .get('/api/v1/health')
    .set('Origin', process.env.CLIENT_URL)
    .expect(200);
  const deniedResponse = await request(app)
    .get('/api/v1/health')
    .set('Origin', 'http://untrusted.example.test')
    .expect(403);
  const formerSwaggerOriginResponse = await request(app)
    .get('/api/v1/health')
    .set('Origin', 'http://localhost:5000')
    .expect(403);

  assert.equal(allowedResponse.headers['access-control-allow-origin'], process.env.CLIENT_URL);
  assert.equal(deniedResponse.body.code, 'CORS_ORIGIN_DENIED');
  assert.equal(formerSwaggerOriginResponse.body.code, 'CORS_ORIGIN_DENIED');
});

test('rate limiting returns the standard error response after the limit', async () => {
  let response;

  for (let requestNumber = 0; requestNumber < 10; requestNumber += 1) {
    response = await request(app).get('/api/v1/health');

    if (response.status === 429) {
      break;
    }
  }

  assert.equal(response.status, 429);
  assert.equal(response.body.success, false);
  assert.equal(response.body.code, 'RATE_LIMITED');
  assert.equal(response.body.message, 'Too many requests, please try again later');
  assert.equal(typeof response.body.requestId, 'string');
});

test('request logging writes the combined log file', async () => {
  await request(app).get('/api/v1/health');
  await new Promise((resolve) => setTimeout(resolve, 50));

  await access(path.join(getLogDirectory(), 'combined.log'));
});
