import morgan from 'morgan';

import logger from '../utils/logger.js';

export const sanitizeRequestPath = (request) => {
  const rawPath = new URL(request.originalUrl || request.url || '/', 'http://localhost').pathname;

  return rawPath
    .replace(/\/reset-password\/[^/?#]+/gi, '/reset-password/:token')
    .replace(/\/verify-email\/[^/?#]+/gi, '/verify-email/:token')
    .replace(/\/sessions\/[^/?#]+/gi, '/sessions/:id');
};

export const getRequestLogMessage = (tokens, request, response) => {
  const safePath = sanitizeRequestPath(request);

  return [
    `[${request.id || '-'}]`,
    tokens.method(request, response),
    safePath,
    tokens.status(request, response),
    `${tokens['response-time'](request, response)} ms`,
  ].join(' ');
};

export const createRequestLogger = (options = {}) =>
  morgan(getRequestLogMessage, {
    stream: options.stream || {
      write: (message) => logger.http(message.trim()),
    },
  });

export const requestLogger = createRequestLogger();

