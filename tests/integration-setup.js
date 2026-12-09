import dns from 'node:dns';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { S3Client } from '@aws-sdk/client-s3';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';

import {
  validateIntegrationUriAndDb,
  dropAllCollectionsInIntegrationDb,
  verifyIntegrationUserPrivileges,
} from '../src/utils/integration-safety-guard.js';

// Load .env if present
dotenv.config();

// 0. Safety invariant: Never run in production
if (process.env.NODE_ENV === 'production') {
  console.error('❌ FATAL: Integration tests cannot run in production (NODE_ENV=production).');
  process.exit(1);
}

process.env.NODE_ENV = 'test';
process.env.BCRYPT_ROUNDS = '4';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_S3_PUBLIC_BUCKET = 'dummy-integration-public-bucket';
process.env.AWS_S3_PRIVATE_BUCKET = 'dummy-integration-private-bucket';
process.env.AWS_ACCESS_KEY_ID = 'test-dummy-access-key-id';
process.env.AWS_SECRET_ACCESS_KEY = 'test-dummy-secret-access-key';
process.env.CLOUDFRONT_DOMAIN = '';

// Isolate logger writes during integration tests to an ephemeral temporary directory
const testLogDir = mkdtempSync(path.join(os.tmpdir(), 'giri-it-logs-'));
process.env.LOG_DIR = testLogDir;

process.on('exit', () => {
  try {
    rmSync(testLogDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup on exit
  }
});

// 1. Validate Integration URIs and Invariants
const rawIntegrationUri = process.env.MONGODB_INTEGRATION_URI;
const rawDevUri = process.env.MONGODB_URI;
const targetDbName = (process.env.MONGODB_INTEGRATION_DB || 'giri_it_test').trim();
const allowBroadUser = process.env.ALLOW_BROAD_INTEGRATION_USER === 'true';

if (!rawIntegrationUri || !rawDevUri) {
  console.error(
    '\n❌ FATAL: Integration tests require both MONGODB_INTEGRATION_URI and MONGODB_URI.',
  );
  console.error(
    'Please configure your test credentials in .env (see README.md and PROGRESS.md).\n',
  );
  process.exit(1);
}

const { integrationDbName, integrationHost, integrationUser } = validateIntegrationUriAndDb({
  integrationUri: rawIntegrationUri,
  devUri: rawDevUri,
  configuredDbName: targetDbName,
  nodeEnv: process.env.NODE_ENV,
});

// 2. Poison development URI in process.env so nothing can connect to dev DB by accident
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never_connect_it';

// NOTE: The development and integration test databases live on the same Atlas cluster.
// The network guard restricts outbound traffic to Atlas cluster hosts, but cannot separate
// the two databases by IP/host. The strictly restricted MongoDB Atlas database user (e.g. giri_it_tester
// with readWrite on giri_it_test only) combined with the connectionStatus privilege whitelist is the real protection.

// 3. Resolve SRV records and install Atlas-scoped network guard
const allowedHosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::']);
const allowedIps = new Set(['127.0.0.1', '::1', '0.0.0.0', '::']);

if (integrationHost) {
  allowedHosts.add(integrationHost.toLowerCase());
  try {
    const lookupRes = await dns.promises.lookup(integrationHost, { all: true });
    for (const item of lookupRes) {
      allowedIps.add(item.address);
    }
  } catch {
    // Ignore direct host lookup failure if SRV is used
  }

  if (rawIntegrationUri.startsWith('mongodb+srv://')) {
    try {
      const srvRecords = await dns.promises.resolveSrv(`_mongodb._tcp.${integrationHost}`);
      for (const rec of srvRecords) {
        if (rec.name) {
          allowedHosts.add(rec.name.toLowerCase());
          try {
            const ips = await dns.promises.lookup(rec.name, { all: true });
            for (const item of ips) {
              allowedIps.add(item.address);
            }
          } catch {
            // Ignore individual host resolution errors
          }
        }
      }
    } catch (err) {
      console.warn(`⚠️ Warning: DNS SRV resolution for ${integrationHost} failed: ${err.message}`);
    }
  }
}

const isAllowedHostOrIp = (target) => {
  if (!target) return true;
  const t = target.toLowerCase().trim();
  return allowedHosts.has(t) || allowedIps.has(t);
};

// Network Guard: Intercept net.Socket.prototype.connect
const originalNetSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];

  let host = null;
  if (typeof first === 'object' && first !== null) {
    if (first.path) return originalNetSocketConnect.apply(this, args);
    host = first.host || first.hostname || 'localhost';
  } else if (typeof first === 'number' || typeof first === 'string') {
    if (typeof args[1] === 'string' && !args[1].startsWith('/') && !args[1].startsWith('\\\\')) {
      host = args[1];
    } else if (typeof first === 'string' && (first.startsWith('/') || first.startsWith('\\\\'))) {
      return originalNetSocketConnect.apply(this, args);
    } else {
      host = 'localhost';
    }
  }

  if (!isAllowedHostOrIp(host)) {
    throw new Error(
      `[Network Guard] Disallowed connection to external host "${host}". Integration tests may only communicate with the configured MongoDB Atlas cluster.`,
    );
  }

  return originalNetSocketConnect.apply(this, args);
};

