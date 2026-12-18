import { AppError } from '../utils/app-error.js';
import logger from '../utils/logger.js';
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

// ============================================
// COMMON HELPERS
// ============================================

const getDeviceInfo = (request) => ({
  ipAddress: request.ip,
  userAgent: request.get('user-agent'),
});

const startRequestLog = (action, request, response) => {
  const startTime = Date.now();

  logger.debug({
    requestId: request?.id,
    action,
    event: 'AUTH_REQUEST_RECEIVED',
    method: request.method,
    path: request.path,
  });

  response.once('finish', () => {
    const level = response.statusCode >= 400 ? 'warn' : 'info';
    logger[level]({
      requestId: request?.id,
      action,
      event: 'AUTH_REQUEST_COMPLETED',
      statusCode: response.statusCode,
      durationMs: Date.now() - startTime,
    });
  });

  return startTime;
};

const logSuccess = (action, message, request, data = {}) => {
  logger.info({
    requestId: request?.id,
    action,
    event: 'AUTH_SUCCESS',
    message,
    ...data,
  });
};

const logError = (action, error, startTime, request) => {
  const level = error?.isOperational && error.statusCode < 500 ? 'warn' : 'error';
  logger[level]({
    requestId: request?.id,
    action,
    event: 'AUTH_FAILED',
    errorCode: error?.code || 'UNKNOWN_ERROR',
    errorName: error?.name || 'Error',
    durationMs: Date.now() - startTime,
  });
};

// ============================================
// 1. REGISTER
// ============================================

export const register = async (request, response) => {
  const startTime = startRequestLog('REGISTER', request, response);

  try {
    const user = await registerUser(request.body);

    logSuccess('REGISTER', 'User registered successfully', request, {
      userId: user?.id,
      role: user?.role,
      emailVerified: user?.emailVerified,
    });

    return response.status(201).json({
      success: true,
      message: 'Registration successful',
      data: { user },
    });
  } catch (error) {
    logError('REGISTER', error, startTime, request);
    throw error;
  }
};

// ============================================
// 2. LOGIN
// ============================================

export const login = async (request, response) => {
  const startTime = startRequestLog('LOGIN', request, response);

  try {
    const session = await loginUser({
      ...request.body,
      deviceInfo: getDeviceInfo(request),
    });

    const isAdmin = session.user?.role?.toLowerCase() === 'admin';

    logSuccess('LOGIN', 'Login service completed', request, {
      userId: session.user?.id,
      role: session.user?.role,
      isAdmin,
      emailVerified: session.user?.emailVerified,
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    if (isAdmin) {
      logger.info({
        requestId: request?.id,
        action: 'ADMIN_LOGIN_SUCCESS',
        userId: session.user.id,
        role: session.user.role,
        emailVerified: session.user.emailVerified,
      });
    }

    return response.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        accessToken: session.accessToken,
        user: session.user,
      },
    });
  } catch (error) {
    logError('LOGIN', error, startTime, request);
    throw error;
  }
};

// ============================================
// 3. REFRESH TOKEN
// ============================================

