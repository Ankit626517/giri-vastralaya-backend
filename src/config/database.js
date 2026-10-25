import mongoose from 'mongoose';

import { getDatabaseUri } from './env.js';

export const connectDatabase = async () => {
  await mongoose.connect(getDatabaseUri());
};
