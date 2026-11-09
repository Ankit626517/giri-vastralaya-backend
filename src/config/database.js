import mongoose from 'mongoose';

import { getDatabaseUri } from './env.js';

// Globally disable automatic index creation and collection creation across all models
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

export const connectDatabase = async (options = {}) => {
  await mongoose.connect(getDatabaseUri(), {
    autoIndex: false,
    autoCreate: false,
    ...options,
  });
};

export const disconnectDatabase = async () => {
  await mongoose.disconnect();
};
