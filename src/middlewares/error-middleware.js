import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { sanitizeRequestPath } from './request-logger-middleware.js';

export const scrubSensitiveMessage = (text) => {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\/reset-password\/[^/\s?#]+/gi, '/reset-password/:token')
    .replace(/\/verify-email\/[^/\s?#]+/gi, '/verify-email/:token');
};

export const notFound = (request, _response, next) => {
  const safePath = sanitizeRequestPath(request);
  next(new AppError(`Route ${safePath} was not found`, 404, 'NOT_FOUND'));
};

export const errorHandler = (error, request, response, _next) => {
  const statusCode = error.statusCode ?? 500;
  const isOperational = error.isOperational === true;

  logger.error({
    requestId: request?.id,
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
    errorName: error.name,
    message: scrubSensitiveMessage(error.message) || 'Unexpected server error',
    stack: scrubSensitiveMessage(error.stack),
    statusCode,
  });

  const payload = {
    success: false,
    message: isOperational ? error.message : 'Internal server error',
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
  };

  if (request?.id) {
    payload.requestId = request.id;
  }

  if (isOperational && error.errors) {
    payload.errors = error.errors;
  }

  response.status(statusCode).json(payload);
};
