import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const orderIdempotencySchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    key: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: 128,
    },
    requestHash: {
      type: String,
      required: true,
      trim: true,
    },
    order: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
    },
    orderNumber: {
      type: String,
      required: true,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'order_idempotencies',
    autoIndex: false,
    autoCreate: false,
  },
);

orderIdempotencySchema.index({ user: 1, key: 1 }, { unique: true });
orderIdempotencySchema.index({ order: 1 }, { unique: true });

const OrderIdempotency =
  mongoose.models.OrderIdempotency || model('OrderIdempotency', orderIdempotencySchema);

export default OrderIdempotency;
