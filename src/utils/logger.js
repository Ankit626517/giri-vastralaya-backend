import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import winston from 'winston';

export const getLogDirectory = () => {
  if (process.env.LOG_DIR && process.env.LOG_DIR.trim()) {
    return path.resolve(process.env.LOG_DIR.trim());
  }
  if (process.env.NODE_ENV === 'test') {
    return path.join(os.tmpdir(), 'giri-logs-test');
  }
  return path.resolve('logs');
};

const logDirectory = getLogDirectory();

mkdirSync(logDirectory, { recursive: true });

const logger = winston.createLogger({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    new winston.transports.File({
      filename: path.join(logDirectory, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true,
    }),
    new winston.transports.File({
      filename: path.join(logDirectory, 'combined.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true,
    }),
  ],
});

export default logger;
