import { Router } from 'express';

import { previewCheckoutPricing, validateCheckout } from '../controllers/checkout-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  checkoutPreviewRequestSchema,
  checkoutValidateRequestSchema,
} from '../validators/checkout-schema.js';

const router = Router();

router.use(protect);

router.post('/preview', validate(checkoutPreviewRequestSchema), previewCheckoutPricing);
router.post('/validate', validate(checkoutValidateRequestSchema), validateCheckout);

export default router;
