export { generateUniqueSlug, saveCategoryWithSlugRetry } from './category-shared-helper.js';

export {
  getCategoryDepth,
  getSubtreeHeight,
  isDescendant,
  getCategorySubtreeIds,
  invalidateCategoryCache,
  getActiveCategoryBranchIds,
  getActiveCategoryBreadcrumbs,
  getActiveTopLevelCategoriesWithSubtreeIds,
} from './category-tree-service.js';

export {
  assertCategoryCanBeDeleted,
  assertCategoryCanBeDeactivated,
  createCategory,
  updateCategory,
  toggleCategoryActive,
  deleteCategory,
  listCategoriesAdmin,
  getCategoryByIdAdmin,
} from './category-admin-service.js';

export { getCategoryTree, getCategoryBySlug } from './category-public-service.js';
