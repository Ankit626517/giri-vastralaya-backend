import mongoose from 'mongoose';

import {
  NOTIFICATION_RECIPIENT_TYPE_VALUES,
  NOTIFICATION_RESOURCE_TYPE_VALUES,
  NOTIFICATION_TYPE_VALUES,
} from '../constants/cancellation-constants.js';

const { Schema, model } = mongoose;

const notificationSchema = new Schema(
  {
    recipientType: {
      type: String,
      required: true,
      enum: NOTIFICATION_RECIPIENT_TYPE_VALUES,
      immutable: true,
    },
    recipientId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    type: {
      type: String,
      required: true,
      enum: NOTIFICATION_TYPE_VALUES,
      immutable: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
      immutable: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
      immutable: true,
    },
    resourceType: {
      type: String,
      required: true,
      enum: NOTIFICATION_RESOURCE_TYPE_VALUES,
      immutable: true,
    },
    resourceId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
      immutable: true,
    },
    eventKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      immutable: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'notifications',
    autoIndex: false,
    autoCreate: false,
  },
);

notificationSchema.index({ recipientType: 1, recipientId: 1, eventKey: 1 }, { unique: true });
notificationSchema.index({ recipientType: 1, recipientId: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipientType: 1, recipientId: 1, readAt: 1, createdAt: -1, _id: -1 });

const Notification = mongoose.models.Notification || model('Notification', notificationSchema);

export default Notification;
