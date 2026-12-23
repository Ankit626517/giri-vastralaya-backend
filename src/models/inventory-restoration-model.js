import mongoose from 'mongoose';

import {
  CANCELLATION_REASON_NOTE_MAX_LENGTH,
  INVENTORY_RESTORATION_STATUSES,
  INVENTORY_RESTORATION_STATUS_VALUES,
} from '../constants/cancellation-constants.js';
import { ORDER_ACTOR_TYPES } from '../constants/order-constants.js';

const { Schema, model } = mongoose;

const restorationItemSchema = new Schema(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      immutable: true,
    },
    variantId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      immutable: true,
    },
    committedQuantity: {
      type: Number,
      required: true,
      min: 1,
      immutable: true,
      validate: {
        validator: Number.isInteger,
        message: 'committedQuantity must be an integer >= 1',
      },
    },
    resellableQuantity: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (v) => v === null || v === undefined || (Number.isInteger(v) && v >= 0),
        message: 'resellableQuantity must be null or a non-negative integer',
      },
    },
    nonResellableQuantity: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (v) => v === null || v === undefined || (Number.isInteger(v) && v >= 0),
        message: 'nonResellableQuantity must be null or a non-negative integer',
      },
    },
    dispositionNote: {
      type: String,
      trim: true,
      maxlength: CANCELLATION_REASON_NOTE_MAX_LENGTH,
      default: null,
    },
  },
  { _id: false },
);

const verificationHistoryEntrySchema = new Schema(
  {
    action: {
      type: String,
      required: true,
      enum: ['REQUESTED', 'RESTORED', 'RESOLVED_WITH_ADJUSTMENT'],
    },
    actorType: {
      type: String,
      required: true,
      enum: ORDER_ACTOR_TYPES,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: CANCELLATION_REASON_NOTE_MAX_LENGTH,
      default: null,
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { _id: true },
);

const inventoryRestorationSchema = new Schema(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      immutable: true,
    },
    orderNumber: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    reservation: {
      type: Schema.Types.ObjectId,
      ref: 'InventoryReservation',
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      required: true,
      enum: INVENTORY_RESTORATION_STATUS_VALUES,
      default: INVENTORY_RESTORATION_STATUSES.PENDING_VERIFICATION,
    },
    items: {
      type: [restorationItemSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'Inventory restoration must include at least one item',
      },
    },
    requestedAt: {
      type: Date,
      required: true,
      default: Date.now,
      immutable: true,
    },
    requestedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    requestedByActorType: {
      type: String,
      enum: ORDER_ACTOR_TYPES,
      required: true,
      immutable: true,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    resolvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resolutionReason: {
      type: String,
      trim: true,
      maxlength: CANCELLATION_REASON_NOTE_MAX_LENGTH,
      default: null,
    },
    verificationHistory: {
      type: [verificationHistoryEntrySchema],
      required: true,
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'inventory_restorations',
    autoIndex: false,
    autoCreate: false,
  },
);

inventoryRestorationSchema.index({ order: 1 }, { unique: true });
inventoryRestorationSchema.index({ status: 1, requestedAt: -1, _id: -1 });
inventoryRestorationSchema.index({ 'items.variantId': 1, status: 1 });
inventoryRestorationSchema.index({ orderNumber: 1 });

const InventoryRestoration =
  mongoose.models.InventoryRestoration || model('InventoryRestoration', inventoryRestorationSchema);

export default InventoryRestoration;
