import assert from 'node:assert/strict';
import test from 'node:test';

test('Scripts smoke test: all files in scripts/ import cleanly without execution side-effects', async () => {
  const [
    backfillModule,
    migrateModule,
    seedAdminModule,
    seedCategoriesModule,
    auditModule,
    seedProductsModule,
    perfModule,
  ] = await Promise.all([
    import('../../scripts/backfill-effective-price.js'),
    import('../../scripts/migrate-indexes.js'),
    import('../../scripts/seed-admin.js'),
    import('../../scripts/seed-categories.js'),
    import('../../scripts/audit-indexes.js'),
    import('../../scripts/seed-products.js'),
    import('../../scripts/perf-explain.js'),
  ]);

  assert.equal(typeof backfillModule.backfillEffectivePrice, 'function');
  assert.equal(typeof migrateModule.migrateIndexes, 'function');
  assert.equal(typeof seedAdminModule.seedAdmin, 'function');
  assert.equal(typeof seedCategoriesModule.seedCategories, 'function');
  assert.equal(typeof auditModule.auditIndexes, 'function');
  assert.equal(typeof seedProductsModule.seedProducts, 'function');
  assert.equal(typeof seedProductsModule.cleanSeedProducts, 'function');
  assert.equal(typeof perfModule.runPerfExplain, 'function');
});
