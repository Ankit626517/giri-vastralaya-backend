import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';

export const notFound = (request, _response, next) => {
  next(new AppError(`Route ${request.originalUrl} was not found`, 404, 'NOT_FOUND'));
};

export const errorHandler = (error, request, response, _next) => {
  const statusCode = error.statusCode ?? 500;
  const isOperational = error.isOperational === true;

  logger.error({
    requestId: request?.id,
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
    errorName: error.name,
    message: error.message || 'Unexpected server error',
    stack: error.stack,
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
