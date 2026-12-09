import crypto from 'node:crypto';

import {
  getClientUrl,
  getEmailVerificationExpiresInMilliseconds,
  getLockoutDurationInMilliseconds,
  getMaxLoginAttempts,
  getPasswordResetExpiresInMilliseconds,
  getRefreshTokenReuseGraceWindowMs,
} from '../config/env.js';
import { AppError } from '../utils/app-error.js';
import Session from '../models/session-model.js';
import User from '../models/user-model.js';
import emailService from './email-service.js';
import googleAuthService from './google-auth-service.js';
import logger from '../utils/logger.js';
import {
  createAccessToken,
  createRefreshToken,
  getTokenExpiryDate,
  hashToken,
  verifyRefreshToken,
} from '../utils/token.js';

const toPublicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  emailVerified: user.emailVerified,
});

export const registerUser = async ({ name, email, password, phone }) => {
  const existingUser = await User.findOne({ email, isDeleted: false });

  if (existingUser) {
    throw new AppError('An account already exists for this email', 409, 'EMAIL_ALREADY_EXISTS');
  }

  const verificationToken = crypto.randomBytes(32).toString('hex');
  const emailVerificationTokenHash = hashToken(verificationToken);
  const emailVerificationExpiresAt = new Date(
    Date.now() + getEmailVerificationExpiresInMilliseconds(),
  );

  let user;

  try {
    user = await User.create({
      name,
      email,
      password,
      phone,
      emailVerificationTokenHash,
      emailVerificationExpiresAt,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new AppError('An account already exists for this email', 409, 'EMAIL_ALREADY_EXISTS');
    }

    throw error;
  }

  try {
    const verificationUrl = new URL(
      `/verify-email/${verificationToken}`,
      getClientUrl(),
    ).toString();
    await emailService.sendVerificationEmail({ recipient: user.email, verificationUrl });
  } catch {
    logger.error({
      code: 'EMAIL_VERIFICATION_SEND_FAILED',
      message: 'Email verification link could not be sent during registration',
    });
  }

  return toPublicUser(user);
};

const createSession = async (user, deviceInfo) => {
  const refreshToken = createRefreshToken(user);

  await Session.create({
    user: user.id,
    tokenHash: hashToken(refreshToken),
    deviceInfo,
    expiresAt: getTokenExpiryDate(refreshToken),
  });

  return refreshToken;
};

const invalidRefreshToken = () =>
  new AppError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');

export const loginUser = async ({ email, password, deviceInfo }) => {
  const genericCredentialsError = () =>
    new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');

  const user = await User.findOne({ email, isDeleted: false }).select('+password');

  if (!user || user.blocked) {
    throw genericCredentialsError();
  }

  const now = new Date();
  if (user.lockUntil && user.lockUntil > now) {
    throw genericCredentialsError();
  }

  if (user.lockUntil && user.lockUntil <= now) {
    user.lockUntil = undefined;
    user.loginAttempts = 0;
  }

  const isPasswordValid = await user.comparePassword(password);
  if (!isPasswordValid) {
    user.loginAttempts = (user.loginAttempts || 0) + 1;
    if (user.loginAttempts >= getMaxLoginAttempts()) {
      user.lockUntil = new Date(Date.now() + getLockoutDurationInMilliseconds());
    }
    if (typeof user.save === 'function') {
      await user.save({ validateBeforeSave: false });
    }
    throw genericCredentialsError();
  }

  if (user.loginAttempts || user.lockUntil) {
    user.loginAttempts = 0;
    user.lockUntil = undefined;
    if (typeof user.save === 'function') {
      await user.save({ validateBeforeSave: false });
    }
  }

  const refreshToken = await createSession(user, deviceInfo);

  return {
    accessToken: createAccessToken(user),
    refreshToken,
    user: toPublicUser(user),
  };
};

export const refreshUserSession = async ({ refreshToken, deviceInfo }) => {
  let payload;

  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw invalidRefreshToken();
  }

  const tokenHash = hashToken(refreshToken);
  const now = new Date();
  const graceWindowMs = getRefreshTokenReuseGraceWindowMs();

  // 1. Look for an active, unrevoked session matching the current tokenHash
  const session = await Session.findOne({
    user: payload.sub,
    tokenHash,
    revoked: false,
    expiresAt: { $gt: now },
  });

  if (session) {
    const user = await User.findOne({ _id: payload.sub, isDeleted: false });

    if (!user || user.blocked) {
      throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
    }

    const nextRefreshToken = createRefreshToken(user);
    const updatedSession = await Session.findOneAndUpdate(
      { _id: session._id, tokenHash, revoked: false, expiresAt: { $gt: now } },
      {
        $set: {
          tokenHash: hashToken(nextRefreshToken),
          deviceInfo,
          expiresAt: getTokenExpiryDate(nextRefreshToken),
        },
        $push: {
          tokenHistory: {
            $each: [{ tokenHash, rotatedAt: now }],
            $slice: -5,
          },
        },
      },
      { returnDocument: 'after' },
    );

    if (updatedSession) {
      return {
        accessToken: createAccessToken(user),
        refreshToken: nextRefreshToken,
      };
    }
  }

  // 2. Token is not the active tokenHash. Check if it was previously rotated (tokenHistory).
  const reusedSession = await Session.findOne({
    user: payload.sub,
    'tokenHistory.tokenHash': tokenHash,
  });

  if (reusedSession) {
    const historyEntry = reusedSession.tokenHistory?.find((h) => h.tokenHash === tokenHash);
    const rotatedAt = historyEntry?.rotatedAt;
    const elapsed = rotatedAt ? Date.now() - new Date(rotatedAt).getTime() : Infinity;

    // Grace window check: within grace window AND session not already revoked
    if (elapsed <= graceWindowMs && !reusedSession.revoked) {
      throw new AppError(
        'Token refresh is already in progress, please retry',
        409,
        'REFRESH_CONCURRENT_RETRY',
      );
    }

    // Outside grace window (or session already revoked): token reuse / replay detected!
    logger.warn({
      code: 'REFRESH_TOKEN_REUSE_DETECTED',
      message: 'Refresh token reuse detected outside grace window; revoking all sessions for user',
      userId: payload.sub,
      sessionId: reusedSession._id,
      rotatedAt,
      elapsedMs: elapsed,
      ipAddress: deviceInfo?.ipAddress,
      userAgent: deviceInfo?.userAgent,
    });

    await Session.updateMany({ user: payload.sub, revoked: false }, { $set: { revoked: true } });

    throw new AppError('Invalid session. Please log in again.', 401, 'TOKEN_REUSE_DETECTED');
  }

  // 3. Neither active nor in token history (unissued token or expired/revoked session without history)
  throw invalidRefreshToken();
};

