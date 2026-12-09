import mongoose from 'mongoose';

import { AppError } from '../utils/app-error.js';

export const INVENTORY_LOG_REASONS = [
  'sale',
  'reservation',
  'release',
  'return',
  'cancel',
  'manual',
  'correction',
  'initial',
];

const inventoryLogSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    variantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    changeAmount: {
      type: Number,
      required: true,
      validate: {
        validator: Number.isInteger,
        message: 'changeAmount must be an integer',
      },
    },
    reason: {
      type: String,
      required: true,
      enum: INVENTORY_LOG_REASONS,
      index: true,
    },
    reference: {
      entityType: {
        type: String,
        enum: ['order', 'admin', 'system'],
        default: 'admin',
      },
      entityId: {
        type: String,
        default: null,
      },
    },
    actor: {
      actorType: {
        type: String,
        enum: ['admin', 'user', 'system'],
        default: 'admin',
      },
      actorId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
      },
    },
    beforeStock: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'beforeStock must be an integer',
      },
    },
    afterStock: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'afterStock must be an integer',
      },
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false }, // append-only: no updatedAt
    versionKey: false,
    autoIndex: false,
    autoCreate: false,
  },
);

// Indexes matching docs/04-database.md
inventoryLogSchema.index({ sku: 1, createdAt: -1 });
inventoryLogSchema.index({ product: 1, createdAt: -1 });
inventoryLogSchema.index({ createdAt: -1 });

// Append-only enforcement: reject any modification or deletion queries
const preventMutation = function () {
  throw new AppError(
    'Inventory logs are append-only and cannot be modified or deleted',
    403,
    'IMMUTABLE_LOG_RECORD',
  );
};

inventoryLogSchema.pre('updateOne', preventMutation);
inventoryLogSchema.pre('updateMany', preventMutation);
inventoryLogSchema.pre('findOneAndUpdate', preventMutation);
inventoryLogSchema.pre('deleteOne', preventMutation);
inventoryLogSchema.pre('deleteMany', preventMutation);
inventoryLogSchema.pre('findOneAndDelete', preventMutation);
inventoryLogSchema.pre('findOneAndRemove', preventMutation);

const InventoryLog = mongoose.model('InventoryLog', inventoryLogSchema);

export default InventoryLog;
