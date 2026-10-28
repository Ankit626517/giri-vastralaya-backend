import 'dotenv/config';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { getAdminSeedEmail, getAdminSeedPassword } from '../src/config/env.js';
import User from '../src/models/user-model.js';
import logger from '../src/utils/logger.js';

export const seedAdmin = async (options = {}) => {
  const email = (options.email || getAdminSeedEmail()).trim().toLowerCase();
  const password = options.password || getAdminSeedPassword();

  if (!email || !password) {
    throw new Error('ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required');
  }

  const existingUser = await User.findOne({ email, isDeleted: false });

  if (existingUser) {
    if (existingUser.role === 'admin') {
      logger.info(`Admin user already exists with email: ${email}`);
      console.log(`ℹ️  Admin user already exists with email: ${email}`);
      return { created: false, user: existingUser };
    }

    existingUser.role = 'admin';
    existingUser.emailVerified = true;
    await existingUser.save();

    logger.info(`Existing user ${email} promoted to admin`);
    console.log(`✅ Existing user ${email} successfully promoted to admin`);
    return { created: false, updated: true, user: existingUser };
  }

  const admin = await User.create({
    name: 'Admin',
    email,
    password,
    role: 'admin',
    emailVerified: true,
  });

  logger.info(`Admin user created successfully with email: ${email}`);
  console.log(`✅ Admin user created successfully with email: ${email}`);

  return { created: true, user: admin };
};

const run = async () => {
  try {
    await connectDatabase();
    await seedAdmin();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed admin user:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1]?.endsWith('seed-admin.js')) {
  run();
}
