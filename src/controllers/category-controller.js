import * as categoryService from '../services/category-service.js';

export const getCategoryTree = async (_request, response) => {
  const categories = await categoryService.getCategoryTree();

  response.status(200).json({
    success: true,
    data: { categories },
  });
};

export const getCategoryBySlug = async (request, response) => {
  const category = await categoryService.getCategoryBySlug(request.params.slug);

  response.status(200).json({
    success: true,
    data: { category },
  });
};

export const createCategory = async (request, response) => {
  const category = await categoryService.createCategory(request.body);

  response.status(201).json({
    success: true,
    message: 'Category created successfully',
    data: { category },
  });
};

export const listCategoriesAdmin = async (request, response) => {
  const { includeInactive } = request.query;
  const categories = await categoryService.listCategoriesAdmin({ includeInactive });

  response.status(200).json({
    success: true,
    data: { categories },
  });
};

export const getCategoryByIdAdmin = async (request, response) => {
  const category = await categoryService.getCategoryByIdAdmin(request.params.id);

  response.status(200).json({
    success: true,
    data: { category },
  });
};

export const updateCategory = async (request, response) => {
  const category = await categoryService.updateCategory(request.params.id, request.body);

  response.status(200).json({
    success: true,
    message: 'Category updated successfully',
    data: { category },
  });
};

export const toggleCategoryActive = async (request, response) => {
  const category = await categoryService.toggleCategoryActive(
    request.params.id,
    request.body.isActive,
  );

  response.status(200).json({
    success: true,
    message: 'Category active status updated successfully',
    data: { category },
  });
};

export const deleteCategory = async (request, response) => {
  await categoryService.deleteCategory(request.params.id);

  response.status(200).json({
    success: true,
    message: 'Category deleted successfully',
  });
};
