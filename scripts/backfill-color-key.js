import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Product from '../src/models/product-model.js';
import logger from '../src/utils/logger.js';

export const backfillColorKey = async (options = {}) => {
  const rawArgs = process.argv.slice(2);
  const isConfirmed = options.confirm === true || rawArgs.includes('--confirm');

  console.log(
    `[backfill:color-key] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🔄 BACKFILL VARIANT COLOR-KEY (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  logger.info(`Starting colorKey backfill (isConfirmed: ${isConfirmed})...`);

  // Find products that have at least one variant missing colorKey or with empty/null colorKey
  const query = {
    $or: [
      { 'variants.colorKey': { $exists: false } },
      { 'variants.colorKey': null },
      { 'variants.colorKey': '' },
    ],
  };

  const candidateProducts = await Product.find(query, '_id title variants').lean();
  let productsToUpdateCount = 0;
  let variantsToUpdateCount = 0;
  const updates = [];

  for (const prod of candidateProducts) {
    let prodNeedsUpdate = false;
    const updatedVariants = (prod.variants || []).map((v) => {
      const derivedKey = v.color ? v.color.trim().toLowerCase() : '';
      if (!v.colorKey || v.colorKey !== derivedKey) {
        prodNeedsUpdate = true;
        variantsToUpdateCount += 1;
        return {
          ...v,
          colorKey: derivedKey,
        };
      }
      return v;
    });

    if (prodNeedsUpdate) {
      productsToUpdateCount += 1;
      updates.push({
        _id: prod._id,
        title: prod.title,
        updatedVariants,
      });
    }
  }

  console.log(`🔍 Products inspected matching missing colorKey: ${candidateProducts.length}`);
  console.log(`📊 Products requiring backfill: ${productsToUpdateCount}`);
  console.log(`🎨 Total variants requiring backfill: ${variantsToUpdateCount}`);

  if (productsToUpdateCount > 0 && !isConfirmed) {
    console.log('\nSample products needing backfill:');
    updates.slice(0, 5).forEach((u, i) => {
      console.log(`   ${i + 1}. [${u._id}] ${u.title}`);
    });
  }

  if (!isConfirmed) {
    console.log('\n⚠️  DRY RUN ONLY. No changes written to MongoDB.');
    console.log('ℹ️  To execute the backfill, pass: npm run backfill:color-key:confirm\n');
    return {
      dryRun: true,
      productsInspected: candidateProducts.length,
      productsNeedingUpdate: productsToUpdateCount,
      variantsNeedingUpdate: variantsToUpdateCount,
      updatedProducts: 0,
    };
  }

  console.log('\n🚀 Executing backfill updates to MongoDB...');
  let updatedCount = 0;

  for (const item of updates) {
    await Product.collection.updateOne(
      { _id: item._id },
      {
        $set: {
          variants: item.updatedVariants,
        },
      },
    );
    updatedCount += 1;
  }

  logger.info(
    `colorKey backfill completed. Products updated: ${updatedCount}, Variants updated: ${variantsToUpdateCount}`,
  );
  console.log(
    `\n✅ colorKey backfill completed: ${updatedCount} products updated (${variantsToUpdateCount} variants populated).`,
  );

  return {
    dryRun: false,
    productsInspected: candidateProducts.length,
    productsNeedingUpdate: productsToUpdateCount,
    variantsNeedingUpdate: variantsToUpdateCount,
    updatedProducts: updatedCount,
  };
};

const run = async () => {
  try {
    await connectDatabase();
    await backfillColorKey();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to backfill variant colorKey:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}

