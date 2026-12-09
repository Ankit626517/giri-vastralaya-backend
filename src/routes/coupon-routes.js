import { Router } from 'express';

import { validateCoupon } from '../controllers/coupon-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { validateCouponRequestSchema } from '../validators/coupon-schema.js';

const router = Router();

router.use(protect);

router.post('/validate', validate(validateCouponRequestSchema), validateCoupon);

export default router;
