import Session from '../models/session-model.js';
import User from '../models/user-model.js';
import { AppError } from '../utils/app-error.js';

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
    { new: true, runValidators: true },
  );

  if (!user || user.blocked) {
    throw new AppError('Authentication is no longer valid', 401, 'AUTHENTICATION_INVALID');
  }

  return toProfileUser(user);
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
