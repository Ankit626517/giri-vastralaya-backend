import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

import { getDatabaseUri } from '../src/config/env.js';
import Category from '../src/models/category-model.js';
import InventoryLog from '../src/models/inventory-log-model.js';
import Product from '../src/models/product-model.js';
import Session from '../src/models/session-model.js';
import User from '../src/models/user-model.js';

export const runPerfExplain = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run perf:explain in production environment!');
  }

  const baseUri = getDatabaseUri();
  const uriObj = new URL(baseUri.startsWith('mongodb') ? baseUri : `mongodb://${baseUri}`);
  const realDbName = uriObj.pathname.replace(/^\//, '') || 'giri_vastralaya';

  // Strict safety check: must use an isolated temporary database
  const tempDbName = `${realDbName}_temp_perf_benchmark`;
  if (tempDbName === realDbName || !tempDbName.includes('temp_perf')) {
    throw new Error(
      `Safety refusal: Cannot run benchmark against real database name: ${realDbName}`,
    );
  }

  uriObj.pathname = `/${tempDbName}`;
  const tempUri = uriObj.toString();

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('⚡ INDEX PERFORMANCE BENCHMARK & EXPLAIN (5,000 PRODUCTS)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🔒 Target Database: ${tempDbName} (TEMPORARY ONLY)`);
  console.log(`🛡️  Real Database:   ${realDbName} (Untouched)`);

  const conn = await mongoose
    .createConnection(tempUri, {
      autoIndex: false,
      autoCreate: false,
    })
    .asPromise();

  // Compile models on the temporary connection
  const benchmarkProductSchema = Product.schema.clone();
  const TempProduct = conn.model('Product', benchmarkProductSchema);
  const TempCategory = conn.model('Category', Category.schema);
  const TempInventoryLog = conn.model('InventoryLog', InventoryLog.schema);
  const TempUser = conn.model('User', User.schema);
  const TempSession = conn.model('Session', Session.schema);

  try {
    console.log('\n📦 Step 1: Building schema indexes on temporary database...');
    await TempProduct.syncIndexes();
    // Ensure both legacy color index and new colorKey index exist for 7a vs 7b comparison
    await TempProduct.collection.createIndex(
      { isActive: 1, isDeleted: 1, 'variants.size': 1, 'variants.color': 1 },
      { name: 'isActive_1_isDeleted_1_variants.size_1_variants.color_1' },
    );
    await TempProduct.collection.createIndex(
      { isActive: 1, isDeleted: 1, 'variants.size': 1, 'variants.colorKey': 1 },
      { name: 'isActive_1_isDeleted_1_variants.size_1_variants.colorKey_1' },
    );
    await TempCategory.syncIndexes();
    await TempInventoryLog.syncIndexes();
    await TempUser.syncIndexes();
    await TempSession.syncIndexes();
    console.log('✅ Indexes synchronized on temporary database.');

    console.log('\n🌱 Step 2: Seeding categories and users...');
    const testCat = await TempCategory.create({
      name: 'Men Shirts',
      slug: 'men-shirts',
      isActive: true,
      sortOrder: 1,
    });
    const testUser = await TempUser.create({
      name: 'Benchmark User',
      email: 'bench.user@example.test',
      password: 'SamplePassword123!',
      role: 'user',
    });
    await TempSession.create({
      user: testUser._id,
      tokenHash: 'dummyhash1234567890',
      expiresAt: new Date(Date.now() + 86400000),
      revoked: false,
    });

    console.log('\n📦 Step 3: Generating and bulk inserting 5,000 synthetic products...');
    const BATCH_SIZE = 1000;
    const TOTAL_PRODUCTS = 5000;
    const genders = ['men', 'women', 'unisex'];
    const sizes = ['S', 'M', 'L', 'XL', 'XXL'];
    const colors = ['Sky Blue', 'Olive Green', 'Jet Black', 'Crimson Red', 'Pure White'];
    const fabrics = ['Cotton', 'Linen', 'Silk', 'Denim', 'Rayon'];

    const KNOWN_SAMPLE_SLUG = 'synthetic-benchmark-known-slug';
    const sampleSku = 'SEED-PERF-00100-M';
    let sampleProductId = null;

    for (let batch = 0; batch < TOTAL_PRODUCTS / BATCH_SIZE; batch += 1) {
      const docs = [];
      for (let i = 0; i < BATCH_SIZE; i += 1) {
        const index = batch * BATCH_SIZE + i;
        const gender = genders[index % genders.length];

        // Ensure at least 300 products have size M and color Red for representative benchmark metrics
        const isMatchedSizeColor = index < 300;
        const size = isMatchedSizeColor ? 'M' : sizes[index % sizes.length];
        const color = isMatchedSizeColor ? 'Red' : colors[index % colors.length];
        const colorKey = color.toLowerCase();

        const fabric = fabrics[index % fabrics.length];
        const basePrice = 50000 + (index % 50) * 10000;
        const discountPrice = index % 3 === 0 ? basePrice - 10000 : null;
        const minPrice = discountPrice || basePrice;

        const isKnownSlug = index === 100;
        const slug = isKnownSlug
          ? KNOWN_SAMPLE_SLUG
          : `synthetic-${fabric.toLowerCase()}-${gender}-shirt-${index}`;

        docs.push({
          title: `Synthetic ${fabric} ${gender === 'men' ? 'Shirt' : 'Saree'} ${index}`,
          slug,
          category: testCat._id,
          gender,
          fabric,
          fit: 'regular',
          hsnCode: '6205',
          basePrice,
          discountPrice,
          minEffectivePrice: minPrice,
          maxEffectivePrice: basePrice,
          description: `High performance benchmark test item crafted with ${fabric} fabric.`,
          tags: ['benchmark', fabric.toLowerCase(), gender, 'synthetic'],
          variants: [
            {
              sku: `SEED-PERF-${index.toString().padStart(5, '0')}-${size}`,
              size,
              color,
              colorKey,
              stock: (index % 100) + 1,
            },
          ],
          ratingsSummary: {
            count: index % 300,
            average: 1.0 + (index % 40) / 10,
          },
          isActive: isKnownSlug ? true : index % 20 !== 0, // 95% active (known slug guaranteed active)
          isDeleted: isKnownSlug ? false : index % 50 === 0, // 2% deleted (known slug guaranteed not deleted)
          createdAt: new Date(Date.now() - (index % 90) * 86400000),
        });
      }
      const inserted = await TempProduct.insertMany(docs);
      if (!sampleProductId && inserted[100]) {
        sampleProductId = inserted[100]._id;
      }
      process.stdout.write(
        `   Inserted ${((batch + 1) * BATCH_SIZE).toLocaleString()} / ${TOTAL_PRODUCTS.toLocaleString()} products...\r`,
      );
    }
    console.log(`\n✅ 5,000 synthetic products inserted.`);

    console.log('\n📝 Step 4: Seeding sample inventory logs...');
    await TempInventoryLog.create([
      {
        product: sampleProductId,
        variantId: new mongoose.Types.ObjectId(),
        sku: sampleSku,
        changeAmount: 50,
        reason: 'initial',
        reference: { entityType: 'system', entityId: 'SEED-CATALOG-INITIAL' },
        actor: { actorType: 'system', actorId: null },
        beforeStock: 0,
        afterStock: 50,
        notes: 'Benchmark seed log',
      },
    ]);

    console.log('\n🔍 Step 5: Executing explain("executionStats") for 13 workloads:');
    console.log('─────────────────────────────────────────────────────────────────');

    const benchmarks = [
      {
        name: '1. Public product list default (newest)',
        queryFn: () =>
          TempProduct.find({ isActive: true, isDeleted: false })
            .sort({ createdAt: -1, _id: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '2. Sort price_asc',
        queryFn: () =>
          TempProduct.find({ isActive: true, isDeleted: false })
            .sort({ minEffectivePrice: 1, _id: 1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '3. Sort newest',
        queryFn: () =>
          TempProduct.find({ isActive: true, isDeleted: false })
            .sort({ createdAt: -1, _id: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '4. Sort popular (ratingsSummary.count desc, average desc)',
        queryFn: () =>
          TempProduct.find({ isActive: true, isDeleted: false })
            .sort({ 'ratingsSummary.count': -1, 'ratingsSummary.average': -1, _id: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '5. Category filter plus price sort',
        queryFn: () =>
          TempProduct.find({ category: testCat._id, isActive: true, isDeleted: false })
            .sort({ minEffectivePrice: 1, _id: 1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '6. Gender filter (default newest sort)',
        queryFn: () =>
          TempProduct.find({ gender: 'men', isActive: true, isDeleted: false })
            .sort({ createdAt: -1, _id: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '7a. Size M + Color Red (multikey index with regex /^Red$/i, hint isActive_1_isDeleted_1_variants.size_1_variants.color_1)',
        queryFn: () =>
          TempProduct.find({
            variants: { $elemMatch: { size: 'M', color: /^Red$/i } },
            isActive: true,
            isDeleted: false,
          })
            .hint('isActive_1_isDeleted_1_variants.size_1_variants.color_1')
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '7b. Size M + ColorKey red (multikey index with exact match, hint isActive_1_isDeleted_1_variants.size_1_variants.colorKey_1)',
        queryFn: () =>
          TempProduct.find({
            variants: { $elemMatch: { size: 'M', colorKey: 'red' } },
            isActive: true,
            isDeleted: false,
          })
            .hint('isActive_1_isDeleted_1_variants.size_1_variants.colorKey_1')
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '8. Text search q',
        queryFn: () =>
          TempProduct.find({
            $text: { $search: 'cotton' },
            isActive: true,
            isDeleted: false,
          })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '9. Product by slug (known sample slug)',
        queryFn: () =>
          TempProduct.findOne({
            slug: KNOWN_SAMPLE_SLUG,
            isDeleted: false,
          }).explain('executionStats'),
      },
      {
        name: '10a. Inventory logs by sku',
        queryFn: () =>
          TempInventoryLog.find({ sku: sampleSku })
            .sort({ createdAt: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '10b. Inventory logs by product',
        queryFn: () =>
          TempInventoryLog.find({ product: sampleProductId })
            .sort({ createdAt: -1 })
            .limit(20)
            .explain('executionStats'),
      },
      {
        name: '11. Sessions by tokenHash',
        queryFn: () =>
          TempSession.findOne({ tokenHash: 'dummyhash1234567890' }).explain('executionStats'),
      },
      {
        name: '12. User by email',
        queryFn: () =>
          TempUser.findOne({ email: 'bench.user@example.test', isDeleted: false }).explain(
            'executionStats',
          ),
      },
      {
        name: '13. Category by slug',
        queryFn: () =>
          TempCategory.findOne({ slug: 'men-shirts', isDeleted: false }).explain('executionStats'),
      },
    ];

    for (const bench of benchmarks) {
      const explainRes = await bench.queryFn();
      const stats = explainRes.executionStats || {};
      const winningPlan =
        explainRes.queryPlanner?.winningPlan || explainRes.explain?.queryPlanner?.winningPlan || {};

      let isCollscan = false;
      let hasSortStage = false;
      let winningIndexName = null;

      const inspectStage = (stage) => {
        if (!stage) return;
        if (stage.stage === 'COLLSCAN') isCollscan = true;
        if (stage.stage === 'SORT') hasSortStage = true;
        if (stage.indexName) winningIndexName = stage.indexName;
        if (stage.inputStage) inspectStage(stage.inputStage);
        if (Array.isArray(stage.inputStages)) stage.inputStages.forEach(inspectStage);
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
      console.log(`   Status:         ${status}`);
      console.log(`   Winning Index:  ${winningIndexName || 'None'}`);
      console.log(
        `   In-Memory Sort: ${hasSortStage ? '⚠️ YES (Blocking memory sort)' : '✅ NO (Index covered)'}`,
      );
      console.log(
        `   Metrics:        totalDocsExamined=${totalDocs}, totalKeysExamined=${totalKeys}, nReturned=${nReturned}, executionTimeMillis=${executionMs}ms`,
      );
    }
  } finally {
    console.log('\n🧹 Cleaning up: dropping temporary database...');
    await conn.dropDatabase().catch(() => {});
    await conn.close().catch(() => {});
    console.log('✅ Temporary database dropped and connection closed.');
  }
};

const run = async () => {
  try {
    await runPerfExplain();
    process.exit(0);
  } catch (error) {
    console.error('❌ Benchmark error:', error.message);
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
