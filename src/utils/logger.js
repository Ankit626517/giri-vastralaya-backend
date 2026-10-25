import { mkdirSync } from 'node:fs';
import path from 'node:path';

import winston from 'winston';

const logDirectory = path.resolve('logs');

mkdirSync(logDirectory, { recursive: true });

const logger = winston.createLogger({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    new winston.transports.File({
      filename: path.join(logDirectory, 'error.log'),
      level: 'error',
    }),
    new winston.transports.File({ filename: path.join(logDirectory, 'combined.log') }),
  ],
});

export default logger;
