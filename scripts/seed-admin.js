import 'dotenv/config';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import User from '../src/models/user-model.js';
import logger from '../src/utils/logger.js';

export const seedAdmin = async (options = {}) => {
  const rawArgs = process.argv.slice(2);
  const isConfirmed = options.confirm === true || rawArgs.includes('--confirm');

  console.log(
    `[seed:admin] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`👤 SEED ADMIN USER SCRIPT (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  if (!isConfirmed) {
    console.log('⚠️  DRY RUN ONLY. No data will be written to MongoDB.');
    console.log('ℹ️  To execute changes, pass the --confirm flag: npm run seed:admin -- --confirm');
    console.log('   Or run the dedicated script: npm run seed:admin:confirm\n');
  }

  const rawEmail = options.email || process.env.ADMIN_SEED_EMAIL || '';
  const email = rawEmail.trim().toLowerCase();

  if (!email) {
    throw new Error('ADMIN_SEED_EMAIL is required');
  }

  const existingUser = await User.findOne({ email, isDeleted: false });

  if (existingUser) {
    if (existingUser.role === 'admin') {
      logger.info(`Admin user already exists with email: ${email}`);
      console.log(`ℹ️  Admin user already exists with email: ${email}. Would change nothing.`);
      return { dryRun: !isConfirmed, created: false, action: 'none', user: existingUser };
    }

    // Promoting an existing user to admin: MUST NEVER touch the password
    if (!isConfirmed) {
      console.log(
        `ℹ️  [DRY RUN] Existing user ${email} found with role '${existingUser.role}'. Would promote to admin (password untouched).`,
      );
      return {
        dryRun: true,
        created: false,
        updated: false,
        action: 'promote',
        user: existingUser,
      };
    }

    existingUser.role = 'admin';
    existingUser.emailVerified = true;
    await existingUser.save({ validateBeforeSave: false });

    logger.info(`Existing user ${email} promoted to admin`);
    console.log(`✅ Existing user ${email} successfully promoted to admin (password untouched).`);
    return { dryRun: false, created: false, updated: true, action: 'promote', user: existingUser };
  }

  // Creating a NEW admin requires ADMIN_SEED_PASSWORD (minimum 12 chars)
  const password =
    options.password !== undefined ? options.password : process.env.ADMIN_SEED_PASSWORD || '';
  if (!password) {
    throw new Error('ADMIN_SEED_PASSWORD is required to create a new admin user');
  }
  if (password.length < 12) {
    throw new Error('ADMIN_SEED_PASSWORD must be at least 12 characters long');
  }

  if (!isConfirmed) {
    console.log(
      `ℹ️  [DRY RUN] No user found with email: ${email}. Would create new admin user (valid password provided).`,
    );
    return { dryRun: true, created: false, action: 'create', email };
  }

  const admin = await User.create({
    name: options.name || 'Admin',
    email,
    password,
    role: 'admin',
    emailVerified: true,
  });

  logger.info(`Admin user created successfully with email: ${email}`);
  console.log(`✅ Admin user created successfully with email: ${email}`);

  return { dryRun: false, created: true, action: 'create', user: admin };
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
