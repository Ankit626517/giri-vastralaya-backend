import cartService from '../services/cart-service.js';
import { asyncHandler } from '../utils/async-handler.js';

export const getCart = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const cart = await cartService.getCartWithLivePrices(userId);

  res.status(200).json({
    success: true,
    data: { cart },
  });
});

export const addItem = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { productId, variantSku, quantity = 1 } = req.body;

  const cart = await cartService.addItemToCart({
    userId,
    productId,
    variantSku,
    quantity,
  });

  res.status(200).json({
    success: true,
    data: { cart },
  });
});

export const updateItem = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { itemId } = req.params;
  const { quantity } = req.body;

  const cart = await cartService.updateItemQuantity({
    userId,
    itemId,
    quantity,
  });

  res.status(200).json({
    success: true,
    data: { cart },
  });
});

export const removeItem = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { itemId } = req.params;

  const cart = await cartService.removeItemFromCart({
    userId,
    itemId,
  });

  res.status(200).json({
    success: true,
    data: { cart },
  });
});

export const clearUserCart = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const cart = await cartService.clearCart(userId);

  res.status(200).json({
    success: true,
    data: { cart },
  });
});

export const mergeCart = asyncHandler(async (req, res) => {
  const userId = req.user.id || req.user._id;
  const { items } = req.body;

  const result = await cartService.mergeGuestCart({
    userId,
    items,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export default {
  getCart,
  addItem,
  updateItem,
  removeItem,
  clearUserCart,
  mergeCart,
};
