import { AppError } from '../utils/app-error.js';
import { clearRefreshTokenCookie, setRefreshTokenCookie } from '../utils/refresh-cookie.js';
import {
  requestPasswordReset,
  loginUser,
  loginWithGoogle,
  logoutUserSession,
  refreshUserSession,
  registerUser,
  resendVerificationEmail,
  resetPassword,
  verifyEmail,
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

  try {
    const session = await refreshUserSession({ refreshToken, deviceInfo: getDeviceInfo(request) });

    setRefreshTokenCookie(response, session.refreshToken);

    response.status(200).json({
      success: true,
      message: 'Access token refreshed',
      data: { accessToken: session.accessToken },
    });
  } catch (error) {
    if (error?.code === 'TOKEN_REUSE_DETECTED') {
      clearRefreshTokenCookie(response);
    }
    throw error;
  }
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

export const forgotPassword = async (request, response) => {
  await requestPasswordReset(request.body.email);

  response.status(200).json({
    success: true,
    message: 'If an account exists for that email, a password reset link has been sent',
    data: null,
  });
};

export const resetForgottenPassword = async (request, response) => {
  await resetPassword({ resetToken: request.params.token, password: request.body.password });
  clearRefreshTokenCookie(response);

  response.status(200).json({
    success: true,
    message: 'Password reset successfully. Please log in again.',
    data: null,
  });
};

export const verify = async (request, response) => {
  await verifyEmail(request.params.token);

  response.status(200).json({
    success: true,
    message: 'Email verified successfully',
    data: null,
  });
};

export const resendVerification = async (request, response) => {
  await resendVerificationEmail(request.body.email);

  response.status(200).json({
    success: true,
    message: 'If an unverified account exists for that email, a verification link has been sent',
    data: null,
  });
};

export const googleLogin = async (request, response) => {
  const session = await loginWithGoogle({
    idToken: request.body.idToken,
    deviceInfo: getDeviceInfo(request),
  });

  setRefreshTokenCookie(response, session.refreshToken);

  response.status(200).json({
    success: true,
    message: 'Google login successful',
    data: {
      accessToken: session.accessToken,
      user: session.user,
    },
  });
};
