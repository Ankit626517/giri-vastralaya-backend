import { confirmCodOrder } from '../services/cod-confirmation-service.js';
import {
  getCustomerInvoiceDetails,
  getCustomerInvoiceDownloadUrl,
} from '../services/invoice-service.js';
import { getCustomerOrderTracking } from '../services/order-dispatch-service.js';
import { placeOrder } from '../services/order-placement-service.js';
import {
  getCustomerOrderDetails,
  getCustomerOrderTimeline,
  listCustomerOrders,
} from '../services/order-query-service.js';
import { initiateRazorpayPayment } from '../services/payment-initiation-service.js';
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

    const {
      addressId,
      billingAddressId,
      shippingRateId,
      couponCode,
      paymentMethod,
      checkoutFingerprint,
    } = req.body;

    const { order, idempotentRetry } = await placeOrder({
      userId: req.user._id,
      addressId,
      billingAddressId: billingAddressId || null,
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

export const confirmCodOrderController = async (req, res, next) => {
  try {
    const { order, alreadyConfirmed } = await confirmCodOrder({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: alreadyConfirmed
        ? 'COD order already confirmed'
        : 'COD order confirmed successfully',
      data: order,
    });
  } catch (err) {
    next(err);
  }
};

export const initiatePaymentController = async (req, res, next) => {
  try {
    const { payment, reused } = await initiateRazorpayPayment({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(reused ? 200 : 201).json({
      success: true,
      message: reused
        ? 'Payment initiation retrieved idempotently'
        : 'Payment initiation created successfully',
      data: payment,
    });
  } catch (err) {
    next(err);
  }
};

export const listCustomerOrdersController = async (req, res, next) => {
  try {
    const result = await listCustomerOrders({
      userId: req.user._id,
      ...req.query,
    });

    res.status(200).json({
      success: true,
      message: 'Orders fetched successfully',
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const getCustomerOrderDetailsController = async (req, res, next) => {
  try {
    const order = await getCustomerOrderDetails({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: 'Order details fetched successfully',
      data: order,
    });
  } catch (err) {
    next(err);
  }
};

export const getCustomerOrderTimelineController = async (req, res, next) => {
  try {
    const timeline = await getCustomerOrderTimeline({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: 'Order timeline fetched successfully',
      data: timeline,
    });
  } catch (err) {
    next(err);
  }
};

export const getCustomerOrderTrackingController = async (req, res, next) => {
  try {
    const tracking = await getCustomerOrderTracking({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: 'Order tracking details fetched successfully',
      data: tracking,
    });
  } catch (err) {
    next(err);
  }
};

export const getCustomerOrderInvoiceController = async (req, res, next) => {
  try {
    const invoice = await getCustomerInvoiceDetails({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: 'Order invoice details fetched successfully',
      data: invoice,
    });
  } catch (err) {
    next(err);
  }
};

export const downloadCustomerOrderInvoiceController = async (req, res, next) => {
  try {
    const download = await getCustomerInvoiceDownloadUrl({
      orderId: req.params.id,
      userId: req.user._id,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({
      success: true,
      message: 'Invoice download URL generated successfully',
      data: download,
    });
  } catch (err) {
    next(err);
  }
};

export default {
  listCustomerOrdersController,
  getCustomerOrderDetailsController,
  getCustomerOrderTimelineController,
  getCustomerOrderTrackingController,
  getCustomerOrderInvoiceController,
  downloadCustomerOrderInvoiceController,
  placeOrderController,
  confirmCodOrderController,
  initiatePaymentController,
};
