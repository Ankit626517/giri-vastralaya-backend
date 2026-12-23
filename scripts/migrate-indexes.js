import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import User from '../src/models/user-model.js';
import Session from '../src/models/session-model.js';
import Category from '../src/models/category-model.js';
import Product from '../src/models/product-model.js';
import ProcessedImage from '../src/models/processed-image-model.js';
import InventoryLog from '../src/models/inventory-log-model.js';
import InventoryReservation from '../src/models/inventory-reservation-model.js';
import InventoryRestoration from '../src/models/inventory-restoration-model.js';
import Cart from '../src/models/cart-model.js';
import Counter from '../src/models/counter-model.js';
import Coupon from '../src/models/coupon-model.js';
import CouponUsage from '../src/models/coupon-usage-model.js';
import CouponUserCounter from '../src/models/coupon-user-counter-model.js';
import Invoice from '../src/models/invoice-model.js';
import Notification from '../src/models/notification-model.js';
import Order from '../src/models/order-model.js';
import OrderIdempotency from '../src/models/order-idempotency-model.js';
import Payment from '../src/models/payment-model.js';
import PaymentWebhookEvent from '../src/models/payment-webhook-event-model.js';
import RefundObligation from '../src/models/refund-obligation-model.js';
import ShippingPincode from '../src/models/shipping-pincode-model.js';
import ShippingRate from '../src/models/shipping-rate-model.js';
import ShippingZone from '../src/models/shipping-zone-model.js';
import StoreSettings from '../src/models/store-settings-model.js';
import Wishlist from '../src/models/wishlist-model.js';
import logger from '../src/utils/logger.js';

export const migrateIndexes = async (options = {}) => {
  const rawArgs = process.argv.slice(2);
  const isApply = options.apply === true || rawArgs.includes('--apply');

  console.log(
    `[migrate-indexes] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isApply ? 'APPLY' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🔄 SCHEMA INDEXES MIGRATION (MODE: ${isApply ? 'APPLY' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const models = [
    { name: 'User', model: User },
    { name: 'Session', model: Session },
    { name: 'Category', model: Category },
    { name: 'Product', model: Product },
    { name: 'ProcessedImage', model: ProcessedImage },
    { name: 'InventoryLog', model: InventoryLog },
    { name: 'Cart', model: Cart },
    { name: 'Wishlist', model: Wishlist },
    { name: 'Coupon', model: Coupon },
    { name: 'CouponUsage', model: CouponUsage },
    { name: 'CouponUserCounter', model: CouponUserCounter },
    { name: 'StoreSettings', model: StoreSettings },
    { name: 'ShippingZone', model: ShippingZone },
    { name: 'ShippingPincode', model: ShippingPincode },
    { name: 'ShippingRate', model: ShippingRate },
    { name: 'Counter', model: Counter },
    { name: 'Order', model: Order },
    { name: 'Invoice', model: Invoice },
    { name: 'OrderIdempotency', model: OrderIdempotency },
    { name: 'Payment', model: Payment },
    { name: 'PaymentWebhookEvent', model: PaymentWebhookEvent },
    { name: 'InventoryReservation', model: InventoryReservation },
    { name: 'InventoryRestoration', model: InventoryRestoration },
    { name: 'RefundObligation', model: RefundObligation },
    { name: 'Notification', model: Notification },
  ];

  if (!isApply) {
    console.log('⚠️  DRY RUN ONLY. No changes will be written to MongoDB.');
    console.log(
      'ℹ️  To execute index creations and drops, pass: npm run migrate:indexes -- --apply\n',
    );

    const dryRunSummary = {};
    for (const { name, model } of models) {
      const existingIndexes = await model.collection.indexes().catch(() => []);
      const diff = await model.diffIndexes().catch(() => ({ toDrop: [], toCreate: [] }));
      const toDrop = diff.toDrop || [];
      const toCreate = diff.toCreate || [];

      console.log(`📦 Collection: ${model.collection.name} (${name})`);
      console.log(`   Active indexes in MongoDB (${existingIndexes.length})`);
      if (toDrop.length === 0 && toCreate.length === 0) {
        console.log('   ✅ Schema is up-to-date. No changes planned.');
      } else {
        if (toDrop.length > 0) {
          console.log(`   🗑️  Planned DROPS (${toDrop.length}): ${toDrop.join(', ')}`);
        }
        if (toCreate.length > 0) {
          const createNames = toCreate
            .map((c) => (c.name ? c.name : JSON.stringify(c.key || c)))
            .join(', ');
          console.log(`   ➕ Planned CREATES (${toCreate.length}): ${createNames}`);
        }
      }
      dryRunSummary[name] = { toDrop, toCreate };
    }

    console.log('\n✅ Dry run complete. Database was not modified.');
    return { dryRun: true, summary: dryRunSummary };
  }

  logger.info('Starting schema indexes migration (--apply mode)...');
  console.log('🚀 Executing index migrations against MongoDB collections...');

  // For Product: drop existing text index if language or weights need update
  try {
    const productIndexes = await Product.collection.indexes();
    for (const idx of productIndexes) {
      const isTextIndex = Object.values(idx.key || {}).some((v) => v === 'text');
      if (isTextIndex) {
        console.log(
          `ℹ️  Found existing text index on products: "${idx.name}". Dropping it to sync definition...`,
        );
        await Product.collection.dropIndex(idx.name);
        console.log(`✅ Dropped text index: "${idx.name}".`);
      }
    }
  } catch (_e) {
    // If collection doesn't exist yet, syncIndexes creates it
  }

  const results = {};

  for (const { name, model } of models) {
    console.log(`🔄 Syncing indexes for collection: ${model.collection.name} (${name})...`);
    // Ensure new indexes are created before obsolete ones are dropped
    const diff = await model.diffIndexes().catch(() => ({ toDrop: [], toCreate: [] }));
    if (diff.toCreate && diff.toCreate.length > 0) {
      console.log(`   ➕ Step 1: Creating ${diff.toCreate.length} new index(es)...`);
      await model.createIndexes();
    }
    if (diff.toDrop && diff.toDrop.length > 0) {
      console.log(`   🗑️  Step 2: Dropping ${diff.toDrop.length} obsolete index(es)...`);
      for (const idxName of diff.toDrop) {
        await model.collection.dropIndex(idxName);
      }
    }
    await model.syncIndexes();
    const activeIndexes = await model.collection.indexes().catch(() => []);
    results[name] = activeIndexes;
    console.log(`✅ ${name} active indexes (${activeIndexes.length}):`);
    for (const idx of activeIndexes) {
      console.log(`   - ${idx.name}: ${JSON.stringify(idx.key)}`);
    }
  }

  logger.info('All collection indexes migrated and synced successfully.');
  console.log('\n🎉 All collection indexes migrated and synced successfully.');
  return { success: true, results };
};

const run = async () => {
  try {
    await connectDatabase();
    await migrateIndexes();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to migrate collection indexes:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