export const refresh = async (request, response) => {
  const startTime = startRequestLog('REFRESH', request, response);

  try {
    const refreshToken = request.cookies.refreshToken;

    if (!refreshToken) {
      logger.warn({
        requestId: request?.id,
        action: 'REFRESH',
        event: 'REFRESH_TOKEN_MISSING',
      });

      throw new AppError('Refresh token is required', 401, 'REFRESH_TOKEN_REQUIRED');
    }

    const session = await refreshUserSession({
      refreshToken,
      deviceInfo: getDeviceInfo(request),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    logSuccess('REFRESH', 'Tokens refreshed successfully', request, {
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    return response.status(200).json({
      success: true,
      message: 'Access token refreshed',
      data: {
        accessToken: session.accessToken,
      },
    });
  } catch (error) {
    if (error?.code === 'TOKEN_REUSE_DETECTED') {
      logger.warn({
        requestId: request?.id,
        action: 'REFRESH',
        event: 'TOKEN_REUSE_DETECTED',
      });

      clearRefreshTokenCookie(response);
    }

    logError('REFRESH', error, startTime, request);
    throw error;
  }
};

// ============================================
// 4. LOGOUT
// ============================================

export const logout = async (request, response) => {
  const startTime = startRequestLog('LOGOUT', request, response);

  try {
    await logoutUserSession(request.cookies.refreshToken);

    clearRefreshTokenCookie(response);

    logSuccess('LOGOUT', 'Refresh token cookie cleared', request);

    return response.status(200).json({
      success: true,
      message: 'Logout successful',
      data: null,
    });
  } catch (error) {
    logError('LOGOUT', error, startTime, request);
    throw error;
  }
};

// ============================================
// 5. FORGOT PASSWORD
// ============================================

export const forgotPassword = async (request, response) => {
  const startTime = startRequestLog('FORGOT_PASSWORD', request, response);

  try {
    await requestPasswordReset(request.body.email);

    logSuccess('FORGOT_PASSWORD', 'Password reset request processed', request);

    return response.status(200).json({
      success: true,
      message: 'If an account exists for that email, a password reset link has been sent',
      data: null,
    });
  } catch (error) {
    logError('FORGOT_PASSWORD', error, startTime, request);
    throw error;
  }
};

// ============================================
// 6. RESET PASSWORD
// ============================================

export const resetForgottenPassword = async (request, response) => {
  const startTime = startRequestLog('RESET_PASSWORD', request, response);

  try {
    await resetPassword({
      resetToken: request.params.token,
      password: request.body.password,
    });

    clearRefreshTokenCookie(response);

    logSuccess('RESET_PASSWORD', 'Password reset completed and refresh cookie cleared', request);

    return response.status(200).json({
      success: true,
      message: 'Password reset successfully. Please log in again.',
      data: null,
    });
  } catch (error) {
    logError('RESET_PASSWORD', error, startTime, request);
    throw error;
  }
};

// ============================================
// 7. VERIFY EMAIL
// ============================================

export const verify = async (request, response) => {
  const startTime = startRequestLog('VERIFY_EMAIL', request, response);

  try {
    await verifyEmail(request.params.token);

    logSuccess('VERIFY_EMAIL', 'Email verified successfully', request);

    return response.status(200).json({
      success: true,
      message: 'Email verified successfully',
      data: null,
    });
  } catch (error) {
    logError('VERIFY_EMAIL', error, startTime, request);
    throw error;
  }
};

// ============================================
// 8. RESEND VERIFICATION EMAIL
// ============================================

export const resendVerification = async (request, response) => {
  const startTime = startRequestLog('RESEND_VERIFICATION', request, response);

  try {
    await resendVerificationEmail(request.body.email);

    logSuccess('RESEND_VERIFICATION', 'Verification email request processed', request);

    return response.status(200).json({
      success: true,
      message: 'If an unverified account exists for that email, a verification link has been sent',
      data: null,
    });
  } catch (error) {
    logError('RESEND_VERIFICATION', error, startTime, request);
    throw error;
  }
};

// ============================================
// 9. GOOGLE LOGIN
// ============================================

export const googleLogin = async (request, response) => {
  const startTime = startRequestLog('GOOGLE_LOGIN', request, response);

  try {
    const session = await loginWithGoogle({
      idToken: request.body.idToken,
      deviceInfo: getDeviceInfo(request),
    });

    const isAdmin = session.user?.role?.toLowerCase() === 'admin';

    logSuccess('GOOGLE_LOGIN', 'Google authentication completed', request, {
      userId: session.user?.id,
      role: session.user?.role,
      isAdmin,
      emailVerified: session.user?.emailVerified,
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    if (isAdmin) {
      logger.info({
        requestId: request?.id,
        action: 'ADMIN_GOOGLE_LOGIN_SUCCESS',
        userId: session.user.id,
        role: session.user.role,
      });
    }

    return response.status(200).json({
      success: true,
      message: 'Google login successful',
      data: {
        accessToken: session.accessToken,
        user: session.user,
      },
    });
  } catch (error) {
    logError('GOOGLE_LOGIN', error, startTime, request);
    throw error;
  }
};
