import morgan from 'morgan';

import logger from '../utils/logger.js';

const requestFormat = (tokens, request, response) => {
  const path = new URL(request.originalUrl, 'http://localhost').pathname;

  return [
    `[${request.id || '-'}]`,
    tokens.method(request, response),
    path,
    tokens.status(request, response),
    `${tokens['response-time'](request, response)} ms`,
  ].join(' ');
};

export const requestLogger = morgan(requestFormat, {
  stream: {
    write: (message) => logger.http(message.trim()),
  },
});
