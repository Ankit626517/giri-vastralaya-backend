import mongoose from 'mongoose';

const processedImageSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    baseKey: {
      type: String,
      trim: true,
      default: null,
    },
    profile: {
      type: String,
      required: true,
      enum: ['product', 'category', 'avatar'],
      trim: true,
      index: true,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    variants: {
      type: Map,
      of: String,
      default: () => new Map(),
    },
    width: {
      type: Number,
      required: true,
      min: 1,
      max: 5000,
    },
    height: {
      type: Number,
      required: true,
      min: 1,
      max: 5000,
    },
    format: {
      type: String,
      default: 'webp',
      trim: true,
    },
    isAttached: {
      type: Boolean,
      default: false,
      index: true,
    },
    attachedTo: [
      {
        entityType: {
          type: String,
          enum: ['product', 'category', 'user'],
          required: true,
        },
        entityId: {
          type: mongoose.Schema.Types.ObjectId,
          required: true,
        },
      },
    ],
    attachedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'processed_images',
    autoIndex: false,
    autoCreate: false,
  },
);

const ProcessedImage = mongoose.model('ProcessedImage', processedImageSchema);

export default ProcessedImage;
