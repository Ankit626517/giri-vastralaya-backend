import Category from '../models/category-model.js';
import ProcessedImage from '../models/processed-image-model.js';
import Product from '../models/product-model.js';
import { deleteObject } from './s3-service.js';
import { attachProcessedImages, detachProcessedImages } from './image-processing-service.js';
import { AppError } from '../utils/app-error.js';
import { slugify } from '../utils/slugify.js';
import { generateUniqueSlug, saveCategoryWithSlugRetry } from './category-shared-helper.js';
import {
  getCategoryDepth,
  getSubtreeHeight,
  isDescendant,
  getCategorySubtreeIds,
  invalidateCategoryCache,
} from './category-tree-service.js';

export const assertCategoryCanBeDeleted = async (categoryId) => {
  const subtreeIds = await getCategorySubtreeIds(categoryId);
  const productsCount = await Product.countDocuments({
    category: { $in: subtreeIds },
    isDeleted: false,
  });

  if (productsCount > 0) {
    throw new AppError(
      'Cannot delete a category that contains products (active or inactive)',
      400,
      'CATEGORY_HAS_PRODUCTS',
    );
  }
};

export const assertCategoryCanBeDeactivated = async (categoryId) => {
  const subtreeIds = await getCategorySubtreeIds(categoryId);
  const activeProductsCount = await Product.countDocuments({
    category: { $in: subtreeIds },
    isActive: true,
    isDeleted: false,
  });

  if (activeProductsCount > 0) {
    throw new AppError(
      'Cannot deactivate a category that contains active products',
      400,
      'HAS_ACTIVE_PRODUCTS',
    );
  }
};

export const createCategory = async ({
  name,
  parent = null,
  imageKey = null,
  isActive = true,
  sortOrder = 0,
}) => {
  let baseSlug;

  if (parent) {
    const parentDoc = await Category.findOne({ _id: parent, isDeleted: false });
    if (!parentDoc) {
      throw new AppError(
        'Parent category not found or has been deleted',
        400,
        'PARENT_CATEGORY_NOT_FOUND',
      );
    }

    const parentDepth = await getCategoryDepth(parentDoc);
    if (parentDepth >= 3) {
      throw new AppError(
        'Categories can have at most 3 levels of depth',
        400,
        'MAX_DEPTH_EXCEEDED',
      );
    }

    baseSlug = slugify(`${parentDoc.slug}-${name}`, 80);
  } else {
    baseSlug = slugify(name, 80);
  }

  const candidateSlug = await generateUniqueSlug(baseSlug);

  if (imageKey) {
    const imageRecord = await ProcessedImage.findOne({ key: imageKey }).lean();
    if (!imageRecord) {
      throw new AppError(
        'Category image key not found in processed images',
        400,
        'IMAGE_NOT_FOUND',
      );
    }
    if (imageRecord.profile && imageRecord.profile !== 'category') {
      throw new AppError(
        `Category image key belongs to the '${imageRecord.profile}' profile, not 'category'`,
        400,
        'INVALID_IMAGE_PROFILE',
      );
    }
  }

  const category = new Category({
    name,
    slug: candidateSlug,
    parent: parent || null,
    imageKey: imageKey || null,
    isActive: isActive ?? true,
    sortOrder: sortOrder ?? 0,
  });

  const saved = await saveCategoryWithSlugRetry(category, baseSlug);
  if (imageKey) {
    await attachProcessedImages({
      keys: [imageKey],
      entityType: 'category',
      entityId: saved._id,
    }).catch(() => {});
  }
  invalidateCategoryCache();
  return saved;
};

