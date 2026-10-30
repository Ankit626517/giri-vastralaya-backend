import { processDirectImageUpload } from '../services/image-processing-service.js';

export const uploadProductImage = async (request, response) => {
  const result = await processDirectImageUpload({
    buffer: request.file.buffer,
    profileName: 'product',
    userId: request.user?.id,
    skipConcurrencyGate: Boolean(request.concurrencyGateAcquired),
  });

  response.status(200).json({
    success: true,
    message: 'Product image processed successfully',
    data: {
      key: result.primaryKey,
      baseKey: result.baseKey,
      keys: result.keys,
      previewUrls: result.previewUrls,
      dimensions: result.dimensions,
      warning: result.warning,
    },
  });
};

export const uploadCategoryImage = async (request, response) => {
  const result = await processDirectImageUpload({
    buffer: request.file.buffer,
    profileName: 'category',
    userId: request.user?.id,
    skipConcurrencyGate: Boolean(request.concurrencyGateAcquired),
  });

  response.status(200).json({
    success: true,
    message: 'Category image processed successfully',
    data: {
      key: result.primaryKey,
      baseKey: result.baseKey,
      keys: result.keys,
      previewUrls: result.previewUrls,
      dimensions: result.dimensions,
    },
  });
};

export default {
  uploadProductImage,
  uploadCategoryImage,
};
