import { AppError } from '../utils/app-error.js';
import User from '../models/user-model.js';
import { createAccessToken } from '../utils/token.js';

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

export const loginUser = async ({ email, password }) => {
  const user = await User.findOne({ email, isDeleted: false }).select('+password');

  if (!user || user.blocked || !(await user.comparePassword(password))) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  return {
    accessToken: createAccessToken(user),
    user: toPublicUser(user),
  };
};
