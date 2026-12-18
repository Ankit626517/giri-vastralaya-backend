import { verifyCustomerRazorpayPayment } from '../services/payment-verification-service.js';
import { processRazorpayWebhook } from '../services/payment-webhook-service.js';

export const verifyRazorpayPaymentController = async (req, res, next) => {
  try {
    const { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    const result = await verifyCustomerRazorpayPayment({
      userId: req.user._id,
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });

    if (result.pendingCapture) {
      return res.status(202).json({
        success: true,
        message: 'Payment is authorized and awaiting capture',
        data: result.data,
      });
    }

    return res.status(200).json({
      success: true,
      message: result.alreadyConfirmed
        ? 'Payment already verified and order confirmed'
        : 'Payment verified and order confirmed successfully',
      data: result.data,
    });
  } catch (err) {
    return next(err);
  }
};

export const razorpayWebhookController = async (req, res, next) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];
    const rawBodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');

    const result = await processRazorpayWebhook({
      rawBodyBuffer,
      signature,
      eventId,
    });

    return res.status(200).json({
      success: true,
      message: 'Webhook processed',
      data: result,
    });
  } catch (err) {
    return next(err);
  }
};

export default {
  verifyRazorpayPaymentController,
  razorpayWebhookController,
};
