import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const counterSchema = new Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    seq: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Counter sequence must be a safe integer',
      },
    },
  },
  {
    timestamps: true,
    collection: 'counters',
    autoIndex: false,
    autoCreate: false,
  },
);

const Counter = mongoose.models.Counter || model('Counter', counterSchema);

export default Counter;
