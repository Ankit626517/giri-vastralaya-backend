import { Router } from 'express';

import {
  createAddress,
  getAddress,
  getAddresses,
  patchAddress,
  removeAddress,
  setDefault,
} from '../controllers/address-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { asyncHandler } from '../utils/async-handler.js';
import {
  addressIdParamSchema,
  createAddressRequestSchema,
  emptyAddressRequestSchema,
  updateAddressRequestSchema,
} from '../validators/address-schema.js';

const router = Router();

router.use(protect);

router
  .route('/')
  .get(validate(emptyAddressRequestSchema), asyncHandler(getAddresses))
  .post(validate(createAddressRequestSchema), asyncHandler(createAddress));

router
  .route('/:id')
  .get(validate(addressIdParamSchema), asyncHandler(getAddress))
  .patch(validate(updateAddressRequestSchema), asyncHandler(patchAddress))
  .delete(validate(addressIdParamSchema), asyncHandler(removeAddress));

router.route('/:id/default').patch(validate(addressIdParamSchema), asyncHandler(setDefault));

export default router;
