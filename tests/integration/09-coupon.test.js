import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import mongoose from 'mongoose';

import { migrateIndexes } from '../../scripts/migrate-indexes.js';
import Cart from '../../src/models/cart-model.js';
import Category from '../../src/models/category-model.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import Product from '../../src/models/product-model.js';
import User from '../../src/models/user-model.js';
import { addItemToCart } from '../../src/services/cart-service.js';
import {
  createCoupon,
  getCouponByIdAdmin,
  listCouponsAdmin,
  softDeleteCoupon,
  updateCoupon,
  validateCouponForCustomer,
} from '../../src/services/coupon-service.js';

describe('Integration 09: Coupon Management, Lifecycle & Cart Validation', () => {
  const createdUserIds = [];
  const createdCategoryIds = [];
  const createdProductIds = [];
  const createdCouponIds = [];
  const createdUsageIds = [];

  const VALID_START = new Date('2025-01-01T00:00:00.000Z');
  const VALID_END = new Date('2028-01-01T00:00:00.000Z');

  const createTestUser = async (role = 'user') => {
    const user = await User.create({
      name: `Coupon ${role} Tester`,
      email: `coupon.${role}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      password: 'HashedTestPassword123!',
      role,
      emailVerified: true,
      isDeleted: false,
    });
    createdUserIds.push(user._id);
    return user;
  };

  const createTestProductWithStock = async (adminId, pricePaise = 200000, stock = 10) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const category = await Category.create({
      name: `Coupon Cat ${suffix}`,
      slug: `coupon-cat-${suffix}`,
      isActive: true,
      isDeleted: false,
    });
    createdCategoryIds.push(category._id);

    const product = await Product.create({
      title: `Coupon Test Kurta ${suffix}`,
      slug: `coupon-test-kurta-${suffix}`,
      description: 'Test product for coupon integration validation',
      category: category._id,
      gender: 'men',
      fabric: '100% Cotton',
      fit: 'regular',
      hsnCode: '6205',
      basePrice: pricePaise,
      discountPrice: pricePaise,
      minEffectivePrice: pricePaise,
      maxEffectivePrice: pricePaise,
      isActive: true,
      isDeleted: false,
      createdBy: adminId,
      variants: [
        {
          color: 'Navy',
          colorKey: 'navy',
          size: 'L',
          sku: `CPN-${suffix.toUpperCase()}`,
          stock,
        },
      ],
    });
    createdProductIds.push(product._id);
    return product;
  };

  before(async () => {
    await migrateIndexes({ apply: true });
  });

  after(async () => {
    if (createdUsageIds.length > 0) {
      await CouponUsage.deleteMany({ _id: { $in: createdUsageIds } });
    }
    if (createdCouponIds.length > 0) {
      await Coupon.deleteMany({ _id: { $in: createdCouponIds } });
    }
    if (createdUserIds.length > 0) {
      await Cart.deleteMany({ user: { $in: createdUserIds } });
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
    if (createdProductIds.length > 0) {
      await Product.deleteMany({ _id: { $in: createdProductIds } });
    }
    if (createdCategoryIds.length > 0) {
      await Category.deleteMany({ _id: { $in: createdCategoryIds } });
    }
  });

  it('46. Real MongoDB coupon CRUD, IST display, lifecycle filters, sorting, and soft delete', async () => {
    const admin = await createTestUser('admin');
    const code = `ITCRUD_${Date.now()}`;

    const created = await createCoupon(
      {
        name: 'Festival Offer',
        description: '15% off for festive season',
        code: ` ${code.toLowerCase()} `,
        type: 'percent',
        value: 15,
        minOrderAmount: 50000,
        maxDiscount: 30000,
        startsAt: VALID_START,
        expiresAt: VALID_END,
        totalUsageLimit: 50,
        isActive: true,
      },
      admin._id,
    );
    createdCouponIds.push(created.id);

    assert.equal(created.code, code);
    assert.equal(created.name, 'Festival Offer');
    assert.equal(created.effectiveStatus, 'ACTIVE');
    assert.equal(created.remainingUsageCount, 50);
    assert.ok(created.startsAtIst.endsWith('+05:30'));

    const fetched = await getCouponByIdAdmin(created.id);
    assert.equal(fetched.id, created.id);

    const listed = await listCouponsAdmin({
      search: code,
      status: 'active',
      sortBy: 'expiresAt',
      sortOrder: 'asc',
    });
    assert.ok(listed.coupons.some((c) => c.id === created.id));

    // Expire and reactivate by extending expiresAt
    await updateCoupon(created.id, { expiresAt: new Date('2025-02-01T00:00:00.000Z') }, admin._id);
    const expiredList = await listCouponsAdmin({ search: code, status: 'expired' });
    assert.equal(expiredList.coupons.length, 1);
    assert.equal(expiredList.coupons[0].effectiveStatus, 'EXPIRED');

    const reactivated = await updateCoupon(created.id, { expiresAt: VALID_END }, admin._id);
    assert.equal(reactivated.effectiveStatus, 'ACTIVE');

    const deleted = await softDeleteCoupon(created.id, admin._id);
    assert.equal(deleted.isDeleted, true);
    assert.equal(deleted.effectiveStatus, 'DELETED');

    const listedAfterDelete = await listCouponsAdmin({ search: code });
    assert.equal(listedAfterDelete.coupons.length, 0);

    await assert.rejects(() => getCouponByIdAdmin(created.id), { code: 'COUPON_NOT_FOUND' });
  });

  it('47. Unique index enforcement & concurrent duplicate-code creation', async () => {
    const admin = await createTestUser('admin');
    const code = `ITRACE_${Date.now()}`;

    const results = await Promise.allSettled([
      createCoupon(
        {
          name: 'Race Coupon',
          code,
          type: 'flat',
          value: 10000,
          startsAt: VALID_START,
          expiresAt: VALID_END,
        },
        admin._id,
      ),
      createCoupon(
        {
          name: 'Race Coupon',
          code,
          type: 'flat',
          value: 10000,
          startsAt: VALID_START,
          expiresAt: VALID_END,
        },
        admin._id,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, 'COUPON_ALREADY_EXISTS');

    const createdId = fulfilled[0].value.id;
    createdCouponIds.push(createdId);

    // Soft-deleting the coupon keeps its code reserved
    await softDeleteCoupon(createdId, admin._id);
    await assert.rejects(
      () =>
        createCoupon(
          {
            name: 'Race Coupon',
            code,
            type: 'flat',
            value: 10000,
            startsAt: VALID_START,
            expiresAt: VALID_END,
          },
          admin._id,
        ),
      { code: 'COUPON_ALREADY_EXISTS' },
    );
  });

  it('48. Real cart-based discount validation, concurrent repeat validation, and soft-delete rejection', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProductWithStock(admin._id, 200000, 10);

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 1,
    });

    const code = `ITCART_${Date.now()}`;
    const coupon = await createCoupon(
      {
        name: 'Cart Test Coupon',
        code,
        type: 'percent',
        value: 10,
        minOrderAmount: 100000,
        maxDiscount: 25000,
        startsAt: VALID_START,
        expiresAt: VALID_END,
        isActive: true,
      },
      admin._id,
    );
    createdCouponIds.push(coupon.id);

    // Concurrent repeated validations must all succeed without mutating usedCount or CouponUsage
    const validations = await Promise.all(
      Array.from({ length: 5 }, () => validateCouponForCustomer({ userId: customer._id, code })),
    );

    for (const v of validations) {
      assert.equal(v.code, code);
      assert.equal(v.cartSubtotal, 200000);
      assert.equal(v.discount, 20000);
      assert.equal(v.discountedSubtotal, 180000);
    }

    const freshCoupon = await Coupon.findById(coupon.id).lean();
    assert.equal(freshCoupon.usedCount, 0);
    const usageCount = await CouponUsage.countDocuments({ coupon: coupon.id });
    assert.equal(usageCount, 0);

    // Soft-deleted coupon must be rejected on customer validation
    await softDeleteCoupon(coupon.id, admin._id);
    await assert.rejects(() => validateCouponForCustomer({ userId: customer._id, code }), {
      code: 'COUPON_NOT_FOUND',
    });
  });

  it('49. Usage limit lookup using isolated test fixtures (per-user & total limits)', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProductWithStock(admin._id, 150000, 10);

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 1,
    });

    const code = `ITLIMIT_${Date.now()}`;
    const coupon = await createCoupon(
      {
        name: 'Single Use Coupon',
        code,
        type: 'flat',
        value: 15000,
        startsAt: VALID_START,
        expiresAt: VALID_END,
        totalUsageLimit: 5,
        perUserLimit: 1,
        isActive: true,
      },
      admin._id,
    );
    createdCouponIds.push(coupon.id);

    // Insert isolated CouponUsage fixture for this user
    const usage = await CouponUsage.create({
      coupon: coupon.id,
      user: customer._id,
      order: new mongoose.Types.ObjectId(),
    });
    createdUsageIds.push(usage._id);

    await assert.rejects(() => validateCouponForCustomer({ userId: customer._id, code }), {
      code: 'COUPON_USER_LIMIT_REACHED',
    });
  });

  it('50. Existing coupon usage records cannot be bypassed by modifying or reactivating a coupon', async () => {
    const admin = await createTestUser('admin');
    const customer = await createTestUser('user');
    const product = await createTestProductWithStock(admin._id, 200000, 10);

    await addItemToCart({
      userId: customer._id,
      productId: product._id.toString(),
      variantSku: product.variants[0].sku,
      quantity: 1,
    });

    const originalCode = `ITBYPASS_${Date.now()}`;
    const coupon = await createCoupon(
      {
        name: 'Single Use Original',
        code: originalCode,
        type: 'flat',
        value: 10000,
        startsAt: VALID_START,
        expiresAt: VALID_END,
        perUserLimit: 1,
        isActive: true,
      },
      admin._id,
    );
    createdCouponIds.push(coupon.id);

    const usage = await CouponUsage.create({
      coupon: coupon.id,
      user: customer._id,
      order: new mongoose.Types.ObjectId(),
    });
    createdUsageIds.push(usage._id);

    // Admin renames code, extends expiry, and toggles active status
    const renamedCode = `ITBYPASS_RENAMED_${Date.now()}`;
    await updateCoupon(coupon.id, { isActive: false }, admin._id);
    await updateCoupon(
      coupon.id,
      {
        code: renamedCode,
        isActive: true,
        expiresAt: new Date('2029-01-01T00:00:00.000Z'),
        value: 20000,
      },
      admin._id,
    );

    // Customer still cannot bypass per-user usage limit using the modified/reactivated coupon
    await assert.rejects(
      () => validateCouponForCustomer({ userId: customer._id, code: renamedCode }),
      { code: 'COUPON_USER_LIMIT_REACHED' },
    );
  });
});
