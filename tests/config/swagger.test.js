import assert from 'node:assert/strict';
import test from 'node:test';

import swaggerSpec from '../../src/config/swagger.js';

test('Swagger specification includes the implemented versioned routes', () => {
  assert.equal(swaggerSpec.openapi, '3.0.0');
  assert.ok(swaggerSpec.paths['/api/v1/health']);
  assert.ok(swaggerSpec.paths['/api/v1/auth/register']);
  assert.ok(swaggerSpec.paths['/api/v1/auth/login']);
  assert.ok(swaggerSpec.paths['/api/v1/auth/refresh']);
  assert.ok(swaggerSpec.paths['/api/v1/auth/logout']);
  assert.equal(swaggerSpec.servers[0].url, '/');
});
