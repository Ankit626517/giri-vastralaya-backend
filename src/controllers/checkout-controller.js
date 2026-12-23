import * as checkoutValidationService from '../services/checkout-validation-service.js';
import * as priceCalculationService from '../services/price-calculation-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const previewCheckoutPricing = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const preview = await priceCalculationService.calculateCheckoutPricing({
    userId,
    addressId: req.body.addressId,
    billingAddressId: req.body.billingAddressId || null,
    shippingRateId: req.body.shippingRateId,
    couponCode: req.body.couponCode,
    paymentMethod: req.body.paymentMethod,
  });

  res.status(200).json({
    success: true,
    message: 'Checkout price preview calculated successfully',
    data: preview,
  });
});

export const validateCheckout = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { validatedPreview } = await checkoutValidationService.validateCheckoutForOrder({
    userId,
    addressId: req.body.addressId,
    billingAddressId: req.body.billingAddressId || null,
    shippingRateId: req.body.shippingRateId,
    couponCode: req.body.couponCode,
    paymentMethod: req.body.paymentMethod,
    checkoutFingerprint: req.body.checkoutFingerprint,
  });

  res.status(200).json({
    success: true,
    message: 'Checkout validated successfully',
    data: validatedPreview,
  });
});

export default {
  previewCheckoutPricing,
  validateCheckout,
};
