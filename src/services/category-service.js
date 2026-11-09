import Category from '../models/category-model.js';
import ProcessedImage from '../models/processed-image-model.js';
import Product from '../models/product-model.js';
import { deleteObject } from './s3-service.js';
import { attachProcessedImages, detachProcessedImages } from './image-processing-service.js';
import { AppError } from '../utils/app-error.js';
import { slugify } from '../utils/slugify.js';

export const getCategoryDepth = async (categoryDoc) => {
  let depth = 1;
  let current = categoryDoc;

  while (current && current.parent) {
    depth += 1;
    if (depth > 3) {
      break;
    }
    current = await Category.findById(current.parent);
  }

  return depth;
};

export const getSubtreeHeight = async (categoryId) => {
  const children = await Category.find({ parent: categoryId, isDeleted: false });

  if (children.length === 0) {
    return 1;
  }

  const childHeights = await Promise.all(children.map((child) => getSubtreeHeight(child._id)));

  return 1 + Math.max(...childHeights);
};

export const isDescendant = async (ancestorId, targetId) => {
  let current = await Category.findById(targetId);

  while (current && current.parent) {
    if (current.parent.toString() === ancestorId.toString()) {
      return true;
    }
    current = await Category.findById(current.parent);
  }

  return false;
};

export const getCategorySubtreeIds = async (categoryId) => {
  const ids = [categoryId.toString()];
  let children = [];
  try {
    const findRes = Category.find({ parent: categoryId, isDeleted: false });
    if (typeof findRes?.select === 'function') {
      children = await findRes.select('_id');
    } else if (Array.isArray(findRes)) {
      children = findRes;
    } else if (findRes && typeof findRes.then === 'function') {
      const awaited = await findRes;
      if (Array.isArray(awaited)) {
        children = awaited;
      }
    }
  } catch (_err) {
    children = [];
  }
  for (const child of children || []) {
    if (child && child._id) {
      const subIds = await getCategorySubtreeIds(child._id);
      ids.push(...subIds);
    }
  }
  return ids;
};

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

const formatCategoryWithCounter = (baseSlug, counter) => {
  const suffix = `-${counter}`;
  const maxBaseLen = 80 - suffix.length;
  const truncatedBase =
    baseSlug.length > maxBaseLen ? baseSlug.slice(0, maxBaseLen).replace(/-+$/, '') : baseSlug;

  return `${truncatedBase}${suffix}`;
};

export const generateUniqueSlug = async (baseSlug, excludeId = null) => {
  let candidate = baseSlug;
  let counter = 1;

  while (counter < 100) {
    const query = { slug: candidate, isDeleted: false };
    if (excludeId) {
      query._id = { $ne: excludeId };
    }

    const existing = await Category.findOne(query);
    if (!existing) {
      return candidate;
    }

    counter += 1;
    candidate = formatCategoryWithCounter(baseSlug, counter);
  }

  throw new AppError('Unable to generate unique slug', 409, 'SLUG_CONFLICT');
};

