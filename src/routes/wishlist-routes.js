import { Router } from 'express';

import {
  addToWishlist,
  getWishlist,
  moveToCart,
  removeFromWishlist,
} from '../controllers/wishlist-controller.js';
import { protect } from '../middlewares/auth-middleware.js';
import { validate } from '../middlewares/validation-middleware.js';
import {
  addToWishlistRequestSchema,
  emptyWishlistRequestSchema,
  moveToCartRequestSchema,
  removeWishlistItemRequestSchema,
} from '../validators/wishlist-schema.js';

const router = Router();

// All wishlist routes require authenticated user
router.use(protect);

router.get('/', validate(emptyWishlistRequestSchema), getWishlist);
router.post('/products', validate(addToWishlistRequestSchema), addToWishlist);
router.delete(
  '/products/:productId',
  validate(removeWishlistItemRequestSchema),
  removeFromWishlist,
);
router.post('/move-to-cart', validate(moveToCartRequestSchema), moveToCart);

export default router;
