import mongoose from 'mongoose';

import { COUPON_USAGE_STATUSES } from '../constants/coupon-constants.js';
import Coupon from '../models/coupon-model.js';
import CouponUsage from '../models/coupon-usage-model.js';
import CouponUserCounter from '../models/coupon-user-counter-model.js';
import { AppError } from '../utils/app-error.js';

const runWithOptionalTransaction = async (callerSession, fn) => {
  if (callerSession) {
    return fn(callerSession);
  }

  const isConnected = mongoose.connection?.readyState === 1;
  if (isConnected && typeof mongoose.startSession === 'function') {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  return fn(null);
};

const resolveCouponReservationFailure = async (couponId, now, sessionOpt) => {
  const coupon = await Coupon.findById(couponId, null, sessionOpt).lean();
  if (!coupon || coupon.isDeleted) {
    throw new AppError('Coupon not found', 404, 'COUPON_NOT_FOUND');
  }
  if (!coupon.isActive) {
    throw new AppError('This coupon is currently inactive', 400, 'COUPON_INACTIVE');
  }
  if (coupon.startsAt && now < new Date(coupon.startsAt)) {
    throw new AppError('This coupon is not active yet', 400, 'COUPON_NOT_STARTED');
  }
  if (coupon.expiresAt && now >= new Date(coupon.expiresAt)) {
    throw new AppError('This coupon has expired', 400, 'COUPON_EXPIRED');
  }
  throw new AppError(
    'This coupon has reached its total usage limit',
    400,
    'COUPON_USAGE_LIMIT_REACHED',
  );
};

/**
 * Atomically reserves coupon total and per-user capacity inside a transaction.
 */
export const reserveCouponUsage = async ({
  couponId,
  userId,
  orderId,
  expiresAt = null,
  now = new Date(),
  session: callerSession = null,
}) => {
  if (!couponId || !userId || !orderId) {
    throw new AppError(
      'couponId, userId, and orderId are required to reserve coupon usage',
      400,
      'VALIDATION_ERROR',
    );
  }

  return runWithOptionalTransaction(callerSession, async (session) => {
    const sessionOpt = session ? { session } : {};

    // 1. Idempotency check for same coupon + order
    const existingUsage = await CouponUsage.findOne(
      { coupon: couponId, order: orderId },
      null,
      sessionOpt,
    ).lean();

    if (existingUsage) {
      if (existingUsage.user?.toString() !== userId.toString()) {
        throw new AppError(
          'Coupon reservation conflicts with another customer order',
          409,
          'COUPON_RESERVATION_CONFLICT',
        );
      }
      if (existingUsage.status === COUPON_USAGE_STATUSES.RESERVED) {
        return { couponUsage: existingUsage, alreadyReserved: true };
      }
      throw new AppError(
        `Coupon reservation already exists in status '${existingUsage.status}'`,
        409,
        'COUPON_RESERVATION_CONFLICT',
      );
    }

    // 2. Atomically reserve total coupon capacity
    const reservedCoupon = await Coupon.findOneAndUpdate(
      {
        _id: couponId,
        isDeleted: false,
        isActive: true,
        startsAt: { $lte: now },
        expiresAt: { $gt: now },
        $or: [
          { totalUsageLimit: null },
          {
            $expr: {
              $lt: [
                { $add: ['$usedCount', { $ifNull: ['$reservedCount', 0] }] },
                '$totalUsageLimit',
              ],
            },
          },
        ],
      },
      { $inc: { reservedCount: 1 } },
      { returnDocument: 'after', ...sessionOpt },
    ).lean();

    if (!reservedCoupon) {
      await resolveCouponReservationFailure(couponId, now, sessionOpt);
    }

    // 3. Concurrency-safe per-user capacity reservation
    if (reservedCoupon.perUserLimit !== null && reservedCoupon.perUserLimit !== undefined) {
      const incrementedCounter = await CouponUserCounter.findOneAndUpdate(
        {
          coupon: couponId,
          user: userId,
          activeCount: { $lt: reservedCoupon.perUserLimit },
        },
        { $inc: { activeCount: 1 } },
        { returnDocument: 'after', ...sessionOpt },
      ).lean();

      if (!incrementedCounter) {
        const existingCounter = await CouponUserCounter.findOne(
          { coupon: couponId, user: userId },
          null,
          sessionOpt,
        ).lean();

        if (existingCounter) {
          throw new AppError(
            'You have already reached the usage limit for this coupon',
            400,
            'COUPON_USER_LIMIT_REACHED',
          );
        }

        await CouponUserCounter.create(
          [{ coupon: couponId, user: userId, activeCount: 1 }],
          sessionOpt,
        );
      }
    }

    // 4. Create RESERVED CouponUsage record
    const createdDocs = await CouponUsage.create(
      [
        {
          coupon: couponId,
          user: userId,
          order: orderId,
          status: COUPON_USAGE_STATUSES.RESERVED,
          expiresAt,
          reservedAt: now,
        },
      ],
      sessionOpt,
    );

    const created = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
    return {
      couponUsage: created?.toObject ? created.toObject() : created,
      alreadyReserved: false,
    };
  });
};

/**
 * Commits a RESERVED coupon usage to REDEEMED upon order confirmation/payment verification.
 */
export const commitCouponUsage = async ({
  orderId,
  now = new Date(),
  session: callerSession = null,
}) => {
  return runWithOptionalTransaction(callerSession, async (session) => {
    const sessionOpt = session ? { session } : {};

    const committed = await CouponUsage.findOneAndUpdate(
      {
        order: orderId,
        status: COUPON_USAGE_STATUSES.RESERVED,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
      },
      {
        $set: {
          status: COUPON_USAGE_STATUSES.REDEEMED,
          redeemedAt: now,
        },
      },
      { returnDocument: 'after', ...sessionOpt },
    ).lean();

    if (committed) {
      await Coupon.findOneAndUpdate(
        { _id: committed.coupon, reservedCount: { $gt: 0 } },
        { $inc: { reservedCount: -1, usedCount: 1 } },
        { returnDocument: 'after', ...sessionOpt },
      );
      return { couponUsage: committed, alreadyCommitted: false };
    }

    const existing = await CouponUsage.findOne({ order: orderId }, null, sessionOpt).lean();
    if (!existing) {
      throw new AppError(
        'Coupon reservation not found for order',
        404,
        'COUPON_RESERVATION_NOT_FOUND',
      );
    }
    if (existing.status === COUPON_USAGE_STATUSES.REDEEMED) {
      return { couponUsage: existing, alreadyCommitted: true };
    }
    if (
      existing.status === COUPON_USAGE_STATUSES.RESERVED &&
      existing.expiresAt &&
      existing.expiresAt <= now
    ) {
      throw new AppError(
        'Coupon reservation has expired and cannot be committed',
        409,
        'COUPON_RESERVATION_EXPIRED',
      );
    }

    throw new AppError(
      `Cannot commit coupon usage in status '${existing.status}'`,
      409,
      'COUPON_RESERVATION_ALREADY_RELEASED',
    );
  });
};

/**
 * Releases or expires a RESERVED coupon usage and restores total and per-user capacity.
 */
export const releaseCouponUsage = async ({
  orderId,
  targetStatus = COUPON_USAGE_STATUSES.RELEASED,
  reason = 'order_cancelled',
  now = new Date(),
  session: callerSession = null,
}) => {
  if (
    targetStatus !== COUPON_USAGE_STATUSES.RELEASED &&
    targetStatus !== COUPON_USAGE_STATUSES.EXPIRED
  ) {
    throw new AppError('Invalid coupon release targetStatus', 400, 'VALIDATION_ERROR');
  }

  return runWithOptionalTransaction(callerSession, async (session) => {
    const sessionOpt = session ? { session } : {};
    const timestampField =
      targetStatus === COUPON_USAGE_STATUSES.EXPIRED ? 'expiredAt' : 'releasedAt';

    const released = await CouponUsage.findOneAndUpdate(
      {
        order: orderId,
        status: COUPON_USAGE_STATUSES.RESERVED,
      },
      {
        $set: {
          status: targetStatus,
          [timestampField]: now,
          releaseReason: reason,
        },
      },
      { returnDocument: 'after', ...sessionOpt },
    ).lean();

    if (released) {
      await Coupon.findOneAndUpdate(
        { _id: released.coupon, reservedCount: { $gt: 0 } },
        { $inc: { reservedCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );
      await CouponUserCounter.findOneAndUpdate(
        { coupon: released.coupon, user: released.user, activeCount: { $gt: 0 } },
        { $inc: { activeCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );
      return { couponUsage: released, alreadyReleased: false };
    }

    const existing = await CouponUsage.findOne({ order: orderId }, null, sessionOpt).lean();
    if (!existing) {
      throw new AppError(
        'Coupon reservation not found for order',
        404,
        'COUPON_RESERVATION_NOT_FOUND',
      );
    }
    if (
      existing.status === COUPON_USAGE_STATUSES.RELEASED ||
      existing.status === COUPON_USAGE_STATUSES.EXPIRED
    ) {
      return { couponUsage: existing, alreadyReleased: true };
    }
    if (existing.status === COUPON_USAGE_STATUSES.REDEEMED) {
      throw new AppError(
        'Redeemed coupon usage cannot be released via pending-reservation release',
        409,
        'COUPON_ALREADY_REDEEMED',
      );
    }

    throw new AppError(
      `Cannot release coupon usage in status '${existing.status}'`,
      409,
      'COUPON_RESERVATION_CONFLICT',
    );
  });
};

/**
 * Releases a RESERVED coupon usage or reverses a REDEEMED coupon usage upon order cancellation.
 * Idempotent for already RELEASED, EXPIRED, or REVERSED records.
 * Uses conditional {$gt: 0} counter guards to prevent underflow.
 */
export const reverseCouponUsage = async ({
  orderId,
  reason = 'order_cancelled',
  now = new Date(),
  session: callerSession = null,
}) => {
  return runWithOptionalTransaction(callerSession, async (session) => {
    const sessionOpt = session ? { session } : {};

    const existing = await CouponUsage.findOne({ order: orderId }, null, sessionOpt).lean();
    if (!existing) {
      throw new AppError(
        'Coupon usage record not found for order',
        409,
        'COUPON_RESTORATION_INCONSISTENT',
      );
    }

    if (
      existing.status === COUPON_USAGE_STATUSES.RELEASED ||
      existing.status === COUPON_USAGE_STATUSES.EXPIRED ||
      existing.status === COUPON_USAGE_STATUSES.REVERSED
    ) {
      return { couponUsage: existing, alreadyRestored: true };
    }

    if (existing.status === COUPON_USAGE_STATUSES.RESERVED) {
      const released = await CouponUsage.findOneAndUpdate(
        { _id: existing._id, status: COUPON_USAGE_STATUSES.RESERVED },
        {
          $set: {
            status: COUPON_USAGE_STATUSES.RELEASED,
            releasedAt: now,
            releaseReason: reason,
          },
        },
        { returnDocument: 'after', ...sessionOpt },
      ).lean();

      if (!released) {
        return { couponUsage: existing, alreadyRestored: true };
      }

      const updatedCoupon = await Coupon.findOneAndUpdate(
        { _id: released.coupon, reservedCount: { $gt: 0 } },
        { $inc: { reservedCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );
      if (!updatedCoupon) {
        throw new AppError(
          'Coupon reservedCount counter is inconsistent and cannot be decremented',
          409,
          'COUPON_RESTORATION_INCONSISTENT',
        );
      }

      await CouponUserCounter.findOneAndUpdate(
        { coupon: released.coupon, user: released.user, activeCount: { $gt: 0 } },
        { $inc: { activeCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );

      return { couponUsage: released, alreadyRestored: false };
    }

    if (existing.status === COUPON_USAGE_STATUSES.REDEEMED) {
      const reversed = await CouponUsage.findOneAndUpdate(
        { _id: existing._id, status: COUPON_USAGE_STATUSES.REDEEMED },
        {
          $set: {
            status: COUPON_USAGE_STATUSES.REVERSED,
            reversedAt: now,
            reversalReason: reason,
          },
        },
        { returnDocument: 'after', ...sessionOpt },
      ).lean();

      if (!reversed) {
        return { couponUsage: existing, alreadyRestored: true };
      }

      const updatedCoupon = await Coupon.findOneAndUpdate(
        { _id: reversed.coupon, usedCount: { $gt: 0 } },
        { $inc: { usedCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );
      if (!updatedCoupon) {
        throw new AppError(
          'Coupon usedCount counter is inconsistent and cannot be decremented',
          409,
          'COUPON_RESTORATION_INCONSISTENT',
        );
      }

      await CouponUserCounter.findOneAndUpdate(
        { coupon: reversed.coupon, user: reversed.user, activeCount: { $gt: 0 } },
        { $inc: { activeCount: -1 } },
        { returnDocument: 'after', ...sessionOpt },
      );

      return { couponUsage: reversed, alreadyRestored: false };
    }

    throw new AppError(
      `Cannot restore coupon usage in unexpected status '${existing.status}'`,
      409,
      'COUPON_RESTORATION_INCONSISTENT',
    );
  });
};

export default {
  reserveCouponUsage,
  commitCouponUsage,
  releaseCouponUsage,
  reverseCouponUsage,
};
