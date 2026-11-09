import * as productService from '../services/product-service.js';

export const createProduct = async (request, response) => {
  const product = await productService.createProduct({
    ...request.body,
    adminId: request.user?.id,
  });

  response.status(201).json({
    success: true,
    message: 'Product created successfully',
    data: { product },
  });
};

export const listProductsAdmin = async (request, response) => {
  const result = await productService.listProductsAdmin(request.query);

  response.status(200).json({
    success: true,
    data: result,
  });
};

export const getProductByIdAdmin = async (request, response) => {
  const product = await productService.getProductByIdAdmin(request.params.id);

  response.status(200).json({
    success: true,
    data: { product },
  });
};

export const updateProduct = async (request, response) => {
  const product = await productService.updateProduct(
    request.params.id,
    request.body,
    request.user?.id,
  );

  response.status(200).json({
    success: true,
    message: 'Product updated successfully',
    data: { product },
  });
};

export const softDeleteProduct = async (request, response) => {
  await productService.softDeleteProduct(request.params.id);

  response.status(200).json({
    success: true,
    message: 'Product soft-deleted successfully',
  });
};

export const toggleProductActive = async (request, response) => {
  const product = await productService.toggleProductActive(
    request.params.id,
    request.body.isActive,
  );

  response.status(200).json({
    success: true,
    message: 'Product active status updated successfully',
    data: { product },
  });
};

export const updateVariantStock = async (request, response) => {
  const result = await productService.updateVariantStock({
    productId: request.params.id,
    variantId: request.params.variantId,
    stock: request.body.stock,
    adjustment: request.body.adjustment,
    reason: request.body.reason,
    adminId: request.user?.id,
  });

  response.status(200).json({
    success: true,
    message: 'Variant stock updated successfully',
    data: result,
  });
};

export const listProductsPublic = async (request, response) => {
  const result = await productService.listProductsPublic(request.query);

  response.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  response.vary('Origin');
  response.status(200).json({
    success: true,
    data: result,
  });
};

export const getProductBySlugPublic = async (request, response) => {
  const product = await productService.getProductBySlugPublic(request.params.slug);

  response.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  response.vary('Origin');
  response.status(200).json({
    success: true,
    data: { product },
  });
};

export const getRelatedProductsPublic = async (request, response) => {
  const products = await productService.getRelatedProductsPublic(request.params.slug);

  response.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  response.vary('Origin');
  response.status(200).json({
    success: true,
    data: { products },
  });
};

export const getHomePageData = async (request, response) => {
  const homeData = await productService.getHomePageData();

  response.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  response.vary('Origin');
  response.status(200).json({
    success: true,
    data: homeData,
  });
};

export default {
  createProduct,
  listProductsAdmin,
  getProductByIdAdmin,
  updateProduct,
  softDeleteProduct,
  toggleProductActive,
  updateVariantStock,
  listProductsPublic,
  getProductBySlugPublic,
  getRelatedProductsPublic,
  getHomePageData,
};
