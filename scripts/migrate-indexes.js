import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Product from '../src/models/product-model.js';
import ProcessedImage from '../src/models/processed-image-model.js';
import logger from '../src/utils/logger.js';

export const migrateIndexes = async () => {
  logger.info('Starting catalog indexes migration...');
  console.log('🔄 Starting catalog indexes migration...');

  const collection = Product.collection;
  const existingIndexes = await collection.indexes();

  // Find any existing text index
  for (const idx of existingIndexes) {
    const isTextIndex = Object.values(idx.key || {}).some((v) => v === 'text');
    if (isTextIndex) {
      console.log(
        `ℹ️  Found existing text index: "${idx.name}". Dropping it to apply new language & weights...`,
      );
      await collection.dropIndex(idx.name);
      console.log(`✅ Successfully dropped text index: "${idx.name}".`);
    }
  }

  // Use Mongoose syncIndexes to rebuild indexes per current schema definitions
  console.log('🔄 Syncing all indexes with current Product schema...');
  await Product.syncIndexes();

  console.log('🔄 Syncing all indexes with current ProcessedImage schema...');
  await ProcessedImage.syncIndexes();

  const finalIndexes = await collection.indexes();
  console.log('✅ Index migration complete. Active indexes on products collection:');
  for (const idx of finalIndexes) {
    console.log(`   - ${idx.name}: ${JSON.stringify(idx.key)}`);
  }

  const processedImageIndexes = await ProcessedImage.collection.indexes();
  console.log('✅ Active indexes on processed_images collection:');
  for (const idx of processedImageIndexes) {
    console.log(`   - ${idx.name}: ${JSON.stringify(idx.key)}`);
  }

  logger.info('Catalog index migration completed successfully.');
  return { success: true, count: finalIndexes.length };
};

const run = async () => {
  try {
    await connectDatabase();
    await migrateIndexes();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to migrate product indexes:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
