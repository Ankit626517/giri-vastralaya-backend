import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const tokenHistorySchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    rotatedAt: { type: Date, required: true },
  },
  { _id: false },
);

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
    tokenHistory: {
      type: [tokenHistorySchema],
      default: [],
    },
  },
  { timestamps: true, autoIndex: false, autoCreate: false },
);

sessionSchema.index({ 'tokenHistory.tokenHash': 1 });

const Session = mongoose.models.Session || model('Session', sessionSchema);

export default Session;
