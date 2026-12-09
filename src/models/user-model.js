import bcrypt from 'bcrypt';
import mongoose from 'mongoose';

import { getBcryptRounds } from '../config/env.js';

import { ADDRESS_TYPES } from '../constants/address-constants.js';

const { Schema, model } = mongoose;

export const addressSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    alternatePhone: { type: String, trim: true },
    line1: { type: String, required: true, trim: true },
    line2: { type: String, trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true },
    pincode: { type: String, required: true, trim: true },
    country: { type: String, default: 'India', trim: true },
    type: { type: String, enum: ADDRESS_TYPES, default: 'home' },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    password: { type: String, select: false },
    googleId: { type: String, trim: true, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date, select: false },
    role: { type: String, default: 'user' },
    avatarKey: { type: String, trim: true },
    addresses: { type: [addressSchema], default: [] },
    bodyMeasurements: {
      height: Number,
      weight: Number,
      bodyType: String,
      fitPreference: String,
    },
    emailVerified: { type: Boolean, default: false },
    blocked: { type: Boolean, default: false },
    loginAttempts: { type: Number, default: 0 },
    lockUntil: Date,
    isDeleted: { type: Boolean, default: false },
    deletedAt: Date,
  },
  { timestamps: true, autoIndex: false, autoCreate: false },
);

userSchema.pre('save', async function hashPassword() {
  if (!this.password || !this.isModified('password')) {
    return;
  }

  const saltRounds = getBcryptRounds();
  this.password = await bcrypt.hash(this.password, saltRounds);
});

userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  if (!this.password) {
    return false;
  }

  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.index({ googleId: 1 }, { unique: true, sparse: true });
userSchema.index({ isDeleted: 1 });

const User = mongoose.models.User || model('User', userSchema);

export default User;
