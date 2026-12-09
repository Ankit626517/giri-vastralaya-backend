import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const wishlistItemSchema = new Schema(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    addedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true },
);

const wishlistSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    products: {
      type: [wishlistItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    autoIndex: false,
    autoCreate: false,
  },
);

wishlistSchema.index({ user: 1 }, { unique: true });

const Wishlist = mongoose.models.Wishlist || model('Wishlist', wishlistSchema);

export default Wishlist;
