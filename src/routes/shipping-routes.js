import { Router } from 'express';

import { checkServiceability, getShippingQuote } from '../controllers/shipping-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  serviceabilityParamSchema,
  shippingQuoteRequestSchema,
} from '../validators/shipping-schema.js';

const router = Router();

router.get('/serviceability/:pincode', validate(serviceabilityParamSchema), checkServiceability);
router.post('/quote', protect, validate(shippingQuoteRequestSchema), getShippingQuote);

export default router;
