import multer from 'multer';

import {
  acquireProcessingSlot,
  releaseProcessingSlot,
} from '../services/image-processing-service.js';
import { AppError } from '../utils/app-error.js';

export const MAX_UPLOAD_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const createUploadMiddleware = (fieldName) => {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_FILE_SIZE_BYTES,
      files: 1,
      fields: 5,
      fieldSize: 10 * 1024,
      fieldNameSize: 50,
      parts: 6,
    },
  }).single(fieldName);

  return (request, response, next) => {
    // 1. Content-Type check
    const contentType = request.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
      return next(
        new AppError(
          'Invalid content-type; must be multipart/form-data',
          415,
          'UNSUPPORTED_MEDIA_TYPE',
        ),
      );
    }

    // 2. Early Content-Length check before allocating stream buffers
    const rawLength = request.headers['content-length'];
    if (rawLength) {
      const contentLength = parseInt(rawLength, 10);
      if (!Number.isNaN(contentLength) && contentLength > MAX_UPLOAD_FILE_SIZE_BYTES) {
        request.on('data', () => {});
        request.resume();
        return next(
          new AppError('File size exceeds maximum allowed limit of 5 MB', 413, 'FILE_TOO_LARGE'),
        );
      }
    }

    // 3. Early concurrency check before multer buffers
    const acquired = acquireProcessingSlot();
    if (!acquired) {
      response.setHeader('Retry-After', '2');
      const err = new AppError(
        'Server is busy processing images. Please try again shortly.',
        429,
        'PROCESSING_CONCURRENCY_LIMIT',
      );
      err.retryAfter = 2;
      return next(err);
    }

    // Gate slot acquired! Ensure it is always released on any outcome
    let slotReleased = false;
    const releaseOnce = () => {
      if (!slotReleased) {
        slotReleased = true;
        releaseProcessingSlot();
      }
    };

    // Release on client abort or socket close before request completion
    request.on('close', () => {
      if (!request.complete) {
        releaseOnce();
      }
    });

    // Release on response finish or termination
    response.on('finish', releaseOnce);
    response.on('close', releaseOnce);

    // 4. Run multer memory storage parser
    upload(request, response, (error) => {
      if (error) {
        releaseOnce();
        if (error instanceof multer.MulterError) {
          if (error.code === 'LIMIT_FILE_SIZE') {
            return next(
              new AppError(
                'File size exceeds maximum allowed limit of 5 MB',
                413,
                'FILE_TOO_LARGE',
              ),
            );
          }
          if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
            return next(
              new AppError(
                `Only a single file on field '${fieldName}' is allowed`,
                400,
                'UNEXPECTED_FILE',
              ),
            );
          }
          if (error.code === 'LIMIT_FIELD_KEY' || error.code === 'LIMIT_FIELD_VALUE') {
            return next(new AppError('Form field limit exceeded', 400, 'FIELD_LIMIT_EXCEEDED'));
          }
          return next(new AppError(`Upload error: ${error.message}`, 400, 'INVALID_UPLOAD'));
        }

        return next(
          new AppError(`Upload processing failed: ${error.message}`, 400, 'INVALID_UPLOAD'),
        );
      }

      if (!request.file) {
        releaseOnce();
        return next(
          new AppError(`Image file is required on field '${fieldName}'`, 400, 'NO_FILE_UPLOADED'),
        );
      }

      if (!request.file.buffer || request.file.buffer.length === 0 || request.file.size === 0) {
        releaseOnce();
        return next(new AppError('Uploaded file is empty', 400, 'EMPTY_FILE'));
      }

      // Mark request with skipConcurrencyGate since slot is already held by this middleware
      request.concurrencyGateAcquired = true;
      next();
    });
  };
};

export default {
  createUploadMiddleware,
  MAX_UPLOAD_FILE_SIZE_BYTES,
};