// Network Guard: Intercept HTTP and HTTPS
const wrapHttpFunction = (originalFn, protocol) => {
  return function (...args) {
    const url = args[0];
    const options = typeof args[1] === 'object' && args[1] !== null ? args[1] : null;
    let host = null;
    if (typeof url === 'string') {
      try {
        host = new URL(url).hostname;
      } catch {
        host = null;
      }
    } else if (url && typeof url === 'object') {
      host = url.hostname || (url.host ? url.host.split(':')[0] : null);
    }

    if (!host && options) {
      host = options.hostname || (options.host ? options.host.split(':')[0] : null);
    }

    if (!isAllowedHostOrIp(host)) {
      throw new Error(
        `[Network Guard] Disallowed ${protocol} request to external host "${host || 'unknown'}". Integration tests must never make real external API calls.`,
      );
    }

    return originalFn.apply(this, args);
  };
};

http.request = wrapHttpFunction(http.request, 'http');
http.get = wrapHttpFunction(http.get, 'http');
https.request = wrapHttpFunction(https.request, 'https');
https.get = wrapHttpFunction(https.get, 'https');

// 4. In-Memory S3 Stub
export const s3Storage = new Map();
export const resetS3Storage = () => s3Storage.clear();

const originalS3Send = S3Client.prototype.send;
S3Client.prototype.send = async function (command, options) {
  const name = command.constructor?.name;
  const input = command.input || {};

  if (name === 'PutObjectCommand') {
    s3Storage.set(input.Key, input.Body);
    return { ETag: '"mock-etag"' };
  }
  if (name === 'DeleteObjectCommand') {
    s3Storage.delete(input.Key);
    return {};
  }
  if (name === 'HeadObjectCommand') {
    if (s3Storage.has(input.Key)) {
      const data = s3Storage.get(input.Key);
      return {
        ContentLength: Buffer.isBuffer(data) ? data.length : 1024,
        ContentType: input.ContentType || 'image/webp',
      };
    }
    const err = new Error('NotFound');
    err.name = 'NotFound';
    err.$metadata = { httpStatusCode: 404 };
    throw err;
  }
  if (name === 'GetObjectCommand') {
    if (s3Storage.has(input.Key)) {
      return { Body: s3Storage.get(input.Key) };
    }
    const err = new Error('NoSuchKey');
    err.name = 'NoSuchKey';
    err.$metadata = { httpStatusCode: 404 };
    throw err;
  }

  return originalS3Send.apply(this, [command, options]);
};

// 5. In-Memory Email Stub
nodemailer.createTransport = () => ({
  sendMail: async (mailOptions) => ({
    messageId: 'mock-mail-id',
    accepted: [mailOptions.to],
  }),
});

// 6. Connect to MongoDB Atlas (Single Connection)
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

await mongoose.connect(rawIntegrationUri, {
  dbName: integrationDbName,
  autoIndex: false,
  autoCreate: false,
  monitorCommands: true,
});

// 7. Command Monitoring
let totalDriverOps = 0;
let peakOpsPerSec = 0;
const rollingTimestamps = [];

const client = mongoose.connection.getClient();
client.on('commandStarted', () => {
  totalDriverOps++;
  const now = Date.now();
  rollingTimestamps.push(now);
  while (rollingTimestamps.length && rollingTimestamps[0] < now - 1000) {
    rollingTimestamps.shift();
  }
  if (rollingTimestamps.length > peakOpsPerSec) {
    peakOpsPerSec = rollingTimestamps.length;
  }
});

export const getDriverOpsCount = () => totalDriverOps;
export const getPeakOpsPerSec = () => peakOpsPerSec;

// 8. Privilege Check
const connStatus = await mongoose.connection.db
  .admin()
  .command({ connectionStatus: 1, showPrivileges: true });
verifyIntegrationUserPrivileges(connStatus, integrationDbName, allowBroadUser);

// 9. Pre-Run Banner
const startTime = Date.now();
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('🛡️  MONGODB ATLAS INTEGRATION TEST SUITE');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`📡 Cluster Host:    ${integrationHost}`);
console.log(`🎯 Database Name:   ${integrationDbName}`);
console.log(`👤 Auth User:       ${integrationUser}`);
console.log(`🔐 Whitelist Check: PASSED (Restricted to ${integrationDbName})`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

// 10. Pre-clean drop of all collections
await dropAllCollectionsInIntegrationDb(mongoose.connection, integrationDbName, rawDevUri);

// 11. Lifecycle Hooks
beforeEach(() => {
  assert.equal(
    mongoose.connection.name,
    integrationDbName,
    `Database shifted! Active: ${mongoose.connection.name}, Expected: ${integrationDbName}`,
  );
  assert.equal(
    mongoose.connections.length,
    1,
    `Multiple Mongoose connections active: ${mongoose.connections.length}`,
  );
});

after(async () => {
  try {
    await dropAllCollectionsInIntegrationDb(mongoose.connection, integrationDbName, rawDevUri);
  } finally {
    await mongoose.disconnect();
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`🏁 Integration Test Suite Finished in ${elapsedSec}s`);
    console.log(`📊 Total Driver Commands:     ${totalDriverOps}`);
    console.log(`⚡ Peak Driver Commands / Sec: ${peakOpsPerSec}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  }
});
