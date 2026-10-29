import User from '../models/user-model.js';
import { AppError } from '../utils/app-error.js';
import { asyncHandler } from '../utils/async-handler.js';
import { verifyAccessToken } from '../utils/token.js';

export const protect = asyncHandler(async (request, _response, next) => {
  const authorization = request.get('authorization');

  if (!authorization?.startsWith('Bearer ')) {
    throw new AppError('Authentication is required', 401, 'AUTHENTICATION_REQUIRED');
  }

  let payload;

  try {
    payload = verifyAccessToken(authorization.slice('Bearer '.length));
  } catch {
    throw new AppError('Access token is invalid or expired', 401, 'INVALID_ACCESS_TOKEN');
  }

  const user = await User.findOne({ _id: payload.sub, isDeleted: false });

  if (!user || user.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  request.user = user;
  next();
});

export const authorize =
  (...roles) =>
  (request, _response, next) => {
    if (!request.user) {
      return next(new AppError('Authentication is required', 401, 'AUTHENTICATION_REQUIRED'));
    }

    if (!roles.includes(request.user.role)) {
      return next(new AppError('You are not allowed to perform this action', 403, 'FORBIDDEN'));
    }

    return next();
  };

export const requireEmailVerified = (request, _response, next) => {
  if (!request.user) {
    return next(new AppError('Authentication is required', 401, 'AUTHENTICATION_REQUIRED'));
  }

  if (!request.user.emailVerified) {
    return next(
      new AppError(
        'Email verification is required to access this resource',
        403,
        'EMAIL_NOT_VERIFIED',
      ),
    );
  }

  return next();
};
