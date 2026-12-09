import wishlistService from '../services/wishlist-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const getWishlist = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const wishlist = await wishlistService.getWishlist(userId);

  res.status(200).json({
    success: true,
    data: { wishlist },
  });
});

export const addToWishlist = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { productId } = req.body;

  const wishlist = await wishlistService.addProductToWishlist({
    userId,
    productId,
  });

  res.status(200).json({
    success: true,
    data: { wishlist },
  });
});

export const removeFromWishlist = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { productId } = req.params;

  const wishlist = await wishlistService.removeProductFromWishlist({
    userId,
    productId,
  });

  res.status(200).json({
    success: true,
    data: { wishlist },
  });
});

export const moveToCart = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { productId, variantSku, quantity = 1 } = req.body;

  const result = await wishlistService.moveWishlistItemToCart({
    userId,
    productId,
    variantSku,
    quantity,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export default {
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  moveToCart,
};
