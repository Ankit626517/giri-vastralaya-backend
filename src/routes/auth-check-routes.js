import { Router } from 'express';

import { adminCheck, protectedCheck, verifiedCheck } from '../controllers/auth-check-controller.js';
import { authorize, protect, requireEmailVerified } from '../middlewares/auth-middleware.js';

const router = Router();

router.get('/protected', protect, protectedCheck);
router.get('/admin', protect, authorize('admin'), adminCheck);
router.get('/verified-only', protect, requireEmailVerified, verifiedCheck);

export default router;
