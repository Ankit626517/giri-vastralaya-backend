import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import mongoose from 'mongoose';

import { auditIndexes } from '../../scripts/audit-indexes.js';
import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import InventoryLog from '../../src/models/inventory-log-model.js';
import ProcessedImage from '../../src/models/processed-image-model.js';
import Product from '../../src/models/product-model.js';
import Session from '../../src/models/session-model.js';
import User from '../../src/models/user-model.js';
import Wishlist from '../../src/models/wishlist-model.js';
import { verifyIntegrationUserPrivileges } from '../../src/utils/integration-safety-guard.js';

describe('Integration 01: Handshake, Connection & Indexes', () => {
  it('1. Handshake, SRV resolution and Atlas privilege whitelist verification', async () => {
    // Verify single active Mongoose connection
    assert.equal(mongoose.connections.length, 1);
    const targetDb = process.env.MONGODB_INTEGRATION_DB || 'giri_it_test';
    assert.equal(mongoose.connection.name, targetDb);

    // Verify live ping
    const pingRes = await mongoose.connection.db.admin().ping();
    assert.equal(pingRes.ok, 1);

    // Verify privilege whitelist
    const connStatus = await mongoose.connection.db
      .admin()
      .command({ connectionStatus: 1, showPrivileges: true });
    assert.doesNotThrow(() => {
      verifyIntegrationUserPrivileges(
        connStatus,
        targetDb,
        process.env.ALLOW_BROAD_INTEGRATION_USER === 'true',
      );
    });
  });

  it('2. Pre-clean drop verification: test database starts completely empty', async () => {
    const collections = await mongoose.connection.db.listCollections().toArray();
    const nonSystem = collections.filter((c) => !c.name.startsWith('system.'));
    assert.equal(
      nonSystem.length,
      0,
      `Pre-clean failed: collections exist: ${nonSystem.map((c) => c.name).join(', ')}`,
    );
  });

  it('3. migrate:indexes dry-run, apply, and in-sync audit on live Atlas cluster', async () => {
    const models = [User, Session, Category, Product, ProcessedImage, InventoryLog, Cart, Wishlist];

    // Ensure collections exist before indexing
    for (const model of models) {
      await mongoose.connection.createCollection(model.collection.name).catch(() => {});
    }

    // A. Dry-run: returns diff without writing indexes
    const dryRunSummary = await migrateIndexes({ apply: false });
    assert.ok(dryRunSummary, 'Dry run must return summary');

    // B. Apply: creates all defined schema indexes on Atlas
    await migrateIndexes({ apply: true });

    // C. Audit: diffIndexes should report 0 toDrop and 0 toCreate
    for (const model of models) {
      const diff = await model.diffIndexes();
      const toDrop = diff.toDrop || [];
      const toCreate = diff.toCreate || [];
      assert.equal(
        toCreate.length,
        0,
        `Unexpected missing indexes for ${model.collection.name}: ${JSON.stringify(toCreate)}`,
      );
      assert.equal(
        toDrop.length,
        0,
        `Unexpected stray indexes for ${model.collection.name}: ${JSON.stringify(toDrop)}`,
      );
    }

    // Run audit script directly
    await auditIndexes();
  });
});
