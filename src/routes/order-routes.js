import express from 'express';

import { placeOrderController } from '../controllers/order-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { placeOrderRequestSchema } from '../validators/order-schema.js';

const router = express.Router();

router.post('/', protect, validate(placeOrderRequestSchema), placeOrderController);

export default router;
