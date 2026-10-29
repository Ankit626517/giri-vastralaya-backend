import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Product from '../src/models/product-model.js';
import { computeProductEffectivePrices } from '../src/services/product-service.js';
import logger from '../src/utils/logger.js';

export const backfillEffectivePrice = async () => {
  logger.info('Starting effective price backfill...');
  console.log('🔄 Starting effective price backfill for products...');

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
      await Product.updateOne(
        { _id: product._id },
        {
          $set: {
            minEffectivePrice,
            maxEffectivePrice,
          },
        },
      );
      updatedCount += 1;
    } else {
      alreadyUpToDateCount += 1;
    }
  }

  logger.info(
    `Effective price backfill completed. Total: ${products.length}, Updated: ${updatedCount}, Up-to-date: ${alreadyUpToDateCount}`,
  );
  console.log(
    `✅ Effective price backfill completed: ${products.length} inspected, ${updatedCount} updated, ${alreadyUpToDateCount} unchanged.`,
  );

  return {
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
