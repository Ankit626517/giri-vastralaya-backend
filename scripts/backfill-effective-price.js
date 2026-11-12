import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Product from '../src/models/product-model.js';
import { computeProductEffectivePrices } from '../src/services/product-service.js';
import logger from '../src/utils/logger.js';

export const backfillEffectivePrice = async (options = {}) => {
  const rawArgs = process.argv.slice(2);
  const isConfirmed = options.confirm === true || rawArgs.includes('--confirm');

  console.log(
    `[backfill:effective-price] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🔄 BACKFILL EFFECTIVE PRICE (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  if (!isConfirmed) {
    console.log('⚠️  DRY RUN ONLY. No data will be written to MongoDB.');
    console.log(
      'ℹ️  To execute changes, pass the --confirm flag: npm run backfill:effective-price -- --confirm',
    );
    console.log('   Or run the dedicated script: npm run backfill:effective-price:confirm\n');
  }

  logger.info(`Starting effective price backfill (isConfirmed: ${isConfirmed})...`);

  const products = await Product.find(
    {},
    'basePrice discountPrice variants minEffectivePrice maxEffectivePrice',
  ).lean();
  let updatedCount = 0;
  let alreadyUpToDateCount = 0;

  for (const product of products) {
    const { minEffectivePrice, maxEffectivePrice } = computeProductEffectivePrices(product);

    const isUpToDate =
      product.minEffectivePrice === minEffectivePrice &&
      product.maxEffectivePrice === maxEffectivePrice;

    if (!isUpToDate) {
      if (isConfirmed) {
        await Product.updateOne(
          { _id: product._id },
          {
            $set: {
              minEffectivePrice,
              maxEffectivePrice,
            },
          },
        );
      }
      updatedCount += 1;
    } else {
      alreadyUpToDateCount += 1;
    }
  }

  const modeText = isConfirmed ? 'completed' : 'simulation (DRY RUN)';
  logger.info(
    `Effective price backfill ${modeText}. Total: ${products.length}, ${isConfirmed ? 'Updated' : 'Would update'}: ${updatedCount}, Unchanged: ${alreadyUpToDateCount}`,
  );
  console.log(
    `✅ Effective price backfill ${modeText}: ${products.length} inspected, ${updatedCount} ${isConfirmed ? 'updated' : 'would be updated'}, ${alreadyUpToDateCount} unchanged.`,
  );

  return {
    dryRun: !isConfirmed,
    total: products.length,
    updated: updatedCount,
    unchanged: alreadyUpToDateCount,
  };
};

const run = async () => {
  try {
    await connectDatabase();
    await backfillEffectivePrice();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to backfill effective prices:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
