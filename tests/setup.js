import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import mongoose from 'mongoose';

// 0. Isolate logger writes during tests to an ephemeral temporary directory
const testLogDir = mkdtempSync(path.join(os.tmpdir(), 'giri-test-logs-'));
process.env.LOG_DIR = testLogDir;

process.on('exit', () => {
  try {
    rmSync(testLogDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup on exit
  }
});

// 1. Force safe dummy environment variables for tests before any app module or dotenv loads
process.env.NODE_ENV = 'test';
process.env.BCRYPT_ROUNDS = '4';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27018/unreachable_test_db';
delete process.env.MONGODB_INTEGRATION_URI;
delete process.env.MONGODB_INTEGRATION_DB;
delete process.env.ALLOW_BROAD_INTEGRATION_USER;
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_S3_PUBLIC_BUCKET = 'dummy-test-public-bucket';
process.env.AWS_S3_PRIVATE_BUCKET = 'dummy-test-private-bucket';
process.env.AWS_ACCESS_KEY_ID = 'test-dummy-access-key-id';
process.env.AWS_SECRET_ACCESS_KEY = 'test-dummy-secret-access-key';
process.env.CLOUDFRONT_DOMAIN = '';

// 2. Guarantee Mongoose never creates or alters indexes during tests
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

// 3. Network Guard: Block any outgoing connection to non-loopback hosts
const isLoopbackHost = (host) => {
  if (!host) return true; // defaults to localhost in node
  const n = host.toLowerCase().trim();
  return n === 'localhost' || n === '127.0.0.1' || n === '::1' || n === '0.0.0.0' || n === '::';
};

// Intercept net.Socket.prototype.connect
const originalNetSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];

  let host = null;
  if (typeof first === 'object' && first !== null) {
    if (first.path) {
      return originalNetSocketConnect.apply(this, args);
    }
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

  if (!isLoopbackHost(host)) {
    throw new Error(
      `[Network Guard] Disallowed connection to external host "${host}". Tests must never make real network calls.`,
    );
  }

  return originalNetSocketConnect.apply(this, args);
};

// Intercept http.request, http.get, https.request, https.get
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

    if (!isLoopbackHost(host)) {
      throw new Error(
        `[Network Guard] Disallowed ${protocol} request to external host "${host || 'unknown'}". Tests must never make real network calls.`,
      );
    }

    return originalFn.apply(this, args);
  };
};

http.request = wrapHttpFunction(http.request, 'http');
http.get = wrapHttpFunction(http.get, 'http');
https.request = wrapHttpFunction(https.request, 'https');
https.get = wrapHttpFunction(https.get, 'https');
