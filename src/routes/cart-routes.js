import { Router } from 'express';

import {
  addItem,
  clearUserCart,
  getCart,
  mergeCart,
  removeItem,
  updateItem,
} from '../controllers/cart-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  addItemRequestSchema,
  emptyCartRequestSchema,
  mergeGuestCartRequestSchema,
  removeItemRequestSchema,
  updateItemQuantityRequestSchema,
} from '../validators/cart-schema.js';

const router = Router();

// All cart routes require authenticated user
router.use(protect);

router.get('/', validate(emptyCartRequestSchema), getCart);
router.post('/items', validate(addItemRequestSchema), addItem);
router.post('/merge', validate(mergeGuestCartRequestSchema), mergeCart);
router.patch('/items/:itemId', validate(updateItemQuantityRequestSchema), updateItem);
router.delete('/items/:itemId', validate(removeItemRequestSchema), removeItem);
router.delete('/', validate(emptyCartRequestSchema), clearUserCart);

export default router;
