import Category from '../models/category-model.js';
import { AppError } from '../utils/app-error.js';
import { buildActiveCategoryTree, isAncestorChainActive } from './category-tree-service.js';

export const getCategoryTree = async () => {
  return buildActiveCategoryTree();
};

export const getCategoryBySlug = async (slug) => {
  const category = await Category.findOne({
    slug,
    isDeleted: false,
    isActive: true,
  }).lean();

  if (!category) {
    throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
  }

  // Ancestor visibility check: every ancestor must be active and not deleted
  if (category.parent) {
    const ancestorsActive = await isAncestorChainActive(category.parent);
    if (!ancestorsActive) {
      throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
    }
  }

  const children = await Category.find({
    parent: category._id,
    isDeleted: false,
    isActive: true,
  })
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  return {
    id: category._id.toString(),
    name: category.name,
    slug: category.slug,
    imageKey: category.imageKey,
    isActive: category.isActive,
    sortOrder: category.sortOrder,
    parent: category.parent ? category.parent.toString() : null,
    children: children.map((c) => ({
      id: c._id.toString(),
      name: c.name,
      slug: c.slug,
      imageKey: c.imageKey,
      sortOrder: c.sortOrder,
    })),
  };
};
