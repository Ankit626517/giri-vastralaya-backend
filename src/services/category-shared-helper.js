import Category from '../models/category-model.js';
import { AppError } from '../utils/app-error.js';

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
