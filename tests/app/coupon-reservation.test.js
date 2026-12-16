import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import mongoose from 'mongoose';

import { COUPON_USAGE_STATUSES } from '../../src/constants/coupon-constants.js';
import Coupon from '../../src/models/coupon-model.js';
import CouponUsage from '../../src/models/coupon-usage-model.js';
import CouponUserCounter from '../../src/models/coupon-user-counter-model.js';
import {
  commitCouponUsage,
  releaseCouponUsage,
  reserveCouponUsage,
} from '../../src/services/coupon-reservation-service.js';

const origCouponFindOneAndUpdate = Coupon.findOneAndUpdate;
const origCouponFindById = Coupon.findById;
const origUsageFindOne = CouponUsage.findOne;
const origUsageCreate = CouponUsage.create;
const origUsageFindOneAndUpdate = CouponUsage.findOneAndUpdate;
const origCounterFindOneAndUpdate = CouponUserCounter.findOneAndUpdate;
const origCounterFindOne = CouponUserCounter.findOne;
const origCounterCreate = CouponUserCounter.create;

const restoreMocks = () => {
  Coupon.findOneAndUpdate = origCouponFindOneAndUpdate;
  Coupon.findById = origCouponFindById;
  CouponUsage.findOne = origUsageFindOne;
  CouponUsage.create = origUsageCreate;
  CouponUsage.findOneAndUpdate = origUsageFindOneAndUpdate;
  CouponUserCounter.findOneAndUpdate = origCounterFindOneAndUpdate;
  CouponUserCounter.findOne = origCounterFindOne;
  CouponUserCounter.create = origCounterCreate;
};

afterEach(restoreMocks);

const couponId = new mongoose.Types.ObjectId();
const userId = new mongoose.Types.ObjectId();
const orderId = new mongoose.Types.ObjectId();

test('reserveCouponUsage reserves total and per-user capacity and is idempotent per order', async () => {
  restoreMocks();

  CouponUsage.findOne = () => ({ lean: async () => null });
  Coupon.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: couponId,
      totalUsageLimit: 5,
      perUserLimit: 1,
      usedCount: 0,
      reservedCount: 1,
    }),
  });
  CouponUserCounter.findOneAndUpdate = () => ({ lean: async () => null });
  CouponUserCounter.findOne = () => ({ lean: async () => null });
  CouponUserCounter.create = async (docs) => docs;
  CouponUsage.create = async (docs) => docs;

  const res = await reserveCouponUsage({
    couponId,
    userId,
    orderId,
    expiresAt: new Date(Date.now() + 900_000),
  });
  assert.equal(res.alreadyReserved, false);
  assert.equal(res.couponUsage.status, COUPON_USAGE_STATUSES.RESERVED);

  // Idempotent retry for same coupon + order + user
  CouponUsage.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      coupon: couponId,
      user: userId,
      order: orderId,
      status: COUPON_USAGE_STATUSES.RESERVED,
    }),
  });
  const retry = await reserveCouponUsage({ couponId, userId, orderId });
  assert.equal(retry.alreadyReserved, true);
});

test('reserveCouponUsage enforces total limit and per-user limit failures', async () => {
  restoreMocks();

  CouponUsage.findOne = () => ({ lean: async () => null });
  Coupon.findOneAndUpdate = () => ({ lean: async () => null });
  Coupon.findById = () => ({
    lean: async () => ({
      _id: couponId,
      isDeleted: false,
      isActive: true,
      startsAt: new Date(Date.now() - 10_000),
      expiresAt: new Date(Date.now() + 10_000),
      totalUsageLimit: 1,
      usedCount: 1,
    }),
  });

  await assert.rejects(() => reserveCouponUsage({ couponId, userId, orderId }), {
    code: 'COUPON_USAGE_LIMIT_REACHED',
  });

  // Per-user limit reached
  Coupon.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: couponId,
      totalUsageLimit: null,
      perUserLimit: 1,
    }),
  });
  CouponUserCounter.findOneAndUpdate = () => ({ lean: async () => null });
  CouponUserCounter.findOne = () => ({
    lean: async () => ({ coupon: couponId, user: userId, activeCount: 1 }),
  });

  await assert.rejects(() => reserveCouponUsage({ couponId, userId, orderId }), {
    code: 'COUPON_USER_LIMIT_REACHED',
  });
});

test('commitCouponUsage and releaseCouponUsage enforce lifecycle transitions and idempotency', async () => {
  restoreMocks();

  // Commit RESERVED -> REDEEMED
  CouponUsage.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      coupon: couponId,
      user: userId,
      order: orderId,
      status: COUPON_USAGE_STATUSES.REDEEMED,
    }),
  });
  let couponInc = null;
  Coupon.findOneAndUpdate = (_f, u) => {
    couponInc = u.$inc;
    return {};
  };

  const committed = await commitCouponUsage({ orderId });
  assert.equal(committed.alreadyCommitted, false);
  assert.deepEqual(couponInc, { reservedCount: -1, usedCount: 1 });

  // Duplicate commit is idempotent
  CouponUsage.findOneAndUpdate = () => ({ lean: async () => null });
  CouponUsage.findOne = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      coupon: couponId,
      order: orderId,
      status: COUPON_USAGE_STATUSES.REDEEMED,
    }),
  });
  const dupCommit = await commitCouponUsage({ orderId });
  assert.equal(dupCommit.alreadyCommitted, true);

  // Cannot release REDEEMED usage
  await assert.rejects(() => releaseCouponUsage({ orderId }), {
    code: 'COUPON_ALREADY_REDEEMED',
  });

  // Release RESERVED -> RELEASED restores Coupon + CouponUserCounter
  CouponUsage.findOneAndUpdate = () => ({
    lean: async () => ({
      _id: new mongoose.Types.ObjectId(),
      coupon: couponId,
      user: userId,
      order: orderId,
      status: COUPON_USAGE_STATUSES.RELEASED,
    }),
  });
  let counterInc = null;
  Coupon.findOneAndUpdate = (_f, u) => {
    couponInc = u.$inc;
    return {};
  };
  CouponUserCounter.findOneAndUpdate = (_f, u) => {
    counterInc = u.$inc;
    return {};
  };

  const released = await releaseCouponUsage({ orderId });
  assert.equal(released.alreadyReleased, false);
  assert.deepEqual(couponInc, { reservedCount: -1 });
  assert.deepEqual(counterInc, { activeCount: -1 });
});
