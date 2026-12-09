import { Router } from 'express';

import {
  createCoupon,
  getCouponByIdAdmin,
  listCouponsAdmin,
  softDeleteCoupon,
  updateCoupon,
} from '../controllers/coupon-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  couponIdParamSchema,
  createCouponRequestSchema,
  listCouponsAdminQuerySchema,
  updateCouponRequestSchema,
} from '../validators/coupon-schema.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));

router.post('/', validate(createCouponRequestSchema), createCoupon);
router.get('/', validate(listCouponsAdminQuerySchema), listCouponsAdmin);
router.get('/:id', validate(couponIdParamSchema), getCouponByIdAdmin);
router.patch('/:id', validate(updateCouponRequestSchema), updateCoupon);
router.delete('/:id', validate(couponIdParamSchema), softDeleteCoupon);

export default router;
