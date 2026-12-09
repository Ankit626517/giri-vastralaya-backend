import mongoose from 'mongoose';

import {
  RESERVATION_STATUSES,
  RESERVATION_STATUS_VALUES,
} from '../constants/inventory-reservation-constants.js';

const { Schema, model } = mongoose;

const reservedItemSchema = new Schema(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    variantId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'Reserved quantity must be an integer >= 1',
      },
    },
  },
  { _id: false },
);

const inventoryReservationSchema = new Schema(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
    status: {
      type: String,
      required: true,
      enum: RESERVATION_STATUS_VALUES,
      default: RESERVATION_STATUSES.ACTIVE,
    },
    items: {
      type: [reservedItemSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'Reservation must contain at least one item',
      },
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    committedAt: {
      type: Date,
      default: null,
    },
    releasedAt: {
      type: Date,
      default: null,
    },
    releaseReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'inventory_reservations',
    autoIndex: false,
    autoCreate: false,
  },
);

inventoryReservationSchema.index({ order: 1 }, { unique: true });
inventoryReservationSchema.index({ idempotencyKey: 1 }, { unique: true });
inventoryReservationSchema.index({ status: 1, expiresAt: 1 });
inventoryReservationSchema.index({ user: 1, createdAt: -1 });

const InventoryReservation =
  mongoose.models.InventoryReservation || model('InventoryReservation', inventoryReservationSchema);

export default InventoryReservation;
