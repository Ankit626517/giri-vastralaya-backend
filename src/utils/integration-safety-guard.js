import { URL } from 'node:url';

import logger from './logger.js';

export class IntegrationSafetyError extends Error {
  constructor(message) {
    super(`[INTEGRATION SAFETY VIOLATION] ${message}`);
    this.name = 'IntegrationSafetyError';
  }
}

/**
 * Validates integration database name and connection URI safety invariants.
 * Fail closed: any missing or malformed configuration throws immediately.
 */
export const validateIntegrationUriAndDb = ({
  integrationUri,
  devUri,
  configuredDbName = 'giri_it_test',
  nodeEnv = process.env.NODE_ENV,
}) => {
  // 0. Refuse in production
  if (nodeEnv === 'production') {
    throw new IntegrationSafetyError(
      'Integration tests cannot run in production (NODE_ENV=production).',
    );
  }

  if (!integrationUri || typeof integrationUri !== 'string' || !integrationUri.trim()) {
    throw new IntegrationSafetyError('MONGODB_INTEGRATION_URI is required.');
  }

  if (!devUri || typeof devUri !== 'string' || !devUri.trim()) {
    throw new IntegrationSafetyError(
      'Development MONGODB_URI is required to prove environment separation.',
    );
  }

  // 1. Database name format check (must start with giri_it_ and end with _test)
  const trimmedDb = configuredDbName.trim();
  if (
    !trimmedDb.startsWith('giri_it_') ||
    !trimmedDb.endsWith('_test') ||
    !/^[a-zA-Z0-9_-]+$/.test(trimmedDb)
  ) {
    throw new IntegrationSafetyError(
      `Integration DB name '${trimmedDb}' must start with 'giri_it_' and end with '_test'.`,
    );
  }

  // 2. Parse development URI (Fail Closed on any malformed input)
  let parsedDev;
  try {
    parsedDev = new URL(
      devUri.replace('mongodb+srv://', 'http://').replace('mongodb://', 'http://'),
    );
  } catch (err) {
    throw new IntegrationSafetyError(`Development MONGODB_URI is malformed: ${err.message}`);
  }

  const devDb = parsedDev.pathname.replace(/^\//, '').split('?')[0].trim();
  if (!devDb) {
    throw new IntegrationSafetyError(
      'Development MONGODB_URI is missing a database name in its path.',
    );
  }

  if (trimmedDb.toLowerCase() === devDb.toLowerCase()) {
    throw new IntegrationSafetyError(
      `FATAL: Integration DB '${trimmedDb}' collides with development database '${devDb}'. Integration tests will NEVER run against the development database.`,
    );
  }

  // 3. Parse integration URI (Fail Closed on any malformed input)
  let parsedIt;
  try {
    parsedIt = new URL(
      integrationUri.replace('mongodb+srv://', 'http://').replace('mongodb://', 'http://'),
    );
  } catch (err) {
    throw new IntegrationSafetyError(`MONGODB_INTEGRATION_URI is malformed: ${err.message}`);
  }

  const itUsername = decodeURIComponent(parsedIt.username || '').trim();
  const devUsername = decodeURIComponent(parsedDev.username || '').trim();
  if (devUsername && itUsername && itUsername.toLowerCase() === devUsername.toLowerCase()) {
    throw new IntegrationSafetyError(
      `Integration user '${itUsername}' cannot be identical to development user '${devUsername}'. A restricted user (e.g. 'giri_it_tester') must be used.`,
    );
  }

  const itDbPath = parsedIt.pathname.replace(/^\//, '').split('?')[0].trim();
  if (itDbPath && itDbPath.toLowerCase() !== trimmedDb.toLowerCase()) {
    throw new IntegrationSafetyError(
      `MONGODB_INTEGRATION_URI database path '/${itDbPath}' does not match configured MONGODB_INTEGRATION_DB '${trimmedDb}'.`,
    );
  }

  return {
    integrationDbName: trimmedDb,
    integrationHost: parsedIt.hostname,
    integrationUser: itUsername,
  };
};

/**
 * Asserts database name safety invariants against development URI.
 */
export const assertSafeIntegrationDbName = (integrationDbName, devUri) => {
  if (!integrationDbName || typeof integrationDbName !== 'string') {
    throw new IntegrationSafetyError('Integration database name is missing or invalid.');
  }

  const trimmed = integrationDbName.trim();
  if (
    !trimmed.startsWith('giri_it_') ||
    !trimmed.endsWith('_test') ||
    !/^[a-zA-Z0-9_-]+$/.test(trimmed)
  ) {
    throw new IntegrationSafetyError(
      `Integration database name '${trimmed}' must start with 'giri_it_' and end with '_test'.`,
    );
  }

  if (devUri) {
    let devDbName = '';
    try {
      const parsed = new URL(
        devUri.replace('mongodb+srv://', 'http://').replace('mongodb://', 'http://'),
      );
      devDbName = parsed.pathname.replace(/^\//, '').split('?')[0].trim();
    } catch (_err) {
      // Ignore URL parse error; will fail dev comparison safely
    }

    if (devDbName && trimmed.toLowerCase() === devDbName.toLowerCase()) {
      throw new IntegrationSafetyError(
        `FATAL: Integration database name '${trimmed}' collides with development database '${devDbName}'.`,
      );
    }
  }

  return trimmed;
};

/**
 * Verifies authenticated user privileges via strict whitelist.
 * Requires:
 * - Allowed roles: readWrite or dbAdmin strictly on targetDbName.
 * - Allowed privileges: resource.db must equal targetDbName exactly for EVERY privilege.
 * - Rejects anyResource, cluster: true, missing db, and foreign databases.
 */
export const verifyIntegrationUserPrivileges = (
  connectionStatusResult,
  targetDbName,
  allowBroadUser = false,
) => {
  if (!connectionStatusResult || !connectionStatusResult.authInfo) {
    if (allowBroadUser) {
      logger.warn(
        'WARNING: connectionStatus unavailable. ALLOW_BROAD_INTEGRATION_USER=true is active. Proceeding with caution.',
      );
      return;
    }
    throw new IntegrationSafetyError(
      'Failed to inspect authenticated connection privileges from MongoDB Atlas.',
    );
  }

  const { authenticatedUserRoles = [], authenticatedUserPrivileges } =
    connectionStatusResult.authInfo;

  if (!Array.isArray(authenticatedUserPrivileges)) {
    if (allowBroadUser) {
      logger.warn(
        'WARNING: authenticatedUserPrivileges unavailable. ALLOW_BROAD_INTEGRATION_USER=true is active. Proceeding with caution.',
      );
      return;
    }
    throw new IntegrationSafetyError(
      'Cannot inspect authenticated user privileges (showPrivileges returned no privilege list). Refusing to run without verified privilege boundaries.',
    );
  }

  // 1. Role Whitelist Check
  const ALLOWED_ROLES = new Set(['readWrite', 'dbAdmin']);
  for (const r of authenticatedUserRoles) {
    if (r.db !== targetDbName || !ALLOWED_ROLES.has(r.role)) {
      if (allowBroadUser) {
        logger.warn(
          `WARNING: Broad role detected: ${r.role}@${r.db}. ALLOW_BROAD_INTEGRATION_USER=true is active.`,
        );
        continue;
      }
      throw new IntegrationSafetyError(
        `Refusing to run: User possesses unapproved role '${r.role}' on database '${r.db}'. Roles must be restricted strictly to readWrite/dbAdmin on '${targetDbName}'.`,
      );
    }
  }

  // 2. Resource & Privilege Whitelist Check (Every privilege must be scoped to targetDbName)
  for (const priv of authenticatedUserPrivileges) {
    const res = priv.resource;
    if (!res || typeof res !== 'object') {
      if (allowBroadUser) {
        logger.warn(
          'WARNING: Privilege has missing or invalid resource. ALLOW_BROAD_INTEGRATION_USER=true is active.',
        );
        continue;
      }
      throw new IntegrationSafetyError('Privilege resource is invalid or missing.');
    }

    if (res.anyResource === true) {
      if (allowBroadUser) {
        logger.warn(
          'WARNING: Privilege contains anyResource=true. ALLOW_BROAD_INTEGRATION_USER=true is active.',
        );
        continue;
      }
      throw new IntegrationSafetyError('Refusing to run: Privilege contains anyResource=true.');
    }

    if (res.cluster === true) {
      if (allowBroadUser) {
        logger.warn(
          'WARNING: Privilege contains cluster=true. ALLOW_BROAD_INTEGRATION_USER=true is active.',
        );
        continue;
      }
      throw new IntegrationSafetyError('Refusing to run: Privilege contains cluster=true.');
    }

    if (!res.db || typeof res.db !== 'string') {
      if (allowBroadUser) {
        logger.warn(
          'WARNING: Privilege resource is missing db field. ALLOW_BROAD_INTEGRATION_USER=true is active.',
        );
        continue;
      }
      throw new IntegrationSafetyError(
        'Refusing to run: Privilege resource is missing a specific db field.',
      );
    }

    if (res.db !== targetDbName) {
      if (allowBroadUser) {
        logger.warn(
          `WARNING: Privilege targets foreign database '${res.db}'. ALLOW_BROAD_INTEGRATION_USER=true is active.`,
        );
        continue;
      }
      throw new IntegrationSafetyError(
        `Refusing to run: Privilege resource targets foreign database '${res.db}' instead of '${targetDbName}'.`,
      );
    }
  }
};

/**
 * Drops all collections in integration database with active connection guards.
 */
export const dropAllCollectionsInIntegrationDb = async (connection, expectedDbName, devUri) => {
  const currentDbName = connection?.name || connection?.db?.databaseName;

  assertSafeIntegrationDbName(currentDbName, devUri);

  if (currentDbName !== expectedDbName) {
    throw new IntegrationSafetyError(
      `Active database '${currentDbName}' does not match expected integration database '${expectedDbName}'.`,
    );
  }

  const collections = await connection.db.listCollections().toArray();

  for (const col of collections) {
    if (col.name.startsWith('system.')) continue;

    if (connection.name !== expectedDbName) {
      throw new IntegrationSafetyError(
        'Active connection database shifted during collection drops.',
      );
    }

    await connection.db
      .collection(col.name)
      .drop()
      .catch((err) => {
        if (err.code !== 26) throw err;
      });
  }
};
