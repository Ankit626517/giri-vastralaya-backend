import assert from 'node:assert/strict';
import test from 'node:test';

test('Scripts smoke test: all files in scripts/ import cleanly without execution side-effects', async () => {
  // 1. backfill-effective-price.js
  const backfillModule = await import('../../scripts/backfill-effective-price.js');
  assert.equal(typeof backfillModule.backfillEffectivePrice, 'function');

  // 2. migrate-indexes.js
  const migrateModule = await import('../../scripts/migrate-indexes.js');
  assert.equal(typeof migrateModule.migrateIndexes, 'function');

  // 3. seed-admin.js
  const seedAdminModule = await import('../../scripts/seed-admin.js');
  assert.equal(typeof seedAdminModule.seedAdmin, 'function');

  // 4. seed-categories.js
  const seedCategoriesModule = await import('../../scripts/seed-categories.js');
  assert.equal(typeof seedCategoriesModule.seedCategories, 'function');
});
