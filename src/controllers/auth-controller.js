
import { AppError } from '../utils/app-error.js';
import {
  clearRefreshTokenCookie,
  setRefreshTokenCookie,
} from '../utils/refresh-cookie.js';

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

  console.log(`[AUTH][${action}] Request received`, {
    timestamp: new Date().toISOString(),
    method: request.method,
    path: request.path,
  });

  response.once('finish', () => {
    const log =
      response.statusCode >= 400
        ? console.error
        : console.log;

    log(`[AUTH][${action}] Request completed`, {
      statusCode: response.statusCode,
      duration: `${Date.now() - startTime}ms`,
      timestamp: new Date().toISOString(),
    });
  });

  return startTime;
};

const logSuccess = (action, message, data = {}) => {
  console.log(`[AUTH][${action}][SUCCESS] ${message}`, {
    ...data,
    timestamp: new Date().toISOString(),
  });
};

const logError = (action, error, startTime) => {
  console.error(`[AUTH][${action}][FAILED]`, {
    errorCode: error?.code || 'UNKNOWN_ERROR',
    errorName: error?.name || 'Error',
    duration: `${Date.now() - startTime}ms`,
    timestamp: new Date().toISOString(),
  });
};

// ============================================
// 1. REGISTER
// ============================================

export const register = async (request, response) => {
  const startTime = startRequestLog(
    'REGISTER',
    request,
    response,
  );

  try {
    console.log('[AUTH][REGISTER] Calling registerUser service');

    const user = await registerUser(request.body);

    logSuccess('REGISTER', 'User registered successfully', {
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
    logError('REGISTER', error, startTime);
    throw error;
  }
};

// ============================================
// 2. LOGIN
// ============================================

export const login = async (request, response) => {
  const startTime = startRequestLog(
    'LOGIN',
    request,
    response,
  );

  try {
    console.log('[AUTH][LOGIN] Calling loginUser service');

    const session = await loginUser({
      ...request.body,
      deviceInfo: getDeviceInfo(request),
    });

    const isAdmin =
      session.user?.role?.toLowerCase() === 'admin';

    logSuccess('LOGIN', 'Login service completed', {
      userId: session.user?.id,
      role: session.user?.role,
      isAdmin,
      emailVerified: session.user?.emailVerified,
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    console.log('[AUTH][LOGIN] Refresh token cookie set');

    if (isAdmin) {
      console.log('[AUTH][ADMIN LOGIN SUCCESS]', {
        userId: session.user.id,
        role: session.user.role,
        emailVerified: session.user.emailVerified,
        loginTime: new Date().toISOString(),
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
    logError('LOGIN', error, startTime);
    throw error;
  }
};

// ============================================
// 3. REFRESH TOKEN
// ============================================

export const refresh = async (request, response) => {
  const startTime = startRequestLog(
    'REFRESH',
    request,
    response,
  );

  try {
    const refreshToken = request.cookies.refreshToken;

    console.log('[AUTH][REFRESH] Checking refresh token cookie', {
      hasRefreshToken: Boolean(refreshToken),
    });

    if (!refreshToken) {
      console.warn('[AUTH][REFRESH] Refresh token missing');

      throw new AppError(
        'Refresh token is required',
        401,
        'REFRESH_TOKEN_REQUIRED',
      );
    }

    console.log(
      '[AUTH][REFRESH] Calling refreshUserSession service',
    );

    const session = await refreshUserSession({
      refreshToken,
      deviceInfo: getDeviceInfo(request),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    logSuccess('REFRESH', 'Tokens refreshed successfully', {
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    console.log('[AUTH][REFRESH] Refresh token cookie updated');

    return response.status(200).json({
      success: true,
      message: 'Access token refreshed',
      data: {
        accessToken: session.accessToken,
      },
    });
  } catch (error) {
    if (error?.code === 'TOKEN_REUSE_DETECTED') {
      console.warn(
        '[AUTH][REFRESH][SECURITY] Token reuse detected',
      );

      clearRefreshTokenCookie(response);

      console.log(
        '[AUTH][REFRESH] Refresh token cookie cleared',
      );
    }

    logError('REFRESH', error, startTime);
    throw error;
  }
};

// ============================================
// 4. LOGOUT
// ============================================

export const logout = async (request, response) => {
  const startTime = startRequestLog(
    'LOGOUT',
    request,
    response,
  );

  try {
    console.log('[AUTH][LOGOUT] Checking existing session', {
      hasRefreshToken: Boolean(request.cookies.refreshToken),
    });

    console.log(
      '[AUTH][LOGOUT] Calling logoutUserSession service',
    );

    await logoutUserSession(request.cookies.refreshToken);

    console.log('[AUTH][LOGOUT] Logout service completed');

    clearRefreshTokenCookie(response);

    logSuccess('LOGOUT', 'Refresh token cookie cleared');

    return response.status(200).json({
      success: true,
      message: 'Logout successful',
      data: null,
    });
  } catch (error) {
    logError('LOGOUT', error, startTime);
    throw error;
  }
};

// ============================================
// 5. FORGOT PASSWORD
// ============================================

export const forgotPassword = async (request, response) => {
  const startTime = startRequestLog(
    'FORGOT PASSWORD',
    request,
    response,
  );

  try {
    console.log(
      '[AUTH][FORGOT PASSWORD] Calling requestPasswordReset service',
    );

    await requestPasswordReset(request.body.email);

    logSuccess(
      'FORGOT PASSWORD',
      'Password reset request processed',
    );

    return response.status(200).json({
      success: true,
      message:
        'If an account exists for that email, a password reset link has been sent',
      data: null,
    });
  } catch (error) {
    logError('FORGOT PASSWORD', error, startTime);
    throw error;
  }
};

// ============================================
// 6. RESET PASSWORD
// ============================================

export const resetForgottenPassword = async (
  request,
  response,
) => {
  const startTime = startRequestLog(
    'RESET PASSWORD',
    request,
    response,
  );

  try {
    console.log('[AUTH][RESET PASSWORD] Checking request', {
      hasResetToken: Boolean(request.params.token),
    });

    console.log(
      '[AUTH][RESET PASSWORD] Calling resetPassword service',
    );

    await resetPassword({
      resetToken: request.params.token,
      password: request.body.password,
    });

    console.log(
      '[AUTH][RESET PASSWORD] Password reset service completed',
    );

    clearRefreshTokenCookie(response);

    logSuccess(
      'RESET PASSWORD',
      'Password reset completed and refresh cookie cleared',
    );

    return response.status(200).json({
      success: true,
      message:
        'Password reset successfully. Please log in again.',
      data: null,
    });
  } catch (error) {
    logError('RESET PASSWORD', error, startTime);
    throw error;
  }
};

// ============================================
// 7. VERIFY EMAIL
// ============================================

export const verify = async (request, response) => {
  const startTime = startRequestLog(
    'VERIFY EMAIL',
    request,
    response,
  );

  try {
    console.log('[AUTH][VERIFY EMAIL] Checking request', {
      hasVerificationToken: Boolean(request.params.token),
    });

    console.log(
      '[AUTH][VERIFY EMAIL] Calling verifyEmail service',
    );

    await verifyEmail(request.params.token);

    logSuccess(
      'VERIFY EMAIL',
      'Email verified successfully',
    );

    return response.status(200).json({
      success: true,
      message: 'Email verified successfully',
      data: null,
    });
  } catch (error) {
    logError('VERIFY EMAIL', error, startTime);
    throw error;
  }
};

// ============================================
// 8. RESEND VERIFICATION EMAIL
// ============================================

export const resendVerification = async (
  request,
  response,
) => {
  const startTime = startRequestLog(
    'RESEND VERIFICATION',
    request,
    response,
  );

  try {
    console.log(
      '[AUTH][RESEND VERIFICATION] Calling resendVerificationEmail service',
    );

    await resendVerificationEmail(request.body.email);

    logSuccess(
      'RESEND VERIFICATION',
      'Verification email request processed',
    );

    return response.status(200).json({
      success: true,
      message:
        'If an unverified account exists for that email, a verification link has been sent',
      data: null,
    });
  } catch (error) {
    logError('RESEND VERIFICATION', error, startTime);
    throw error;
  }
};

// ============================================
// 9. GOOGLE LOGIN
// ============================================

export const googleLogin = async (request, response) => {
  const startTime = startRequestLog(
    'GOOGLE LOGIN',
    request,
    response,
  );

  try {
    console.log('[AUTH][GOOGLE LOGIN] Checking request', {
      hasGoogleIdToken: Boolean(request.body.idToken),
    });

    console.log(
      '[AUTH][GOOGLE LOGIN] Calling loginWithGoogle service',
    );

    const session = await loginWithGoogle({
      idToken: request.body.idToken,
      deviceInfo: getDeviceInfo(request),
    });

    const isAdmin =
      session.user?.role?.toLowerCase() === 'admin';

    logSuccess('GOOGLE LOGIN', 'Google authentication completed', {
      userId: session.user?.id,
      role: session.user?.role,
      isAdmin,
      emailVerified: session.user?.emailVerified,
      hasAccessToken: Boolean(session.accessToken),
      hasRefreshToken: Boolean(session.refreshToken),
    });

    setRefreshTokenCookie(response, session.refreshToken);

    console.log(
      '[AUTH][GOOGLE LOGIN] Refresh token cookie set',
    );

    if (isAdmin) {
      console.log('[AUTH][ADMIN GOOGLE LOGIN SUCCESS]', {
        userId: session.user.id,
        role: session.user.role,
        loginTime: new Date().toISOString(),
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
    logError('GOOGLE LOGIN', error, startTime);
    throw error;
  }
};
