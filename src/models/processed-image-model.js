import mongoose from 'mongoose';

const processedImageSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    width: {
      type: Number,
      required: true,
      min: 1,
      max: 1280, // Large image max width is 1280 per Sharp pipeline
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
  },
  {
    timestamps: true,
    collection: 'processed_images',
  },
);

const ProcessedImage = mongoose.model('ProcessedImage', processedImageSchema);

export default ProcessedImage;