export const logoutUserSession = async (refreshToken) => {
  if (!refreshToken) {
    return;
  }

  try {
    const payload = verifyRefreshToken(refreshToken);

    await Session.updateOne(
      { user: payload.sub, tokenHash: hashToken(refreshToken), revoked: false },
      { $set: { revoked: true } },
    );
  } catch {
    // Logout is intentionally idempotent: the client cookie is cleared either way.
  }
};

export const requestPasswordReset = async (email) => {
  const user = await User.findOne({ email, isDeleted: false }).select(
    '+passwordResetTokenHash +passwordResetExpiresAt',
  );

  if (!user || user.blocked) {
    return;
  }

  try {
    const resetToken = crypto.randomBytes(32).toString('hex');
    user.passwordResetTokenHash = hashToken(resetToken);
    user.passwordResetExpiresAt = new Date(Date.now() + getPasswordResetExpiresInMilliseconds());
    await user.save({ validateBeforeSave: false });

    const resetUrl = new URL(`/reset-password/${resetToken}`, getClientUrl()).toString();
    await emailService.sendPasswordResetEmail({ recipient: user.email, resetUrl });
  } catch {
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpiresAt = undefined;

    try {
      await user.save({ validateBeforeSave: false });
    } catch {
      // A reset email was not delivered, so no error details are exposed to the requester.
    }

    logger.error({
      code: 'PASSWORD_RESET_EMAIL_FAILED',
      message: 'Password reset email could not be sent',
    });
  }
};

export const resetPassword = async ({ resetToken, password }) => {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(resetToken),
    passwordResetExpiresAt: { $gt: new Date() },
    isDeleted: false,
  }).select('+password +passwordResetTokenHash +passwordResetExpiresAt');

  if (!user || user.blocked) {
    throw new AppError(
      'Password reset token is invalid or expired',
      400,
      'INVALID_OR_EXPIRED_RESET_TOKEN',
    );
  }

  user.password = password;
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  user.loginAttempts = 0;
  user.lockUntil = undefined;
  await user.save();
  await Session.updateMany({ user: user.id, revoked: false }, { $set: { revoked: true } });
};