export const saveCategoryWithSlugRetry = async (categoryDoc, baseSlug) => {
  let attempts = 0;
  let counter = 1;

  while (attempts < 10) {
    try {
      return await categoryDoc.save();
    } catch (error) {
      if (error.code === 11000 && (error.keyPattern?.slug || error.message?.includes('slug'))) {
        attempts += 1;
        counter += 1;
        categoryDoc.slug = formatCategoryWithCounter(baseSlug, counter);
      } else {
        throw error;
      }
    }
  }

  throw new AppError(
    'Unable to generate unique slug due to high concurrency. Please try again.',
    409,
    'SLUG_CONFLICT',
  );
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

let activeCategoryTreeCache = {
  expiresAt: 0,
  categories: null,
};

export const invalidateCategoryCache = () => {
  activeCategoryTreeCache = {
    expiresAt: 0,
    categories: null,
  };
};

export const getActiveCategoryBranchIds = async (slug) => {
  const now = Date.now();
  let categories = activeCategoryTreeCache.categories;

  if (!categories || now > activeCategoryTreeCache.expiresAt) {
    categories = await Category.find({
      isActive: true,
      isDeleted: false,
    }).lean();

    activeCategoryTreeCache = {
      expiresAt: now + 60 * 1000,
      categories,
    };
  }

  const targetCategory = categories.find((c) => c.slug === slug);
  if (!targetCategory) {
    return [];
  }

  // Verify that all ancestors in the chain are active and non-deleted
  const byId = new Map(categories.map((c) => [c._id.toString(), c]));
  let current = targetCategory;

  while (current.parent) {
    const parentId = current.parent.toString();
    const parent = byId.get(parentId);
    if (!parent || !parent.isActive || parent.isDeleted) {
      return [];
    }
    current = parent;
  }

  // Collect category and all active descendants in-memory
  const resultIds = [targetCategory._id];
  const queue = [targetCategory._id.toString()];

  while (queue.length > 0) {
    const parentId = queue.shift();
    const children = categories.filter((c) => c.parent && c.parent.toString() === parentId);
    for (const child of children) {
      resultIds.push(child._id);
      queue.push(child._id.toString());
    }
  }

  return resultIds;
};

export const getActiveCategoryBreadcrumbs = async (categoryId) => {
  const now = Date.now();
  let categories = activeCategoryTreeCache.categories;

  if (!categories || now > activeCategoryTreeCache.expiresAt) {
    categories = await Category.find({
      isActive: true,
      isDeleted: false,
    }).lean();

    activeCategoryTreeCache = {
      expiresAt: now + 60 * 1000,
      categories,
    };
  }

  const byId = new Map(categories.map((c) => [c._id.toString(), c]));
  const targetIdStr = categoryId?.toString();
  const targetCategory = byId.get(targetIdStr);
  if (!targetCategory) {
    return null;
  }

  const chain = [];
  let current = targetCategory;

  while (current) {
    if (!current.isActive || current.isDeleted) {
      return null;
    }
    chain.unshift({
      id: current._id.toString(),
      name: current.name,
      slug: current.slug,
    });
    if (!current.parent) break;
    current = byId.get(current.parent.toString());
    if (!current) {
      return null;
    }
  }

  return chain;
};

export const getActiveTopLevelCategoriesWithSubtreeIds = async () => {
  const now = Date.now();
  let categories = activeCategoryTreeCache.categories;

  if (!categories || now > activeCategoryTreeCache.expiresAt) {
    categories = await Category.find({
      isActive: true,
      isDeleted: false,
    }).lean();

    activeCategoryTreeCache = {
      expiresAt: now + 60 * 1000,
      categories,
    };
  }

  const topLevel = categories.filter((c) => !c.parent && c.isActive && !c.isDeleted);

  return topLevel.map((root) => {
    const descendantIds = [root._id.toString()];
    const queue = [root._id.toString()];

    while (queue.length > 0) {
      const parentId = queue.shift();
      const children = categories.filter(
        (c) => c.parent && c.parent.toString() === parentId && c.isActive && !c.isDeleted,
      );
      for (const child of children) {
        descendantIds.push(child._id.toString());
        queue.push(child._id.toString());
      }
    }

    return {
      category: root,
      allCategoryIds: descendantIds,
    };
  });
};

export const getCategoryTree = async () => {
  const categories = await Category.find({
    isDeleted: false,
    isActive: true,
  })
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  const categoryMap = new Map();

  categories.forEach((cat) => {
    categoryMap.set(cat._id.toString(), {
      id: cat._id.toString(),
      name: cat.name,
      slug: cat.slug,
      imageKey: cat.imageKey,
      sortOrder: cat.sortOrder,
      parent: cat.parent ? cat.parent.toString() : null,
      children: [],
    });
  });

  const roots = [];

  for (const cat of categoryMap.values()) {
    if (!cat.parent) {
      roots.push(cat);
    } else {
      const parentCat = categoryMap.get(cat.parent);
      if (parentCat) {
        parentCat.children.push(cat);
      }
      // If parent is inactive or missing from categoryMap, cat and its descendants are hidden
    }
  }

  return roots;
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
  let currentParentId = category.parent;
  while (currentParentId) {
    const ancestor = await Category.findById(currentParentId).lean();
    if (!ancestor || ancestor.isDeleted || !ancestor.isActive) {
      throw new AppError('Category not found', 404, 'CATEGORY_NOT_FOUND');
    }
    currentParentId = ancestor.parent;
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
