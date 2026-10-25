import { Router } from 'express';

import { adminCheck, protectedCheck } from '../controllers/auth-check-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';

const router = Router();

router.get('/protected', protect, protectedCheck);
router.get('/admin', protect, authorize('admin'), adminCheck);

export default router;
