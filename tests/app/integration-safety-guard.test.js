import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  IntegrationSafetyError,
  validateIntegrationUriAndDb,
  assertSafeIntegrationDbName,
  verifyIntegrationUserPrivileges,
  dropAllCollectionsInIntegrationDb,
} from '../../src/utils/integration-safety-guard.js';

describe('Integration Safety Guard', () => {
  describe('verifyIntegrationUserPrivileges', () => {
    const validTargetDb = 'giri_it_test';

    const validPayload = {
      authInfo: {
        authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
        authenticatedUserPrivileges: [
          {
            resource: { db: 'giri_it_test', collection: '' },
            actions: ['find', 'insert', 'update', 'remove'],
          },
          {
            resource: { db: 'giri_it_test', collection: 'products' },
            actions: ['find', 'insert'],
          },
        ],
      },
    };

    it('passes for a valid restricted user on the integration database', () => {
      assert.doesNotThrow(() => {
        verifyIntegrationUserPrivileges(validPayload, validTargetDb);
      });
    });

    it('allows dbAdmin role on target database', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'dbAdmin', db: 'giri_it_test' }],
          authenticatedUserPrivileges: [
            {
              resource: { db: 'giri_it_test', collection: '' },
              actions: ['collMod', 'createIndex'],
            },
          ],
        },
      };
      assert.doesNotThrow(() => {
        verifyIntegrationUserPrivileges(payload, validTargetDb);
      });
    });

    it('refuses when resource contains anyResource: true', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
          authenticatedUserPrivileges: [
            {
              resource: { anyResource: true },
              actions: ['anyAction'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) => err instanceof IntegrationSafetyError && /anyResource=true/.test(err.message),
      );
    });

    it('refuses when resource is missing the db field', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
          authenticatedUserPrivileges: [
            {
              resource: { collection: 'products' }, // no db
              actions: ['find'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError && /missing a specific db field/.test(err.message),
      );
    });

    it('refuses when resource contains cluster: true', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
          authenticatedUserPrivileges: [
            {
              resource: { cluster: true },
              actions: ['serverStatus'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) => err instanceof IntegrationSafetyError && /cluster=true/.test(err.message),
      );
    });

    it('refuses when resource targets a foreign database', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
          authenticatedUserPrivileges: [
            {
              resource: { db: 'giri_dev', collection: '' },
              actions: ['find'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError && /foreign database 'giri_dev'/.test(err.message),
      );
    });

    it('refuses when user has a role on admin database', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [
            { role: 'readWrite', db: 'giri_it_test' },
            { role: 'read', db: 'admin' },
          ],
          authenticatedUserPrivileges: [
            {
              resource: { db: 'giri_it_test', collection: '' },
              actions: ['find'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /unapproved role 'read' on database 'admin'/.test(err.message),
      );
    });

    it('refuses when user has readWriteAnyDatabase role', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWriteAnyDatabase', db: 'admin' }],
          authenticatedUserPrivileges: [
            {
              resource: { db: 'giri_it_test', collection: '' },
              actions: ['find'],
            },
          ],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /unapproved role 'readWriteAnyDatabase'/.test(err.message),
      );
    });

    it('refuses when authenticatedUserPrivileges array is missing', () => {
      const payload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'readWrite', db: 'giri_it_test' }],
        },
      };
      assert.throws(
        () => verifyIntegrationUserPrivileges(payload, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /showPrivileges returned no privilege list/.test(err.message),
      );
    });

    it('refuses when connectionStatus payload is missing or invalid', () => {
      assert.throws(
        () => verifyIntegrationUserPrivileges(null, validTargetDb),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /Failed to inspect authenticated connection privileges/.test(err.message),
      );
    });

    it('allows opt-out via allowBroadUser=true with loud warnings for broad roles', () => {
      const broadPayload = {
        authInfo: {
          authenticatedUserRoles: [{ role: 'atlasAdmin', db: 'admin' }],
          authenticatedUserPrivileges: [
            {
              resource: { cluster: true },
              actions: ['anyAction'],
            },
          ],
        },
      };
      assert.doesNotThrow(() => {
        verifyIntegrationUserPrivileges(broadPayload, validTargetDb, true);
      });
    });
  });

  describe('validateIntegrationUriAndDb & assertSafeIntegrationDbName', () => {
    const validItUri =
      'mongodb+srv://giri_it_tester:secret@cluster0.abcde.mongodb.net/giri_it_test?retryWrites=true&w=majority';
    const validDevUri =
      'mongodb+srv://giri_dev_user:secret@cluster0.abcde.mongodb.net/giri_dev?retryWrites=true&w=majority';

    it('refuses in production (nodeEnv === production)', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: validItUri,
            devUri: validDevUri,
            nodeEnv: 'production',
          }),
        (err) =>
          err instanceof IntegrationSafetyError && /cannot run in production/.test(err.message),
      );
    });

    it('refuses when integrationUri is missing or empty', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: '',
            devUri: validDevUri,
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /MONGODB_INTEGRATION_URI is required/.test(err.message),
      );
    });

    it('refuses when devUri is missing or empty', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: validItUri,
            devUri: '',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /Development MONGODB_URI is required/.test(err.message),
      );
    });

    it('refuses if integration DB name lacks giri_it_ prefix or _test suffix', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: validItUri,
            devUri: validDevUri,
            configuredDbName: 'dev_test',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError && /must start with 'giri_it_'/.test(err.message),
      );

      assert.throws(
        () => assertSafeIntegrationDbName('invalid_db_name', validDevUri),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /must start with 'giri_it_' and end with '_test'/.test(err.message),
      );
    });

    it('refuses if devUri is malformed or has no database name in path', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: validItUri,
            devUri: 'mongodb://not a valid url',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /Development MONGODB_URI is malformed/.test(err.message),
      );

      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri: validItUri,
            devUri:
              'mongodb+srv://giri_dev_user:secret@cluster0.abcde.mongodb.net/?retryWrites=true',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /missing a database name in its path/.test(err.message),
      );
    });

    it('refuses if integration DB name collides with dev DB name', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri:
              'mongodb+srv://giri_it_tester:secret@cluster0.abcde.mongodb.net/giri_it_test',
            devUri: 'mongodb+srv://giri_dev_user:secret@cluster0.abcde.mongodb.net/giri_it_test',
            configuredDbName: 'giri_it_test',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /collides with development database/.test(err.message),
      );

      assert.throws(
        () => assertSafeIntegrationDbName('giri_it_test', 'mongodb://localhost:27017/giri_it_test'),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /collides with development database/.test(err.message),
      );
    });

    it('refuses if integration user equals dev user', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri:
              'mongodb+srv://same_user:secret@cluster0.abcde.mongodb.net/giri_it_test',
            devUri: 'mongodb+srv://same_user:secret@cluster0.abcde.mongodb.net/giri_dev',
            configuredDbName: 'giri_it_test',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /cannot be identical to development user/.test(err.message),
      );
    });

    it('refuses if integration URI path DB does not match configured integration DB', () => {
      assert.throws(
        () =>
          validateIntegrationUriAndDb({
            integrationUri:
              'mongodb+srv://giri_it_tester:secret@cluster0.abcde.mongodb.net/giri_it_other_test',
            devUri: validDevUri,
            configuredDbName: 'giri_it_test',
            nodeEnv: 'test',
          }),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /does not match configured MONGODB_INTEGRATION_DB/.test(err.message),
      );
    });

    it('succeeds with valid parameters and extracts metadata', () => {
      const res = validateIntegrationUriAndDb({
        integrationUri: validItUri,
        devUri: validDevUri,
        configuredDbName: 'giri_it_test',
        nodeEnv: 'test',
      });
      assert.equal(res.integrationDbName, 'giri_it_test');
      assert.equal(res.integrationHost, 'cluster0.abcde.mongodb.net');
      assert.equal(res.integrationUser, 'giri_it_tester');
    });
  });

  describe('dropAllCollectionsInIntegrationDb', () => {
    it('refuses if active database name does not match expected integration DB', async () => {
      const mockConn = {
        name: 'wrong_db',
        db: { databaseName: 'wrong_db' },
      };
      await assert.rejects(
        () =>
          dropAllCollectionsInIntegrationDb(
            mockConn,
            'giri_it_test',
            'mongodb://localhost:27017/giri_dev',
          ),
        (err) =>
          err instanceof IntegrationSafetyError && /must start with 'giri_it_'/.test(err.message),
      );
    });

    it('refuses if active database name collides with devUri database', async () => {
      const mockConn = {
        name: 'giri_it_test',
        db: { databaseName: 'giri_it_test' },
      };
      await assert.rejects(
        () =>
          dropAllCollectionsInIntegrationDb(
            mockConn,
            'giri_it_test',
            'mongodb://localhost:27017/giri_it_test',
          ),
        (err) =>
          err instanceof IntegrationSafetyError &&
          /collides with development database/.test(err.message),
      );
    });

    it('drops non-system collections safely', async () => {
      const dropped = [];
      const mockConn = {
        name: 'giri_it_test',
        db: {
          databaseName: 'giri_it_test',
          listCollections: () => ({
            toArray: async () => [
              { name: 'products' },
              { name: 'system.views' },
              { name: 'users' },
            ],
          }),
          collection: (name) => ({
            drop: async () => {
              dropped.push(name);
            },
          }),
        },
      };

      await dropAllCollectionsInIntegrationDb(
        mockConn,
        'giri_it_test',
        'mongodb://localhost:27017/giri_dev',
      );
      assert.deepEqual(dropped, ['products', 'users']);
    });
  });

  describe('Suite Separation & Environment Invariants', () => {
    it('package.json test script excludes tests/integration and includes tests/{app,models}', () => {
      const pkgPath = path.resolve(process.cwd(), 'package.json');
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

      assert.ok(pkg.scripts.test, 'test script must exist');
      assert.ok(
        pkg.scripts.test.includes('tests/{app,models}/**/*.test.js'),
        'test script must explicitly target tests/{app,models}',
      );
      assert.ok(
        !pkg.scripts.test.includes('tests/**/*.test.js'),
        'test script must NOT use indiscriminate tests/**/*.test.js glob',
      );

      assert.ok(pkg.scripts['test:integration'], 'test:integration script must exist');
      assert.ok(
        pkg.scripts['test:integration'].includes('tests/integration/**/*.test.js'),
        'test:integration script must target tests/integration',
      );
    });

    it('unit setup strips MONGODB_INTEGRATION_URI and MONGODB_INTEGRATION_DB from process.env', () => {
      // tests/setup.js was imported at process startup for this unit test
      assert.equal(process.env.MONGODB_INTEGRATION_URI, undefined);
      assert.equal(process.env.MONGODB_INTEGRATION_DB, undefined);
      assert.equal(process.env.ALLOW_BROAD_INTEGRATION_USER, undefined);
    });

    it('fails closed if connectDatabase is called with poisoned MONGODB_URI', async () => {
      const { connectDatabase } = await import('../../src/config/database.js');
      // In tests/setup.js, MONGODB_URI is set to unreachable 127.0.0.1:27018
      // Calling connectDatabase in unit tests should immediately throw or reject due to network guard or connection failure
      await assert.rejects(
        () => connectDatabase({ serverSelectionTimeoutMS: 200 }),
        (err) => err instanceof Error,
      );
    });
  });
});
