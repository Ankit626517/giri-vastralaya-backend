import { Router } from 'express';

import { getPublicSettings } from '../controllers/store-settings-controller.js';
import { validate } from '../middlewares/validation-middleware.js';
import { getStoreSettingsRequestSchema } from '../validators/store-settings-schema.js';

const router = Router();

router.get('/settings', validate(getStoreSettingsRequestSchema), getPublicSettings);

export default router;
