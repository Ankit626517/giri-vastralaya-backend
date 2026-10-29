/**
 * FACADE ONLY — Retained for backward compatibility.
 *
 * New code should NOT import from this file. Instead, import directly from the
 * specific domain service modules:
 *   - product-admin-service.js  (catalog admin CRUD, activation gate)
 *   - product-stock-service.js  (single stock choke point & variant stock updates)
 *   - product-image-service.js  (image dimension resolution & S3 variant cleanup)
 *   - product-public-service.js (public listing, filtering, search, pagination)
 *   - product-detail-service.js (detail by slug, breadcrumbs, related products)
 *   - home-service.js           (home showcase aggregation)
 *   - product-shared-helper.js  (effective price calculations, slug retry, card mapper)
 *
 * Existing files importing this facade:
 *   - src/controllers/product-controller.js
 *   - scripts/backfill-effective-price.js
 *   - tests/app/product-routes.test.js
 *   - tests/app/public-product-routes.test.js
 *   - tests/app/product-detail-and-home.test.js
 */

export {
  computeProductEffectivePrices,
  generateUniqueProductSlug,
  mapProductListingCard,
  saveProductWithSlugRetry,
} from './product-shared-helper.js';

export {
  cleanRemovedProductImages,
  resolveProductImageDetails,
} from './product-image-service.js';

export {
  applyProductVariantStockUpdate,
  updateVariantStock,
} from './product-stock-service.js';

export {
  createProduct,
  getProductByIdAdmin,
  listProductsAdmin,
  softDeleteProduct,
  toggleProductActive,
  updateProduct,
  validateProductActivationRequirements,
} from './product-admin-service.js';

export { listProductsPublic } from './product-public-service.js';

export {
  getProductBySlugPublic,
  getRelatedProductsPublic,
} from './product-detail-service.js';

export { getHomePageData } from './home-service.js';
