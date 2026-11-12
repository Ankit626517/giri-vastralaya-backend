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

export const seedCategories = async (tree = DEFAULT_CATEGORY_TREE, options = {}) => {
  let targetTree = tree;
  let opts = options;
  if (!Array.isArray(tree) && typeof tree === 'object' && tree !== null) {
    opts = tree;
    targetTree = DEFAULT_CATEGORY_TREE;
  }

  const rawArgs = process.argv.slice(2);
  const isConfirmed = opts.confirm === true || rawArgs.includes('--confirm');

  console.log(
    `[seed:categories] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🌿 CATEGORIES SEED SCRIPT (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  if (!isConfirmed) {
    console.log('⚠️  DRY RUN ONLY. No data will be written to MongoDB.');
    console.log(
      'ℹ️  To execute changes, pass the --confirm flag: npm run seed:categories -- --confirm',
    );
    console.log('   Or run the dedicated script: npm run seed:categories:confirm\n');
  }

  let createdCount = 0;
  let existingCount = 0;
  const planned = [];

  for (const rootData of targetTree) {
    let root = await Category.findOne({
      name: rootData.name,
      parent: null,
      isDeleted: false,
    });

    if (!root) {
      if (isConfirmed) {
        root = await createCategory({
          name: rootData.name,
          parent: null,
          sortOrder: rootData.sortOrder ?? 0,
        });
        logger.info(`Created root category: ${root.name} (${root.slug})`);
      } else {
        planned.push(`Root category: ${rootData.name}`);
        root = { _id: `dry-run-root-${rootData.name}`, name: rootData.name };
      }
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (Array.isArray(rootData.children)) {
      for (const childData of rootData.children) {
        let child =
          root._id && !String(root._id).startsWith('dry-run')
            ? await Category.findOne({
                name: childData.name,
                parent: root._id,
                isDeleted: false,
              })
            : null;

        if (!child) {
          if (isConfirmed) {
            child = await createCategory({
              name: childData.name,
              parent: root._id,
              sortOrder: childData.sortOrder ?? 0,
            });
            logger.info(`Created subcategory: ${child.name} (${child.slug}) under ${root.name}`);
          } else {
            planned.push(`Subcategory: ${childData.name} under ${root.name}`);
            child = { _id: `dry-run-child-${childData.name}`, name: childData.name };
          }
          createdCount += 1;
        } else {
          existingCount += 1;
        }

        if (Array.isArray(childData.children)) {
          for (const subChildData of childData.children) {
            let subChild =
              child._id && !String(child._id).startsWith('dry-run')
                ? await Category.findOne({
                    name: subChildData.name,
                    parent: child._id,
                    isDeleted: false,
                  })
                : null;

            if (!subChild) {
              if (isConfirmed) {
                subChild = await createCategory({
                  name: subChildData.name,
                  parent: child._id,
                  sortOrder: subChildData.sortOrder ?? 0,
                });
                logger.info(
                  `Created 3rd-level category: ${subChild.name} (${subChild.slug}) under ${child.name}`,
                );
              } else {
                planned.push(`3rd-level category: ${subChildData.name} under ${child.name}`);
              }
              createdCount += 1;
            } else {
              existingCount += 1;
            }
          }
        }
      }
    }
  }

  const modeText = isConfirmed ? 'completed' : 'simulation (DRY RUN)';
  console.log(
    `✅ Categories seed ${modeText}: ${createdCount} ${isConfirmed ? 'created' : 'would be created'}, ${existingCount} already existed.`,
  );

  return { dryRun: !isConfirmed, createdCount, existingCount, planned };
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
