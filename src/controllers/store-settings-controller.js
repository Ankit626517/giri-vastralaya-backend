import * as storeSettingsService from '../services/store-settings-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const getAdminStoreSettings = asyncHandler(async (_req, res) => {
  const settings = await storeSettingsService.getStoreSettings();

  res.status(200).json({
    success: true,
    message: 'Store settings fetched successfully',
    data: { settings },
  });
});

export const patchAdminStoreSettings = asyncHandler(async (req, res) => {
  const adminId = req.user.id || req.user._id;
  const { version, ...updates } = req.body;
  const settings = await storeSettingsService.updateStoreSettings({
    updates,
    version,
    adminId,
  });

  res.status(200).json({
    success: true,
    message: 'Store settings updated successfully',
    data: { settings },
  });
});

export const getPublicSettings = asyncHandler(async (_req, res) => {
  const settings = await storeSettingsService.getPublicStoreSettings();

  res.status(200).json({
    success: true,
    message: 'Public store settings fetched successfully',
    data: { settings },
  });
});

export default {
  getAdminStoreSettings,
  patchAdminStoreSettings,
  getPublicSettings,
};
