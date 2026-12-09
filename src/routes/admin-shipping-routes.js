import { Router } from 'express';
import multer from 'multer';

import { MAX_BULK_CSV_SIZE_BYTES } from '../constants/shipping-constants.js';
import {
  bulkImportPincodes,
  createShippingPincode,
  createShippingRate,
  createShippingZone,
  deleteShippingPincode,
  getShippingPincodeById,
  getShippingRateById,
  getShippingZoneById,
  listShippingPincodes,
  listShippingRates,
  listShippingZones,
  softDeleteShippingRate,
  softDeleteShippingZone,
  updateShippingPincode,
  updateShippingRate,
  updateShippingZone,
} from '../controllers/shipping-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { AppError } from '../utils/app-error.js';
import {
  bulkImportPincodesSchema,
  createShippingPincodeSchema,
  createShippingRateSchema,
  createShippingZoneSchema,
  listShippingPincodesQuerySchema,
  listShippingRatesQuerySchema,
  listShippingZonesQuerySchema,
  shippingIdParamSchema,
  updateShippingPincodeSchema,
  updateShippingRateSchema,
  updateShippingZoneSchema,
} from '../validators/shipping-schema.js';

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_BULK_CSV_SIZE_BYTES,
    files: 1,
    fields: 2,
    fieldSize: 1024,
  },
}).single('file');

const parseOptionalCsvMultipart = (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    return next();
  }

  return csvUpload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError('CSV file exceeds 2 MB limit', 413, 'FILE_TOO_LARGE'));
      }
      return next(new AppError(err.message, 400, 'UPLOAD_ERROR'));
    }
    if (err) return next(err);
    return next();
  });
};

const router = Router();

router.use(protect);
router.use(authorize('admin'));

// Zones
router.post('/zones', validate(createShippingZoneSchema), createShippingZone);
router.get('/zones', validate(listShippingZonesQuerySchema), listShippingZones);
router.get('/zones/:id', validate(shippingIdParamSchema), getShippingZoneById);
router.patch('/zones/:id', validate(updateShippingZoneSchema), updateShippingZone);
router.delete('/zones/:id', validate(shippingIdParamSchema), softDeleteShippingZone);

// Pincodes
router.post(
  '/pincodes/bulk-import',
  parseOptionalCsvMultipart,
  validate(bulkImportPincodesSchema),
  bulkImportPincodes,
);
router.post('/pincodes', validate(createShippingPincodeSchema), createShippingPincode);
router.get('/pincodes', validate(listShippingPincodesQuerySchema), listShippingPincodes);
router.get('/pincodes/:id', validate(shippingIdParamSchema), getShippingPincodeById);
router.patch('/pincodes/:id', validate(updateShippingPincodeSchema), updateShippingPincode);
router.delete('/pincodes/:id', validate(shippingIdParamSchema), deleteShippingPincode);

// Rates
router.post('/rates', validate(createShippingRateSchema), createShippingRate);
router.get('/rates', validate(listShippingRatesQuerySchema), listShippingRates);
router.get('/rates/:id', validate(shippingIdParamSchema), getShippingRateById);
router.patch('/rates/:id', validate(updateShippingRateSchema), updateShippingRate);
router.delete('/rates/:id', validate(shippingIdParamSchema), softDeleteShippingRate);

export default router;
