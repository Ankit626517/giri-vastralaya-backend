import * as productService from '../services/product-service.js';

export const createProduct = async (request, response) => {
  const product = await productService.createProduct(request.body);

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
