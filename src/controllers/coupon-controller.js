import * as couponService from '../services/coupon-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const createCoupon = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const coupon = await couponService.createCoupon(req.body, adminId);

  res.status(201).json({
    success: true,
    message: 'Coupon created successfully',
    data: { coupon },
  });
});

export const listCouponsAdmin = asyncHandler(async (req, res) => {
  const result = await couponService.listCouponsAdmin(req.query);

  res.status(200).json({
    success: true,
    message: 'Coupons fetched successfully',
    data: result,
  });
});

export const getCouponByIdAdmin = asyncHandler(async (req, res) => {
  const coupon = await couponService.getCouponByIdAdmin(req.params.id);

  res.status(200).json({
    success: true,
    message: 'Coupon fetched successfully',
    data: { coupon },
  });
});

export const updateCoupon = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const coupon = await couponService.updateCoupon(req.params.id, req.body, adminId);

  res.status(200).json({
    success: true,
    message: 'Coupon updated successfully',
    data: { coupon },
  });
});

export const softDeleteCoupon = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  await couponService.softDeleteCoupon(req.params.id, adminId);

  res.status(200).json({
    success: true,
    message: 'Coupon deleted successfully',
  });
});

export const validateCoupon = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const validation = await couponService.validateCouponForCustomer({
    userId,
    code: req.body.code,
  });

  res.status(200).json({
    success: true,
    message: 'Coupon is valid',
    data: validation,
  });
});

export default {
  createCoupon,
  listCouponsAdmin,
  getCouponByIdAdmin,
  updateCoupon,
  softDeleteCoupon,
  validateCoupon,
};
