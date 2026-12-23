import cors from 'cors';
import hpp from 'hpp';
import mongoSanitize from 'express-mongo-sanitize';
import rateLimit from 'express-rate-limit';

import { AppError } from '../utils/app-error.js';

const getPositiveInteger = (name, fallback) => {
  const value = process.env[name];
  const parsedValue = Number(value);

  return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : fallback;
};

const getAllowedOrigins = () => [process.env.CLIENT_URL, process.env.ADMIN_URL].filter(Boolean);

export const corsMiddleware = cors({
  credentials: true,
  origin: (origin, callback) => {
    if (!origin || getAllowedOrigins().includes(origin)) {
      return callback(null, true);
    }

    return callback(new AppError('Origin is not allowed', 403, 'CORS_ORIGIN_DENIED'));
  },
});

export const rateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('RATE_LIMIT_MAX_REQUESTS', 100),
  standardHeaders: 'draft-8',
  windowMs: getPositiveInteger('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  handler: (_request, _response, next) => {
    next(new AppError('Too many requests, please try again later', 429, 'RATE_LIMITED'));
  },
});

export const authRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('AUTH_RATE_LIMIT_MAX_REQUESTS', 10),
  standardHeaders: 'draft-8',
  windowMs: getPositiveInteger('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many authentication attempts, please try again later',
        429,
        'AUTH_RATE_LIMITED',
      ),
    );
  },
});

export const refreshRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('REFRESH_RATE_LIMIT_MAX_REQUESTS', 30),
  standardHeaders: 'draft-8',
  windowMs: getPositiveInteger('REFRESH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many token refresh attempts, please try again later',
        429,
        'AUTH_RATE_LIMITED',
      ),
    );
  },
});

export const uploadRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('UPLOAD_RATE_LIMIT_MAX_REQUESTS', 20),
  standardHeaders: 'draft-8',
  windowMs: getPositiveInteger('UPLOAD_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  handler: (_request, _response, next) => {
    next(
      new AppError('Too many upload requests, please try again later', 429, 'UPLOAD_RATE_LIMITED'),
    );
  },
});

export const adminUploadRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('ADMIN_UPLOAD_RATE_LIMIT_MAX_REQUESTS', 50),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('ADMIN_UPLOAD_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError('Too many upload requests, please try again later', 429, 'UPLOAD_RATE_LIMITED'),
    );
  },
});

export const avatarUploadRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('AVATAR_UPLOAD_RATE_LIMIT_MAX_REQUESTS', 10),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('AVATAR_UPLOAD_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many avatar upload attempts, please try again later',
        429,
        'UPLOAD_RATE_LIMITED',
      ),
    );
  },
});

export const imageProcessingRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('IMAGE_PROCESSING_RATE_LIMIT_MAX_REQUESTS', 10),
  standardHeaders: 'draft-8',
  windowMs: getPositiveInteger('IMAGE_PROCESSING_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many image processing requests, please try again later',
        429,
        'IMAGE_PROCESSING_RATE_LIMITED',
      ),
    );
  },
});

export const paymentInitiationRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('PAYMENT_INITIATION_RATE_LIMIT_MAX_REQUESTS', 20),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('PAYMENT_INITIATION_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many payment initiation attempts, please try again later',
        429,
        'PAYMENT_RATE_LIMITED',
      ),
    );
  },
});

export const paymentVerificationRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('PAYMENT_VERIFICATION_RATE_LIMIT_MAX_REQUESTS', 30),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('PAYMENT_VERIFICATION_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many payment verification attempts, please try again later',
        429,
        'PAYMENT_RATE_LIMITED',
      ),
    );
  },
});

export const cancellationRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('CANCELLATION_RATE_LIMIT_MAX_REQUESTS', 20),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('CANCELLATION_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many cancellation requests, please try again later',
        429,
        'CANCELLATION_RATE_LIMITED',
      ),
    );
  },
});

export const notificationMutationRateLimitMiddleware = rateLimit({
  legacyHeaders: false,
  limit: getPositiveInteger('NOTIFICATION_RATE_LIMIT_MAX_REQUESTS', 60),
  standardHeaders: 'draft-8',
  validate: { default: true, keyGeneratorIpFallback: false },
  windowMs: getPositiveInteger('NOTIFICATION_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  keyGenerator: (request) => request.user?.id || request.ip,
  handler: (_request, _response, next) => {
    next(
      new AppError(
        'Too many notification update requests, please try again later',
        429,
        'NOTIFICATION_RATE_LIMITED',
      ),
    );
  },
});

export const requestSanitizers = [mongoSanitize(), hpp()];
