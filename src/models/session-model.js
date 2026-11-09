import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const sessionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    deviceInfo: {
      userAgent: { type: String, trim: true },
      ipAddress: { type: String, trim: true },
    },
    expiresAt: { type: Date, required: true, index: true, expires: 0 },
    revoked: { type: Boolean, default: false, index: true },
  },
  { timestamps: true, autoIndex: false, autoCreate: false },
);

const Session = mongoose.models.Session || model('Session', sessionSchema);

export default Session;
