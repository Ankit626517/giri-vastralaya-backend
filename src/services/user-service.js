import Session from '../models/session-model.js';
import User from '../models/user-model.js';
import { processDirectImageUpload } from './image-processing-service.js';
import { deleteObject } from './s3-service.js';
import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
import { hashToken } from '../utils/token.js';

const toProfileUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  avatarKey: user.avatarKey,
  bodyMeasurements: user.bodyMeasurements,
  emailVerified: user.emailVerified,
});

export const getProfile = (user) => toProfileUser(user);

export const updateProfile = async (userId, updates) => {
  const user = await User.findOneAndUpdate(
    { _id: userId, isDeleted: false, blocked: false },
    { $set: updates },
    { returnDocument: 'after', runValidators: true },
  );

  if (!user || user.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  return toProfileUser(user);
};

export const updateUserAvatar = async (userId, buffer, skipConcurrencyGate = false) => {
  const existingUser = await User.findOne({ _id: userId, isDeleted: false, blocked: false });
  if (!existingUser || existingUser.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  const oldAvatarKey = existingUser.avatarKey;

  const result = await processDirectImageUpload({
    buffer,
    profileName: 'avatar',
    userId,
    skipConcurrencyGate,
  });

  const updatedUser = await User.findOneAndUpdate(
    { _id: userId, isDeleted: false, blocked: false },
    { $set: { avatarKey: result.primaryKey } },
    { returnDocument: 'after', runValidators: true },
  );

  if (!updatedUser || updatedUser.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  if (oldAvatarKey && oldAvatarKey !== result.primaryKey) {
    try {
      await deleteObject({ key: oldAvatarKey, isPrivate: false });
    } catch (error) {
      logger.error({
        code: 'AVATAR_CLEANUP_FAILED',
        message: `Failed to delete old avatar ${oldAvatarKey}: ${error.message}`,
      });
    }
  }

  return {
    user: toProfileUser(updatedUser),
    avatarUrl: result.previewUrls.avatar,
  };
};

export const deleteUserAvatar = async (userId) => {
  const existingUser = await User.findOne({ _id: userId, isDeleted: false, blocked: false });
  if (!existingUser || existingUser.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  const oldAvatarKey = existingUser.avatarKey;

  const updatedUser = await User.findOneAndUpdate(
    { _id: userId, isDeleted: false, blocked: false },
    { $set: { avatarKey: null } },
    { returnDocument: 'after', runValidators: true },
  );

  if (!updatedUser || updatedUser.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  if (oldAvatarKey) {
    try {
      await deleteObject({ key: oldAvatarKey, isPrivate: false });
    } catch (error) {
      logger.error({
        code: 'AVATAR_CLEANUP_FAILED',
        message: `Failed to delete old avatar ${oldAvatarKey}: ${error.message}`,
      });
    }
  }

  return {
    user: toProfileUser(updatedUser),
  };
};

export const changePassword = async ({ userId, currentPassword, newPassword }) => {
  const user = await User.findOne({ _id: userId, isDeleted: false }).select('+password');

  if (!user || user.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  if (!(await user.comparePassword(currentPassword))) {
    throw new AppError('Current password is incorrect', 401, 'INVALID_CURRENT_PASSWORD');
  }

  user.password = newPassword;
  await user.save();
  await Session.updateMany({ user: user.id, revoked: false }, { $set: { revoked: true } });
};

export const listActiveSessions = async ({ userId, currentRefreshToken }) => {
  const currentTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;

  const sessions = await Session.find({
    user: userId,
    revoked: false,
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 });

  return sessions.map((session) => ({
    id: session.id,
    deviceInfo: session.deviceInfo,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    isCurrent: Boolean(currentTokenHash && session.tokenHash === currentTokenHash),
  }));
};

export const revokeUserSession = async ({ userId, sessionId, currentRefreshToken }) => {
  const session = await Session.findOneAndUpdate(
    { _id: sessionId, user: userId, revoked: false },
    { $set: { revoked: true } },
    { returnDocument: 'after' },
  );

  if (!session) {
    throw new AppError('Session not found', 404, 'SESSION_NOT_FOUND');
  }

  const currentTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;
  const wasCurrentSession = Boolean(currentTokenHash && session.tokenHash === currentTokenHash);

  return { wasCurrentSession };
};

export const revokeOtherUserSessions = async ({ userId, currentRefreshToken }) => {
  const currentTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;

  const filter = {
    user: userId,
    revoked: false,
  };

  if (currentTokenHash) {
    filter.tokenHash = { $ne: currentTokenHash };
  }

  const result = await Session.updateMany(filter, { $set: { revoked: true } });

  return { revokedCount: result.modifiedCount };
};
