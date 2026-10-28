import {
  createPresignedUploadUrl,
  generateAvatarKey,
  generateProductStagingKey,
} from '../services/s3-service.js';
import { processStagedProductImage } from '../services/image-processing-service.js';

export const requestAvatarUploadUrl = async (request, response) => {
  const { fileType, fileSize } = request.body;
  const key = generateAvatarKey(request.user.id, fileType);

  const uploadData = await createPresignedUploadUrl({
    key,
    contentType: fileType,
    contentLength: fileSize,
    isPrivate: false,
  });

  response.status(200).json({
    success: true,
    message: 'Presigned avatar upload URL generated successfully',
    data: uploadData,
  });
};

export const requestProductImageUploadUrl = async (request, response) => {
  const { fileType, fileSize } = request.body;
  const key = generateProductStagingKey(request.user.id, fileType);

  const uploadData = await createPresignedUploadUrl({
    key,
    contentType: fileType,
    contentLength: fileSize,
    isPrivate: false,
  });

  response.status(200).json({
    success: true,
    message: 'Presigned product image upload URL generated successfully',
    data: uploadData,
  });
};

export const processProductImage = async (request, response) => {
  const { stagingKey } = request.body;

  const result = await processStagedProductImage({
    stagingKey,
    adminId: request.user.id,
  });

  response.status(200).json({
    success: true,
    message: 'Product image processed successfully',
    data: result,
  });
};

export default {
  requestAvatarUploadUrl,
  requestProductImageUploadUrl,
  processProductImage,
};
