import mongoose from 'mongoose';

import {
  ALLOWED_GST_PERCENTS,
  COLOR_HEX_REGEX,
  HSN_CODE_REGEX,
  PRODUCT_FIT,
  PRODUCT_GENDER,
  SIZE_FORMAT_REGEX,
} from '../constants/product-constants.js';

const { Schema, model } = mongoose;

const variantPriceOverrideSchema = new Schema(
  {
    basePrice: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'Variant base price must be an integer in paise',
      },
    },
    discountPrice: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => val === null || Number.isInteger(val),
        message: 'Variant discount price must be an integer in paise or null',
      },
    },
  },
  { _id: false },
);

const variantSchema = new Schema(
  {
    color: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },
    colorKey: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 50,
      default: function () {
        return this.color ? this.color.trim().toLowerCase() : undefined;
      },
    },
    colorHex: {
      type: String,
      trim: true,
      default: null,
      validate: {
        validator: (val) => val === null || COLOR_HEX_REGEX.test(val),
        message: 'colorHex must match #RRGGBB format',
      },
    },
    size: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 10,
      validate: {
        validator: (val) => SIZE_FORMAT_REGEX.test(val),
        message:
          'Variant size must be 1 to 10 characters consisting of letters, numbers, hyphen, or slash',
      },
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 50,
    },
    stock: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: 'Stock must be an integer',
      },
    },
    priceOverride: {
      type: variantPriceOverrideSchema,
      default: null,
    },
  },
  { _id: true },
);

variantSchema.pre('validate', function (next) {
  if (this.color) {
    this.colorKey = this.color.trim().toLowerCase();
  }
  next();
});

const sizeChartItemSchema = new Schema(
  {
    size: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 10,
      validate: {
        validator: (val) => SIZE_FORMAT_REGEX.test(val),
        message:
          'Size chart size must be 1 to 10 characters consisting of letters, numbers, hyphen, or slash',
      },
    },
    chest: {
      type: Number,
      required: true,
      min: 0,
    },
    waist: {
      type: Number,
      required: true,
      min: 0,
    },
    length: {
      type: Number,
      required: true,
      min: 0,
    },
    shoulder: {
      type: Number,
      min: 0,
    },
    hip: {
      type: Number,
      min: 0,
    },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 100,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 5000,
    },
    category: {
      type: Schema.Types.ObjectId,
      ref: 'Category',
      required: true,
    },
    brand: {
      type: String,
      trim: true,
      default: 'Giri Vastralaya',
      maxlength: 100,
    },
    gender: {
      type: String,
      required: true,
      enum: PRODUCT_GENDER,
    },
    fabric: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    fit: {
      type: String,
      required: true,
      enum: PRODUCT_FIT,
    },
    tags: {
      type: [String],
      default: [],
    },
    imageKeys: {
      type: [String],
      required: true,
      default: [],
    },
    basePrice: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'Base price must be an integer in paise',
      },
    },
    discountPrice: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => val === null || Number.isInteger(val),
        message: 'Discount price must be an integer in paise or null',
      },
    },
    minEffectivePrice: {
      type: Number,
      validate: {
        validator: (val) => val === undefined || Number.isInteger(val),
        message: 'minEffectivePrice must be an integer in paise',
      },
    },
    maxEffectivePrice: {
      type: Number,
      validate: {
        validator: (val) => val === undefined || Number.isInteger(val),
        message: 'maxEffectivePrice must be an integer in paise',
      },
    },
    sizeChart: {
      type: [sizeChartItemSchema],
      default: [],
    },
    hsnCode: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (val) => HSN_CODE_REGEX.test(val),
        message: 'HSN code must be 4, 6, or 8 digits',
      },
    },
    gstPercent: {
      type: Number,
      default: null,
      validate: {
        validator: (val) => val === null || ALLOWED_GST_PERCENTS.includes(val),
        message: `gstPercent must be one of: ${ALLOWED_GST_PERCENTS.join(', ')} or null`,
      },
    },
    ratingsSummary: {
      average: {
        type: Number,
        default: 0,
        min: 0,
        max: 5,
      },
      count: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
    variants: {
      type: [variantSchema],
      required: true,
      validate: {
        validator: (variants) => Array.isArray(variants) && variants.length > 0,
        message: 'A product must have at least one variant',
      },
    },
    imageDetails: {
      type: [
        new Schema(
          {
            key: { type: String, required: true, trim: true },
            width: { type: Number, default: null },
            height: { type: Number, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    featuredRank: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, autoIndex: false, autoCreate: false },
);

productSchema.index(
  { slug: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
  },
);

productSchema.index({ 'variants.sku': 1 }, { unique: true });

productSchema.index({ isActive: 1, isDeleted: 1, minEffectivePrice: 1, _id: 1 });
productSchema.index({ isActive: 1, isDeleted: 1, createdAt: -1, _id: -1 });
productSchema.index({
  isActive: 1,
  isDeleted: 1,
  'ratingsSummary.average': -1,
  'ratingsSummary.count': -1,
  _id: -1,
});
productSchema.index({
  isActive: 1,
  isDeleted: 1,
  'ratingsSummary.count': -1,
  'ratingsSummary.average': -1,
  _id: -1,
});
productSchema.index({ isActive: 1, isDeleted: 1, category: 1, minEffectivePrice: 1, _id: 1 });
productSchema.index({ isActive: 1, isDeleted: 1, category: 1, createdAt: -1, _id: -1 });
productSchema.index({ isActive: 1, isDeleted: 1, gender: 1, createdAt: -1, _id: -1 });
productSchema.index({
  isActive: 1,
  isDeleted: 1,
  isFeatured: 1,
  featuredRank: 1,
  _id: 1,
});
productSchema.index({
  isActive: 1,
  isDeleted: 1,
  'variants.size': 1,
  'variants.colorKey': 1,
});
productSchema.index(
  { title: 'text', tags: 'text', description: 'text' },
  {
    weights: { title: 10, tags: 5, description: 1 },
    default_language: 'none',
  },
);

const Product = mongoose.models.Product || model('Product', productSchema);

export default Product;
