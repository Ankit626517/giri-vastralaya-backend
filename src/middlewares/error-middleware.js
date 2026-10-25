import { AppError } from '../utils/app-error.js';

export const notFound = (request, _response, next) => {
  next(new AppError(`Route ${request.originalUrl} was not found`, 404, 'NOT_FOUND'));
};

export const errorHandler = (error, _request, response, _next) => {
  const statusCode = error.statusCode ?? 500;
  const isOperational = error.isOperational === true;

  response.status(statusCode).json({
    success: false,
    message: isOperational ? error.message : 'Internal server error',
    code: isOperational ? error.code : 'INTERNAL_SERVER_ERROR',
  });
};
