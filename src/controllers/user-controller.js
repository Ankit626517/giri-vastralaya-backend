import { clearRefreshTokenCookie } from '../utils/refresh-cookie.js';
import {
  changePassword,
  getProfile,
  updateProfile,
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

export const changeCurrentUserPassword = async (request, response) => {
  await changePassword({ userId: request.user.id, ...request.body });
  clearRefreshTokenCookie(response);

  response.status(200).json({
    success: true,
    message: 'Password changed successfully. Please log in again.',
    data: null,
  });
};
