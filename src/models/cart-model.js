import mongoose from 'mongoose';

import { MAX_QUANTITY_PER_LINE } from '../constants/cart-constants.js';

const { Schema, model } = mongoose;

const cartItemSchema = new Schema(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    variantSku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      max: [MAX_QUANTITY_PER_LINE, `Quantity cannot exceed ${MAX_QUANTITY_PER_LINE}`],
      validate: {
        validator: Number.isInteger,
        message: 'Quantity must be an integer',
      },
    },
    addedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true },
);

const cartSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    items: {
      type: [cartItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    autoIndex: false,
    autoCreate: false,
  },
);

cartSchema.index({ user: 1 }, { unique: true });

const Cart = mongoose.models.Cart || model('Cart', cartSchema);

export default Cart;
