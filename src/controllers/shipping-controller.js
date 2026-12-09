import * as shippingAdminService from '../services/shipping-admin-service.js';
import * as shippingQuoteService from '../services/shipping-quote-service.js';
import { asyncHandler } from '../utils/async-handler.js';

// --- Admin Zones ---
export const createShippingZone = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const zone = await shippingAdminService.createShippingZone(req.body, adminId);
  res
    .status(201)
    .json({ success: true, message: 'Shipping zone created successfully', data: { zone } });
});

export const listShippingZones = asyncHandler(async (req, res) => {
  const data = await shippingAdminService.listShippingZones(req.query);
  res.status(200).json({ success: true, message: 'Shipping zones fetched successfully', data });
});

export const getShippingZoneById = asyncHandler(async (req, res) => {
  const zone = await shippingAdminService.getShippingZoneById(req.params.id);
  res
    .status(200)
    .json({ success: true, message: 'Shipping zone fetched successfully', data: { zone } });
});

export const updateShippingZone = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const zone = await shippingAdminService.updateShippingZone(req.params.id, req.body, adminId);
  res
    .status(200)
    .json({ success: true, message: 'Shipping zone updated successfully', data: { zone } });
});

export const softDeleteShippingZone = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  await shippingAdminService.softDeleteShippingZone(req.params.id, adminId);
  res.status(200).json({ success: true, message: 'Shipping zone deleted successfully' });
});

// --- Admin Pincodes ---
export const createShippingPincode = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const pincode = await shippingAdminService.createShippingPincode(req.body, adminId);
  res.status(201).json({
    success: true,
    message: 'Shipping pincode created successfully',
    data: { pincode },
  });
});

export const listShippingPincodes = asyncHandler(async (req, res) => {
  const data = await shippingAdminService.listShippingPincodes(req.query);
  res.status(200).json({ success: true, message: 'Shipping pincodes fetched successfully', data });
});

export const getShippingPincodeById = asyncHandler(async (req, res) => {
  const pincode = await shippingAdminService.getShippingPincodeById(req.params.id);
  res.status(200).json({
    success: true,
    message: 'Shipping pincode fetched successfully',
    data: { pincode },
  });
});

export const updateShippingPincode = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const pincode = await shippingAdminService.updateShippingPincode(
    req.params.id,
    req.body,
    adminId,
  );
  res.status(200).json({
    success: true,
    message: 'Shipping pincode updated successfully',
    data: { pincode },
  });
});

export const deleteShippingPincode = asyncHandler(async (req, res) => {
  await shippingAdminService.deleteShippingPincode(req.params.id);
  res.status(200).json({ success: true, message: 'Shipping pincode deleted successfully' });
});

export const bulkImportPincodes = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const csvText = req.file ? req.file.buffer.toString('utf8') : req.body.csv;
  const dryRun = req.body.dryRun ?? true;

  const result = await shippingAdminService.bulkImportPincodes({ csvText, dryRun, adminId });
  res.status(200).json({
    success: true,
    message: dryRun ? 'Bulk pincode dry-run completed' : 'Bulk pincode import completed',
    data: result,
  });
});

// --- Admin Rates ---
export const createShippingRate = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const rate = await shippingAdminService.createShippingRate(req.body, adminId);
  res
    .status(201)
    .json({ success: true, message: 'Shipping rate created successfully', data: { rate } });
});

export const listShippingRates = asyncHandler(async (req, res) => {
  const data = await shippingAdminService.listShippingRates(req.query);
  res.status(200).json({ success: true, message: 'Shipping rates fetched successfully', data });
});

export const getShippingRateById = asyncHandler(async (req, res) => {
  const rate = await shippingAdminService.getShippingRateById(req.params.id);
  res
    .status(200)
    .json({ success: true, message: 'Shipping rate fetched successfully', data: { rate } });
});

export const updateShippingRate = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const rate = await shippingAdminService.updateShippingRate(req.params.id, req.body, adminId);
  res
    .status(200)
    .json({ success: true, message: 'Shipping rate updated successfully', data: { rate } });
});

export const softDeleteShippingRate = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  await shippingAdminService.softDeleteShippingRate(req.params.id, adminId);
  res.status(200).json({ success: true, message: 'Shipping rate deleted successfully' });
});

// --- Public & Customer ---
export const checkServiceability = asyncHandler(async (req, res) => {
  const data = await shippingQuoteService.getPublicServiceability(req.params.pincode);
  res.status(200).json({
    success: true,
    message: 'Pincode serviceability checked successfully',
    data,
  });
});

export const getShippingQuote = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const quote = await shippingQuoteService.calculateShippingQuote({
    userId,
    addressId: req.body.addressId,
    couponCode: req.body.couponCode,
  });
  res.status(200).json({
    success: true,
    message: 'Shipping quote calculated successfully',
    data: quote,
  });
});

export default {
  createShippingZone,
  listShippingZones,
  getShippingZoneById,
  updateShippingZone,
  softDeleteShippingZone,
  createShippingPincode,
  listShippingPincodes,
  getShippingPincodeById,
  updateShippingPincode,
  deleteShippingPincode,
  bulkImportPincodes,
  createShippingRate,
  listShippingRates,
  getShippingRateById,
  updateShippingRate,
  softDeleteShippingRate,
  checkServiceability,
  getShippingQuote,
};
