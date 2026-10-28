import 'dotenv/config';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Category from '../src/models/category-model.js';
import { createCategory } from '../src/services/category-service.js';
import logger from '../src/utils/logger.js';

export const DEFAULT_CATEGORY_TREE = [
  {
    name: 'Men',
    sortOrder: 1,
    children: [
      { name: 'T-Shirts', sortOrder: 1 },
      { name: 'Shirts', sortOrder: 2 },
      { name: 'Jeans', sortOrder: 3 },
    ],
  },
  {
    name: 'Women',
    sortOrder: 2,
    children: [
      { name: 'Sarees', sortOrder: 1 },
      { name: 'Kurtas', sortOrder: 2 },
      { name: 'Tops', sortOrder: 3 },
    ],
  },
  {
    name: 'Ethnic',
    sortOrder: 3,
    children: [
      { name: 'Kurta Sets', sortOrder: 1 },
      { name: 'Sherwanis', sortOrder: 2 },
    ],
  },
  {
    name: 'Streetwear',
    sortOrder: 4,
    children: [
      { name: 'Hoodies', sortOrder: 1 },
      { name: 'Oversized Tees', sortOrder: 2 },
    ],
  },
];

export const seedCategories = async (tree = DEFAULT_CATEGORY_TREE) => {
  let createdCount = 0;
  let existingCount = 0;

  for (const rootData of tree) {
    let root = await Category.findOne({
      name: rootData.name,
      parent: null,
      isDeleted: false,
    });

    if (!root) {
      root = await createCategory({
        name: rootData.name,
        parent: null,
        sortOrder: rootData.sortOrder ?? 0,
      });
      createdCount += 1;
      logger.info(`Created root category: ${root.name} (${root.slug})`);
    } else {
      existingCount += 1;
    }

    if (Array.isArray(rootData.children)) {
      for (const childData of rootData.children) {
        let child = await Category.findOne({
          name: childData.name,
          parent: root._id,
          isDeleted: false,
        });

        if (!child) {
          child = await createCategory({
            name: childData.name,
            parent: root._id,
            sortOrder: childData.sortOrder ?? 0,
          });
          createdCount += 1;
          logger.info(`Created subcategory: ${child.name} (${child.slug}) under ${root.name}`);
        } else {
          existingCount += 1;
        }

        if (Array.isArray(childData.children)) {
          for (const subChildData of childData.children) {
            let subChild = await Category.findOne({
              name: subChildData.name,
              parent: child._id,
              isDeleted: false,
            });

            if (!subChild) {
              subChild = await createCategory({
                name: subChildData.name,
                parent: child._id,
                sortOrder: subChildData.sortOrder ?? 0,
              });
              createdCount += 1;
              logger.info(
                `Created 3rd-level category: ${subChild.name} (${subChild.slug}) under ${child.name}`,
              );
            } else {
              existingCount += 1;
            }
          }
        }
      }
    }
  }

  return { createdCount, existingCount };
};

const run = async () => {
  try {
    await connectDatabase();
    const result = await seedCategories();
    console.log(
      `✅ Categories seed complete: ${result.createdCount} created, ${result.existingCount} already existed.`,
    );
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed categories:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1]?.endsWith('seed-categories.js')) {
  run();
}
