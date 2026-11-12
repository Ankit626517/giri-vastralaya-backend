import Category from '../models/category-model.js';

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

export const isCategoryCachePopulated = () => {
  return (
    activeCategoryTreeCache.categories !== null && Date.now() <= activeCategoryTreeCache.expiresAt
  );
};

export const isAncestorChainActive = async (parentCategoryId) => {
  let currentParentId = parentCategoryId;
  while (currentParentId) {
    const ancestor = await Category.findById(currentParentId).lean();
    if (!ancestor || ancestor.isDeleted || !ancestor.isActive) {
      return false;
    }
    currentParentId = ancestor.parent;
  }
  return true;
};

export const buildActiveCategoryTree = async () => {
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