export const updateCategory = async (id, updates) => {
  const category = await Category.findOne({ _id: id, isDeleted: false });

  if (!category) {
    throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
  }

  let baseSlug = null;

  if (updates.parent !== undefined) {
    if (updates.parent !== null) {
      if (updates.parent.toString() === id.toString()) {
        throw new AppError('A category cannot be its own parent', 400, 'CIRCULAR_DEPENDENCY');
      }

      const targetParent = await Category.findOne({
        _id: updates.parent,
        isDeleted: false,
      });

      if (!targetParent) {
        throw new AppError(
          'Parent category not found or has been deleted',
          400,
          'PARENT_CATEGORY_NOT_FOUND',
        );
      }

      const isCycle = await isDescendant(id, targetParent._id);
      if (isCycle) {
        throw new AppError(
          'A category cannot be moved into its own descendant',
          400,
          'CIRCULAR_DEPENDENCY',
        );
      }

      const targetParentDepth = await getCategoryDepth(targetParent);
      const subtreeHeight = await getSubtreeHeight(id);

      if (targetParentDepth + subtreeHeight > 3) {
        throw new AppError(
          'Moving this category exceeds the maximum category depth of 3 levels',
          400,
          'MAX_DEPTH_EXCEEDED',
        );
      }

      category.parent = targetParent._id;
    } else {
      category.parent = null;
    }
  }

  // Renaming changes slug; other updates leave slug stable
  if (updates.name && updates.name !== category.name) {
    let parentSlug = null;
    if (category.parent) {
      const parentDoc = await Category.findById(category.parent);
      parentSlug = parentDoc?.slug || null;
    }

    baseSlug = parentSlug
      ? slugify(`${parentSlug}-${updates.name}`, 80)
      : slugify(updates.name, 80);

    category.name = updates.name;
    category.slug = await generateUniqueSlug(baseSlug, category._id);
  }

  if (updates.imageKey !== undefined) {
    if (updates.imageKey !== null) {
      const imageRecord = await ProcessedImage.findOne({ key: updates.imageKey }).lean();
      if (!imageRecord) {
        throw new AppError(
          'Category image key not found in processed images',
          400,
          'IMAGE_NOT_FOUND',
        );
      }
      if (imageRecord.profile && imageRecord.profile !== 'category') {
        throw new AppError(
          `Category image key belongs to the '${imageRecord.profile}' profile, not 'category'`,
          400,
          'INVALID_IMAGE_PROFILE',
        );
      }
    }

    const oldKey = category.imageKey;
    category.imageKey = updates.imageKey;

    if (oldKey && oldKey !== updates.imageKey) {
      await detachProcessedImages({
        keys: [oldKey],
        entityType: 'category',
        entityId: category._id,
      }).catch(() => {});

      const refCount = await Category.countDocuments({
        _id: { $ne: category._id },
        imageKey: oldKey,
      });
      if (refCount === 0) {
        const thumbKey = oldKey.replace(/-medium\.webp$/i, '-thumb.webp');
        await deleteObject({ key: oldKey, isPrivate: false }).catch(() => {});
        await deleteObject({ key: thumbKey, isPrivate: false }).catch(() => {});
      }
    }

    if (updates.imageKey && updates.imageKey !== oldKey) {
      await attachProcessedImages({
        keys: [updates.imageKey],
        entityType: 'category',
        entityId: category._id,
      }).catch(() => {});
    }
  }

  if (updates.isActive !== undefined) {
    if (updates.isActive === false && category.isActive === true) {
      await assertCategoryCanBeDeactivated(id);
    }
    category.isActive = updates.isActive;
  }

  if (updates.sortOrder !== undefined) {
    category.sortOrder = updates.sortOrder;
  }

  const result = await saveCategoryWithSlugRetry(category, baseSlug || category.slug);
  invalidateCategoryCache();
  return result;
};

export const toggleCategoryActive = async (id, isActive) => {
  const category = await Category.findOne({ _id: id, isDeleted: false });

  if (!category) {
    throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
  }

  if (isActive === false && category.isActive === true) {
    await assertCategoryCanBeDeactivated(id);
  }

  category.isActive = isActive;
  await category.save();

  invalidateCategoryCache();

  return category;
};

export const deleteCategory = async (id) => {
  const category = await Category.findOne({ _id: id, isDeleted: false });

  if (!category) {
    throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
  }

  const activeChildrenCount = await Category.countDocuments({
    parent: id,
    isDeleted: false,
    isActive: true,
  });

  if (activeChildrenCount > 0) {
    throw new AppError(
      'Cannot delete a category that has active subcategories',
      400,
      'HAS_ACTIVE_CHILDREN',
    );
  }

  await assertCategoryCanBeDeleted(id);

  category.isDeleted = true;
  category.deletedAt = new Date();
  category.isActive = false;
  await category.save();

  invalidateCategoryCache();

  return {
    id: category._id,
    name: category.name,
    isDeleted: true,
  };
};

export const listCategoriesAdmin = async ({ includeInactive = true } = {}) => {
  const filter = { isDeleted: false };
  if (!includeInactive) {
    filter.isActive = true;
  }

  const categories = await Category.find(filter)
    .sort({ sortOrder: 1, name: 1 })
    .populate('parent', 'name slug')
    .lean();

  return categories.map((cat) => ({
    id: cat._id.toString(),
    name: cat.name,
    slug: cat.slug,
    parent: cat.parent
      ? {
          id: cat.parent._id.toString(),
          name: cat.parent.name,
          slug: cat.parent.slug,
        }
      : null,
    imageKey: cat.imageKey,
    isActive: cat.isActive,
    sortOrder: cat.sortOrder,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
  }));
};

export const getCategoryByIdAdmin = async (id) => {
  const category = await Category.findOne({ _id: id, isDeleted: false })
    .populate('parent', 'name slug')
    .lean();

  if (!category) {
    throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
  }

  return {
    id: category._id.toString(),
    name: category.name,
    slug: category.slug,
    parent: category.parent
      ? {
          id: category.parent._id.toString(),
          name: category.parent.name,
          slug: category.parent.slug,
        }
      : null,
    imageKey: category.imageKey,
    isActive: category.isActive,
    sortOrder: category.sortOrder,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
};
