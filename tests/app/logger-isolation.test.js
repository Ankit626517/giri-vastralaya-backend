import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import winston from 'winston';

import { getLogDirectory } from '../../src/utils/logger.js';

test('getLogDirectory respects LOG_DIR env variable and defaults correctly across environments', () => {
  const originalLogDir = process.env.LOG_DIR;
  const originalNodeEnv = process.env.NODE_ENV;

  try {
    // 1. Explicit LOG_DIR override
    process.env.LOG_DIR = './custom-log-dir';
    assert.equal(getLogDirectory(), path.resolve('./custom-log-dir'));

    // 2. Empty string or whitespace falls through
    process.env.LOG_DIR = '   ';
    process.env.NODE_ENV = 'test';
    assert.equal(getLogDirectory(), path.join(os.tmpdir(), 'giri-logs-test'));

    // 3. NODE_ENV === 'test' without LOG_DIR -> isolated temporary dir
    delete process.env.LOG_DIR;
    process.env.NODE_ENV = 'test';
    assert.equal(getLogDirectory(), path.join(os.tmpdir(), 'giri-logs-test'));

    // 4. NODE_ENV === 'development' or 'production' without LOG_DIR -> project 'logs' directory
    delete process.env.LOG_DIR;
    process.env.NODE_ENV = 'production';
    assert.equal(getLogDirectory(), path.resolve('logs'));

    process.env.NODE_ENV = 'development';
    assert.equal(getLogDirectory(), path.resolve('logs'));
  } finally {
    if (originalLogDir !== undefined) {
      process.env.LOG_DIR = originalLogDir;
    } else {
      delete process.env.LOG_DIR;
    }
    process.env.NODE_ENV = originalNodeEnv;
  }
});

test('Logger writes to isolated directory and cleans up without modifying root logs directory', async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'giri-custom-log-test-'));
  const rootCombined = path.resolve('logs', 'combined.log');
  const rootCombinedMtimeBefore = existsSync(rootCombined)
    ? (await import('node:fs')).statSync(rootCombined).mtimeMs
    : null;

  try {
    // Create an isolated logger instance targeted at the temp directory
    const testLogger = winston.createLogger({
      level: 'debug',
      format: winston.format.json(),
      transports: [
        new winston.transports.File({
          filename: path.join(tempDir, 'error.log'),
          level: 'error',
        }),
        new winston.transports.File({
          filename: path.join(tempDir, 'combined.log'),
        }),
      ],
    });

    testLogger.info('Test info message for isolated directory');
    testLogger.error('Test error message for isolated directory');

    // Wait a brief tick for file write flush
    await new Promise((resolve) => setTimeout(resolve, 80));

    // Verify temp files were created and contain logged data
    const tempCombined = path.join(tempDir, 'combined.log');
    const tempError = path.join(tempDir, 'error.log');

    assert.equal(existsSync(tempCombined), true);
    assert.equal(existsSync(tempError), true);

    const combinedContent = readFileSync(tempCombined, 'utf8');
    assert.match(combinedContent, /Test info message for isolated directory/);

    const errorContent = readFileSync(tempError, 'utf8');
    assert.match(errorContent, /Test error message for isolated directory/);

    // Verify root logs/combined.log was NOT touched
    if (rootCombinedMtimeBefore !== null) {
      const rootCombinedMtimeAfter = (await import('node:fs')).statSync(rootCombined).mtimeMs;
      assert.equal(
        rootCombinedMtimeAfter,
        rootCombinedMtimeBefore,
        'Root logs/ directory must remain untouched by test runs',
      );
    }
  } finally {
    // Clean up temporary directory
    rmSync(tempDir, { recursive: true, force: true });
    assert.equal(existsSync(tempDir), false, 'Temporary log directory must be cleaned up');
  }
});
