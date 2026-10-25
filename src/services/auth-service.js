import { AppError } from '../utils/app-error.js';
import Session from '../models/session-model.js';
import User from '../models/user-model.js';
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

  try {
    const user = await User.create({ name, email, password, phone });

    return toPublicUser(user);
  } catch (error) {
    if (error.code === 11000) {
      throw new AppError('An account already exists for this email', 409, 'EMAIL_ALREADY_EXISTS');
    }

    throw error;
  }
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

const invalidRefreshToken = () => new AppError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');

export const loginUser = async ({ email, password, deviceInfo }) => {
  const user = await User.findOne({ email, isDeleted: false }).select('+password');

  if (!user || user.blocked || !(await user.comparePassword(password))) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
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
  const session = await Session.findOne({
    user: payload.sub,
    tokenHash,
    revoked: false,
    expiresAt: { $gt: new Date() },
  });

  if (!session) {
    throw invalidRefreshToken();
  }

  const user = await User.findOne({ _id: payload.sub, isDeleted: false });

  if (!user || user.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  const nextRefreshToken = createRefreshToken(user);
  const updatedSession = await Session.findOneAndUpdate(
    { _id: session._id, tokenHash, revoked: false },
    {
      $set: {
        tokenHash: hashToken(nextRefreshToken),
        deviceInfo,
        expiresAt: getTokenExpiryDate(nextRefreshToken),
      },
    },
    { new: true },
  );

  if (!updatedSession) {
    throw invalidRefreshToken();
  }

  return {
    accessToken: createAccessToken(user),
    refreshToken: nextRefreshToken,
  };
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
