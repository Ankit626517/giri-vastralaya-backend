import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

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

export const auditIndexes = async () => {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🔍 DATABASE INDEX AUDIT (READ-ONLY)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  console.log('PART 1: Collection Indexes & Schema Diff');
  console.log('─────────────────────────────────────────────────────────────────');

  for (const { name, model } of models) {
    const collName = model.collection.name;
    const existingIndexes = await model.collection.indexes().catch(() => []);
    const schemaIndexes = model.schema.indexes();
    const diff = await model.diffIndexes().catch(() => ({ toDrop: [], toCreate: [] }));

    console.log(`\n📦 Collection: ${collName} (${name})`);
    console.log(`   Current in MongoDB (${existingIndexes.length}):`);
    for (const idx of existingIndexes) {
      console.log(`     • ${idx.name}: ${JSON.stringify(idx.key)}`);
    }

    console.log(`   Defined in Schema (${schemaIndexes.length}):`);
    for (const [key, opts] of schemaIndexes) {
      console.log(`     • ${JSON.stringify(key)} ${opts ? JSON.stringify(opts) : ''}`);
    }

    const toDrop = diff.toDrop || [];
    const toCreate = diff.toCreate || [];

    if (toDrop.length === 0 && toCreate.length === 0) {
      console.log('   ✅ In Sync: No index drops or additions needed.');
    } else {
      if (toDrop.length > 0) {
        console.log(`   ⚠️  Would DROP (${toDrop.length}): ${toDrop.join(', ')}`);
      }
      if (toCreate.length > 0) {
        const createNames = toCreate
          .map((c) => (c.name ? c.name : JSON.stringify(c.key || c)))
          .join(', ');
        console.log(`   ➕ Would CREATE (${toCreate.length}): ${createNames}`);
      }
    }
  }

  console.log('\n\nPART 2: Query Execution Plan Explain ("executionStats")');
  console.log('─────────────────────────────────────────────────────────────────');

  const dummyId = new mongoose.Types.ObjectId();

  const queryBenchmarks = [
    {
      name: '1. Public product list default (newest)',
      queryFn: () =>
        Product.find({ isActive: true, isDeleted: false })
          .sort({ createdAt: -1, _id: -1 })
          .explain('executionStats'),
    },
    {
      name: '2. Sort price_asc',
      queryFn: () =>
        Product.find({ isActive: true, isDeleted: false })
          .sort({ minEffectivePrice: 1, _id: 1 })
          .explain('executionStats'),
    },
    {
      name: '3. Sort newest',
      queryFn: () =>
        Product.find({ isActive: true, isDeleted: false })
          .sort({ createdAt: -1, _id: -1 })
          .explain('executionStats'),
    },
    {
      name: '4. Sort popular (count first, average second)',
      queryFn: () =>
        Product.find({ isActive: true, isDeleted: false })
          .sort({ 'ratingsSummary.count': -1, 'ratingsSummary.average': -1, _id: -1 })
          .explain('executionStats'),
    },
    {
      name: '5. Category filter plus price sort',
      queryFn: () =>
        Product.find({ category: dummyId, isActive: true, isDeleted: false })
          .sort({ minEffectivePrice: 1, _id: 1 })
          .explain('executionStats'),
    },
    {
      name: '6. Gender filter (default newest sort)',
      queryFn: () =>
        Product.find({ gender: 'men', isActive: true, isDeleted: false })
          .sort({ createdAt: -1, _id: -1 })
          .explain('executionStats'),
    },
    {
      name: '7. Size plus color filter (multikey $elemMatch)',
      queryFn: () =>
        Product.find({
          variants: { $elemMatch: { size: 'M', colorKey: 'navy blue' } },
          isActive: true,
          isDeleted: false,
        }).explain('executionStats'),
    },
    {
      name: '8. Text search q',
      queryFn: () =>
        Product.find({
          $text: { $search: 'cotton' },
          isActive: true,
          isDeleted: false,
        }).explain('executionStats'),
    },
    {
      name: '9. Product by slug',
      queryFn: () =>
        Product.findOne({ slug: 'test-product', isDeleted: false }).explain('executionStats'),
    },
    {
      name: '10a. Inventory logs by sku',
      queryFn: () =>
        InventoryLog.find({ sku: 'SEED-TEST' }).sort({ createdAt: -1 }).explain('executionStats'),
    },
    {
      name: '10b. Inventory logs by product',
      queryFn: () =>
        InventoryLog.find({ product: dummyId }).sort({ createdAt: -1 }).explain('executionStats'),
    },
    {
      name: '11. Sessions by tokenHash',
      queryFn: () => Session.findOne({ tokenHash: 'dummyhash' }).explain('executionStats'),
    },
    {
      name: '12. User by email',
      queryFn: () =>
        User.findOne({ email: 'user@example.test', isDeleted: false }).explain('executionStats'),
    },
    {
      name: '13. Category by slug',
      queryFn: () =>
        Category.findOne({ slug: 'men-shirts', isDeleted: false }).explain('executionStats'),
    },
  ];

  const results = [];

  for (const bench of queryBenchmarks) {
    try {
      const explainRes = await bench.queryFn();
      const stats = explainRes.executionStats || {};
      const winningPlan =
        explainRes.queryPlanner?.winningPlan || explainRes.explain?.queryPlanner?.winningPlan || {};

      // Walk execution stages to check for COLLSCAN, SORT stage, and winning index
      let isCollscan = false;
      let hasSortStage = false;
      let winningIndexName = null;

      const inspectStage = (stage) => {
        if (!stage) return;
        if (stage.stage === 'COLLSCAN') {
          isCollscan = true;
        }
        if (stage.stage === 'SORT') {
          hasSortStage = true;
        }
        if (stage.indexName) {
          winningIndexName = stage.indexName;
        }
        if (stage.inputStage) {
          inspectStage(stage.inputStage);
        }
        if (Array.isArray(stage.inputStages)) {
          stage.inputStages.forEach(inspectStage);
        }
      };

      inspectStage(winningPlan);
      if (explainRes.executionStats?.executionStages) {
        inspectStage(explainRes.executionStats.executionStages);
      }

      const totalDocs = stats.totalDocsExamined ?? 0;
      const totalKeys = stats.totalKeysExamined ?? 0;
      const nReturned = stats.nReturned ?? 0;
      const executionMs = stats.executionTimeMillis ?? 0;

      const flags = [];
      if (isCollscan) flags.push('⚠️ COLLSCAN');
      if (hasSortStage) flags.push('⚠️ IN-MEMORY SORT STAGE');
      if (nReturned > 0 && totalDocs > nReturned * 3) {
        flags.push(`⚠️ OVER-FETCH (docsExamined ${totalDocs} >> nReturned ${nReturned})`);
      }

      const status =
        flags.length > 0 ? flags.join(', ') : `✅ IXSCAN: ${winningIndexName || 'INDEX'}`;
      console.log(`\n📋 ${bench.name}`);
      console.log(`   Status: ${status}`);
      console.log(`   Winning Index: ${winningIndexName || 'None'}`);
      console.log(`   In-Memory Sort: ${hasSortStage ? 'YES (Blocking)' : 'NO (Indexed Sort)'}`);
      console.log(
        `   Stats: totalDocsExamined=${totalDocs}, totalKeysExamined=${totalKeys}, nReturned=${nReturned}, executionTimeMillis=${executionMs}`,
      );

      results.push({
        name: bench.name,
        winningIndex: winningIndexName,
        isCollscan,
        hasSortStage,
        stats: {
          totalDocsExamined: totalDocs,
          totalKeysExamined: totalKeys,
          nReturned,
          executionTimeMillis: executionMs,
        },
        flags,
      });
    } catch (err) {
      console.log(`\n📋 ${bench.name}`);
      console.log(`   ❌ Explain Error: ${err.message}`);
      results.push({
        name: bench.name,
        error: err.message,
      });
    }
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🎉 Index Audit Complete.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  return results;
};

const run = async () => {
  try {
    await connectDatabase();
    await auditIndexes();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to run index audit:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
