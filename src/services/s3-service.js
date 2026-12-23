import crypto from 'node:crypto';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { getAwsPrivateBucket, getAwsPublicBucket, getCloudFrontDomain } from '../config/env.js';
import s3Client from '../config/s3.js';
import { AppError } from '../utils/app-error.js';

export const ALLOWED_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

export const MIME_TO_EXTENSION = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export const MAX_UPLOAD_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const generateAvatarKey = (userId, mimeType) => {
  const extension = MIME_TO_EXTENSION[mimeType] || 'jpg';
  const fileId = crypto.randomUUID();
  return `avatars/${userId}/${fileId}.${extension}`;
};

export const generatePrivateKey = (prefix, userId, mimeType) => {
  const extension = MIME_TO_EXTENSION[mimeType] || 'jpg';
  const fileId = crypto.randomUUID();
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  return `private/${safePrefix}/${userId}/${fileId}.${extension}`;
};

export const generateProductStagingKey = (adminId, mimeType) => {
  const extension = MIME_TO_EXTENSION[mimeType] || 'jpg';
  const fileId = crypto.randomUUID();
  return `products/incoming/${adminId}/${fileId}.${extension}`;
};

export const getBucket = (isPrivate = false) =>
  isPrivate ? getAwsPrivateBucket() : getAwsPublicBucket();

export const createPresignedUploadUrl = async ({
  key,
  contentType,
  contentLength,
  isPrivate = false,
  expiresIn = 900,
  client = s3Client,
}) => {
  if (!ALLOWED_MIME_TYPES.includes(contentType)) {
    throw new AppError(
      'Invalid file type. Only JPG, PNG, and WebP images are allowed.',
      400,
      'INVALID_FILE_TYPE',
    );
  }

  if (
    !Number.isInteger(contentLength) ||
    contentLength <= 0 ||
    contentLength > MAX_UPLOAD_FILE_SIZE_BYTES
  ) {
    throw new AppError(
      `File size must be between 1 byte and ${MAX_UPLOAD_FILE_SIZE_BYTES / (1024 * 1024)} MB`,
      400,
      'FILE_TOO_LARGE',
    );
  }

  const bucket = getBucket(isPrivate);

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: contentLength,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn });

  return {
    uploadUrl,
    key,
    expiresIn,
  };
};

export const createPresignedReadUrl = async ({
  key,
  isPrivate = false,
  expiresIn = 900,
  responseContentDisposition = null,
  responseContentType = null,
  client = s3Client,
}) => {
  const bucket = getBucket(isPrivate);

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ...(responseContentDisposition
      ? { ResponseContentDisposition: responseContentDisposition }
      : {}),
    ...(responseContentType ? { ResponseContentType: responseContentType } : {}),
  });

  return getSignedUrl(client, command, { expiresIn });
};

export const getPublicUrl = async (key, { client = s3Client, expiresIn = 3600 } = {}) => {
  const cloudFrontDomain = getCloudFrontDomain();

  if (cloudFrontDomain) {
    const cleanDomain = cloudFrontDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const cleanKey = key.startsWith('/') ? key.slice(1) : key;
    return `https://${cleanDomain}/${cleanKey}`;
  }

  return createPresignedReadUrl({
    key,
    isPrivate: false,
    expiresIn,
    client,
  });
};

export const headObject = async ({ key, isPrivate = false, client = s3Client }) => {
  const bucket = getBucket(isPrivate);

  const command = new HeadObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  return client.send(command);
};

export const getObjectBuffer = async ({ key, isPrivate = false, client = s3Client }) => {
  const bucket = getBucket(isPrivate);

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  const response = await client.send(command);

  if (response.Body?.transformToByteArray) {
    const byteArray = await response.Body.transformToByteArray();
    return Buffer.from(byteArray);
  }

  if (Buffer.isBuffer(response.Body)) {
    return response.Body;
  }

  const chunks = [];
  for await (const chunk of response.Body) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

export const putObject = async ({
  key,
  body,
  contentType,
  cacheControl = 'public, max-age=31536000, immutable',
  isPrivate = false,
  client = s3Client,
}) => {
  const bucket = getBucket(isPrivate);

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
    CacheControl: cacheControl,
  });

  return client.send(command);
};

export const deleteObject = async ({ key, isPrivate = false, client = s3Client }) => {
  const bucket = getBucket(isPrivate);

  const command = new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  await client.send(command);

  return { success: true, key };
};

export const uploadObject = putObject;

export default {
  createPresignedUploadUrl,
  createPresignedReadUrl,
  deleteObject,
  generateAvatarKey,
  generatePrivateKey,
  generateProductStagingKey,
  getObjectBuffer,
  getPublicUrl,
  headObject,
  putObject,
  uploadObject,
};
