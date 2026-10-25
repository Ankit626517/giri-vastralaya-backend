import { AppError } from '../utils/app-error.js';
import { clearRefreshTokenCookie, setRefreshTokenCookie } from '../utils/refresh-cookie.js';
import {
  loginUser,
  logoutUserSession,
  refreshUserSession,
  registerUser,
} from '../services/auth-service.js';

const getDeviceInfo = (request) => ({
  ipAddress: request.ip,
  userAgent: request.get('user-agent'),
});

export const register = async (request, response) => {
  const user = await registerUser(request.body);

  response.status(201).json({
    success: true,
    message: 'Registration successful',
    data: { user },
  });
};

export const login = async (request, response) => {
  const session = await loginUser({ ...request.body, deviceInfo: getDeviceInfo(request) });

  setRefreshTokenCookie(response, session.refreshToken);

  response.status(200).json({
    success: true,
    message: 'Login successful',
    data: {
      accessToken: session.accessToken,
      user: session.user,
    },
  });
};

export const refresh = async (request, response) => {
  const refreshToken = request.cookies.refreshToken;

  if (!refreshToken) {
    throw new AppError('Refresh token is required', 401, 'REFRESH_TOKEN_REQUIRED');
  }

  const session = await refreshUserSession({ refreshToken, deviceInfo: getDeviceInfo(request) });

  setRefreshTokenCookie(response, session.refreshToken);

  response.status(200).json({
    success: true,
    message: 'Access token refreshed',
    data: { accessToken: session.accessToken },
  });
};

export const logout = async (request, response) => {
  await logoutUserSession(request.cookies.refreshToken);
  clearRefreshTokenCookie(response);

  response.status(200).json({
    success: true,
    message: 'Logout successful',
    data: null,
  });
};
