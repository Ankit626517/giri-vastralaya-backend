import { Router } from 'express';

import { listInventoryLogs } from '../controllers/inventory-log-controller.js';
import { protect, authorize } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import { inventoryLogQuerySchema } from '../validators/inventory-log-schema.js';

const router = Router();

router.use(protect, authorize('admin'));

router.get('/', validate(inventoryLogQuerySchema), listInventoryLogs);

export default router;
