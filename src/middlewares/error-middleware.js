import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';

export const notFound = (request, _response, next) => {
  next(new AppError(`Route ${request.originalUrl} was not found`, 404, 'NOT_FOUND'));
};

export const errorHandler = (error, _request, response, _next) => {
  const statusCode = error.statusCode ?? 500;
  const isOperational = error.isOperational === true;

  logger.error({
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
    errorName: error.name,
    message: isOperational ? error.message : 'Unexpected server error',
    statusCode,
  });

  const payload = {
    success: false,
    message: isOperational ? error.message : 'Internal server error',
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
  };

  if (isOperational && error.errors) {
    payload.errors = error.errors;
  }

  response.status(statusCode).json(payload);
};
