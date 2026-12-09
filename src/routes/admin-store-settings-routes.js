import { Router } from 'express';

import {
  getAdminStoreSettings,
  patchAdminStoreSettings,
} from '../controllers/store-settings-controller.js';
import { authorize, protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  getStoreSettingsRequestSchema,
  updateStoreSettingsRequestSchema,
} from '../validators/store-settings-schema.js';

const router = Router();

router.use(protect);
router.use(authorize('admin'));

router.get('/', validate(getStoreSettingsRequestSchema), getAdminStoreSettings);
router.patch('/', validate(updateStoreSettingsRequestSchema), patchAdminStoreSettings);

export default router;
