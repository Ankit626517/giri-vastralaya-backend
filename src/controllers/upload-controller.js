import {
  createPresignedUploadUrl,
  generateAvatarKey,
} from '../services/s3-service.js';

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

export default {
  requestAvatarUploadUrl,
};