export const verifyEmail = async (token) => {
  const user = await User.findOne({
    emailVerificationTokenHash: hashToken(token),
    emailVerificationExpiresAt: { $gt: new Date() },
    isDeleted: false,
  }).select('+emailVerificationTokenHash +emailVerificationExpiresAt');

  if (!user || user.blocked) {
    throw new AppError(
      'Email verification link is invalid or expired',
      400,
      'INVALID_OR_EXPIRED_VERIFICATION_TOKEN',
    );
  }

  user.emailVerified = true;
  user.emailVerificationTokenHash = undefined;
  user.emailVerificationExpiresAt = undefined;
  await user.save({ validateBeforeSave: false });

  try {
    await emailService.sendWelcomeEmail({ recipient: user.email, name: user.name });
  } catch {
    logger.error({
      code: 'WELCOME_EMAIL_SEND_FAILED',
      message: 'Welcome email could not be sent after email verification',
    });
  }
};

export const resendVerificationEmail = async (email) => {
  const user = await User.findOne({ email, isDeleted: false }).select(
    '+emailVerificationTokenHash +emailVerificationExpiresAt',
  );

  if (!user || user.blocked || user.emailVerified) {
    return;
  }

  try {
    const verificationToken = crypto.randomBytes(32).toString('hex');
    user.emailVerificationTokenHash = hashToken(verificationToken);
    user.emailVerificationExpiresAt = new Date(
      Date.now() + getEmailVerificationExpiresInMilliseconds(),
    );
    await user.save({ validateBeforeSave: false });

    const verificationUrl = new URL(
      `/verify-email/${verificationToken}`,
      getClientUrl(),
    ).toString();
    await emailService.sendVerificationEmail({ recipient: user.email, verificationUrl });
  } catch {
    user.emailVerificationTokenHash = undefined;
    user.emailVerificationExpiresAt = undefined;

    try {
      await user.save({ validateBeforeSave: false });
    } catch {
      // Ignored
    }

    logger.error({
      code: 'RESEND_EMAIL_VERIFICATION_FAILED',
      message: 'Email verification link could not be resent',
    });
  }
};

export const loginWithGoogle = async ({ idToken, deviceInfo }) => {
  const googleProfile = await googleAuthService.verifyGoogleIdToken(idToken);

  let user = await User.findOne({ email: googleProfile.email, isDeleted: false }).select(
    '+password +googleId',
  );

  let isNewUser = false;
  let isUntrustedAccountCleared = false;

  if (user) {
    if (user.blocked) {
      throw new AppError('Your account has been blocked', 403, 'ACCOUNT_BLOCKED');
    }

    if (!user.emailVerified) {
      user.password = undefined;
      user.emailVerificationTokenHash = undefined;
      user.emailVerificationExpiresAt = undefined;
      user.emailVerified = true;
      user.googleId = googleProfile.googleId;
      await user.save({ validateBeforeSave: false });
      await Session.updateMany({ user: user.id, revoked: false }, { $set: { revoked: true } });
      isUntrustedAccountCleared = true;
    } else {
      if (user.googleId && user.googleId !== googleProfile.googleId) {
        throw new AppError(
          'This email is already associated with a different Google account',
          409,
          'GOOGLE_ACCOUNT_MISMATCH',
        );
      }

      if (!user.googleId) {
        user.googleId = googleProfile.googleId;
      }

      if (user.loginAttempts !== 0 || user.lockUntil) {
        user.loginAttempts = 0;
        user.lockUntil = undefined;
      }
      await user.save({ validateBeforeSave: false });
    }
  } else {
    isNewUser = true;
    user = await User.create({
      name: googleProfile.name,
      email: googleProfile.email,
      googleId: googleProfile.googleId,
      emailVerified: true,
    });
  }

  if (isNewUser || isUntrustedAccountCleared) {
    try {
      await emailService.sendWelcomeEmail({ recipient: user.email, name: user.name });
    } catch {
      logger.error({
        code: 'WELCOME_EMAIL_SEND_FAILED',
        message: 'Welcome email could not be sent after Google login',
      });
    }
  }

  const refreshToken = await createSession(user, deviceInfo);

  return {
    accessToken: createAccessToken(user),
    refreshToken,
    user: toPublicUser(user),
  };
};
