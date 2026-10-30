import { clearRefreshTokenCookie } from '../utils/refresh-cookie.js';
import {
  changePassword,
  deleteUserAvatar,
  getProfile,
  listActiveSessions,
  revokeOtherUserSessions,
  revokeUserSession,
  updateProfile,
  updateUserAvatar,
} from '../services/user-service.js';

export const getCurrentUserProfile = async (request, response) => {
  response.status(200).json({
    success: true,
    message: 'Profile retrieved successfully',
    data: { user: getProfile(request.user) },
  });
};

export const updateCurrentUserProfile = async (request, response) => {
  const user = await updateProfile(request.user.id, request.body);

  response.status(200).json({
    success: true,
    message: 'Profile updated successfully',
    data: { user },
  });
};

export const updateCurrentUserAvatar = async (request, response) => {
  const result = await updateUserAvatar(
    request.user.id,
    request.file.buffer,
    Boolean(request.concurrencyGateAcquired),
  );

  response.status(200).json({
    success: true,
    message: 'Avatar updated successfully',
    data: result,
  });
};

export const deleteCurrentUserAvatar = async (request, response) => {
  const result = await deleteUserAvatar(request.user.id);

  response.status(200).json({
    success: true,
    message: 'Avatar deleted successfully',
    data: result,
  });
};

export const changeCurrentUserPassword = async (request, response) => {
  await changePassword({ userId: request.user.id, ...request.body });
  clearRefreshTokenCookie(response);

  response.status(200).json({
    success: true,
    message: 'Password changed successfully. Please log in again.',
    data: null,
  });
};

export const getUserSessions = async (request, response) => {
  const sessions = await listActiveSessions({
    userId: request.user.id,
    currentRefreshToken: request.cookies.refreshToken,
  });

  response.status(200).json({
    success: true,
    message: 'Active sessions retrieved successfully',
    data: { sessions },
  });
};

export const deleteUserSession = async (request, response) => {
  const result = await revokeUserSession({
    userId: request.user.id,
    sessionId: request.params.id,
    currentRefreshToken: request.cookies.refreshToken,
  });

  if (result.wasCurrentSession) {
    clearRefreshTokenCookie(response);
  }

  response.status(200).json({
    success: true,
    message: 'Session revoked successfully',
    data: null,
  });
};

export const deleteOtherUserSessions = async (request, response) => {
  const result = await revokeOtherUserSessions({
    userId: request.user.id,
    currentRefreshToken: request.cookies.refreshToken,
  });

  response.status(200).json({
    success: true,
    message: 'All other sessions revoked successfully',
    data: { revokedCount: result.revokedCount },
  });
};
