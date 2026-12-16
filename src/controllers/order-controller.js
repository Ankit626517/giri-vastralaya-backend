import { placeOrder } from '../services/order-placement-service.js';
import { AppError } from '../utils/app-error.js';
import { idempotencyKeySchema } from '../validators/order-schema.js';

export const placeOrderController = async (req, res, next) => {
  try {
    const rawKey = req.headers['idempotency-key'];
    if (!rawKey || typeof rawKey !== 'string' || !rawKey.trim()) {
      throw new AppError(
        'Idempotency-Key header is required',
        400,
        'ORDER_IDEMPOTENCY_KEY_REQUIRED',
      );
    }

    const keyValidation = idempotencyKeySchema.safeParse(rawKey);
    if (!keyValidation.success) {
      throw new AppError(
        keyValidation.error.issues[0]?.message || 'Invalid Idempotency-Key header',
        400,
        'VALIDATION_ERROR',
      );
    }

    const { addressId, shippingRateId, couponCode, paymentMethod, checkoutFingerprint } = req.body;

    const { order, idempotentRetry } = await placeOrder({
      userId: req.user._id,
      addressId,
      shippingRateId,
      couponCode: couponCode || null,
      paymentMethod,
      checkoutFingerprint,
      idempotencyKey: keyValidation.data,
    });

    res.status(idempotentRetry ? 200 : 201).json({
      success: true,
      message: idempotentRetry ? 'Order retrieved idempotently' : 'Order created successfully',
      data: order,
    });
  } catch (err) {
    next(err);
  }
};

export default {
  placeOrderController,
};
