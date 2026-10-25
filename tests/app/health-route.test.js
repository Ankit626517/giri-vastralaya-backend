import assert from 'node:assert/strict';
import test from 'node:test';

import request from 'supertest';

import app from '../../src/app/app.js';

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

test('unknown routes return the standard error response', async () => {
  const notFoundResponse = await request(app).get('/api/v1/unknown').expect(404);

  assert.deepEqual(notFoundResponse.body, {
    success: false,
    message: 'Route /api/v1/unknown was not found',
    code: 'NOT_FOUND',
  });
});
