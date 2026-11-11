import 'dotenv/config';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Category from '../src/models/category-model.js';
import InventoryLog from '../src/models/inventory-log-model.js';
import ProcessedImage from '../src/models/processed-image-model.js';
import Product from '../src/models/product-model.js';
import User from '../src/models/user-model.js';
import { createProduct } from '../src/services/product-admin-service.js';
import { processDirectImageUpload } from '../src/services/image-processing-service.js';
import { deleteObject } from '../src/services/s3-service.js';
import logger from '../src/utils/logger.js';

export const SEED_PRODUCTS = [
  {
    title: 'Classic Handloom Cotton Shirt',
    categoryName: 'Shirts',
    gender: 'men',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6205',
    basePrice: 149900,
    description:
      'Breathable handloom cotton shirt tailored for daily comfort and sharp semi-formal styling.',
    tags: ['seed-data', 'cotton', 'handloom', 'formal'],
    colorName: 'Sky Blue',
    colorHex: '#87CEEB',
    variants: [
      { sku: 'SEED-MSH-001-BLU-M', size: 'M', color: 'Sky Blue', colorHex: '#87CEEB', stock: 25 },
      { sku: 'SEED-MSH-001-BLU-L', size: 'L', color: 'Sky Blue', colorHex: '#87CEEB', stock: 30 },
      { sku: 'SEED-MSH-001-BLU-XL', size: 'XL', color: 'Sky Blue', colorHex: '#87CEEB', stock: 15 },
    ],
  },
  {
    title: 'Pure Linen Slim Fit Casual Shirt',
    categoryName: 'Shirts',
    gender: 'men',
    fabric: 'Linen',
    fit: 'slim',
    hsnCode: '6205',
    basePrice: 249900,
    discountPrice: 199900, // Sale product!
    description:
      '100% European flax pure linen casual shirt with modern slim cut and mandarin collar.',
    tags: ['seed-data', 'linen', 'sale', 'slim-fit'],
    colorName: 'Olive Green',
    colorHex: '#556B2F',
    variants: [
      {
        sku: 'SEED-MSH-002-OLV-S',
        size: 'S',
        color: 'Olive Green',
        colorHex: '#556B2F',
        stock: 10,
      },
      {
        sku: 'SEED-MSH-002-OLV-M',
        size: 'M',
        color: 'Olive Green',
        colorHex: '#556B2F',
        stock: 20,
      },
      {
        sku: 'SEED-MSH-002-OLV-L',
        size: 'L',
        color: 'Olive Green',
        colorHex: '#556B2F',
        stock: 25,
      },
      {
        sku: 'SEED-MSH-002-OLV-XL',
        size: 'XL',
        color: 'Olive Green',
        colorHex: '#556B2F',
        stock: 12,
      },
    ],
  },
  {
    title: 'Supima Cotton Solid Crewneck T-Shirt',
    categoryName: 'T-Shirts',
    gender: 'men',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6109',
    basePrice: 99900,
    description:
      'Ultra-soft long staple Supima cotton crewneck t-shirt built for enduring shape and comfort.',
    tags: ['seed-data', 'basics', 'crewneck', 'cotton'],
    colorName: 'Navy Blue',
    colorHex: '#000080',
    variants: [
      { sku: 'SEED-MT-001-NVY-S', size: 'S', color: 'Navy Blue', colorHex: '#000080', stock: 40 },
      { sku: 'SEED-MT-001-NVY-M', size: 'M', color: 'Navy Blue', colorHex: '#000080', stock: 50 },
      { sku: 'SEED-MT-001-NVY-L', size: 'L', color: 'Navy Blue', colorHex: '#000080', stock: 45 },
      { sku: 'SEED-MT-001-NVY-XL', size: 'XL', color: 'Navy Blue', colorHex: '#000080', stock: 20 },
    ],
  },
  {
    title: 'Vintage Washed Graphic Cotton T-Shirt',
    categoryName: 'T-Shirts',
    gender: 'men',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6109',
    basePrice: 119900,
    description: 'Acid washed vintage jersey tee featuring heritage typography screen print.',
    tags: ['seed-data', 'vintage', 'graphic', 'cotton'],
    colorName: 'Heather Grey',
    colorHex: '#808080',
    variants: [
      {
        sku: 'SEED-MT-002-GRY-M',
        size: 'M',
        color: 'Heather Grey',
        colorHex: '#808080',
        stock: 18,
      },
      {
        sku: 'SEED-MT-002-GRY-L',
        size: 'L',
        color: 'Heather Grey',
        colorHex: '#808080',
        stock: 22,
      },
      {
        sku: 'SEED-MT-002-GRY-XL',
        size: 'XL',
        color: 'Heather Grey',
        colorHex: '#808080',
        stock: 14,
      },
    ],
  },
  {
    title: 'Slim Fit Stretch Indigo Denim Jeans',
    categoryName: 'Jeans',
    gender: 'men',
    fabric: 'Denim',
    fit: 'slim',
    hsnCode: '6203',
    basePrice: 299900,
    description:
      '12 oz stretch indigo denim with authentic whiskers and durable five-pocket construction.',
    tags: ['seed-data', 'denim', 'jeans', 'indigo'],
    colorName: 'Dark Indigo',
    colorHex: '#1A237E',
    variants: [
      {
        sku: 'SEED-MJ-001-IND-30',
        size: '30',
        color: 'Dark Indigo',
        colorHex: '#1A237E',
        stock: 15,
      },
      {
        sku: 'SEED-MJ-001-IND-32',
        size: '32',
        color: 'Dark Indigo',
        colorHex: '#1A237E',
        stock: 25,
      },
      {
        sku: 'SEED-MJ-001-IND-34',
        size: '34',
        color: 'Dark Indigo',
        colorHex: '#1A237E',
        stock: 20,
      },
      {
        sku: 'SEED-MJ-001-IND-36',
        size: '36',
        color: 'Dark Indigo',
        colorHex: '#1A237E',
        stock: 10,
      },
    ],
  },
  {
    title: 'Relaxed Straight Leg Washed Denim Jeans',
    categoryName: 'Jeans',
    gender: 'men',
    fabric: 'Denim',
    fit: 'relaxed',
    hsnCode: '6203',
    basePrice: 279900,
    description:
      'Vintage 90s inspired straight fit jeans with stone-washed fade and copper rivets.',
    tags: ['seed-data', 'denim', 'relaxed', 'low-stock'],
    colorName: 'Faded Blue',
    colorHex: '#4682B4',
    variants: [
      {
        sku: 'SEED-MJ-002-FBL-30',
        size: '30',
        color: 'Faded Blue',
        colorHex: '#4682B4',
        stock: 12,
      },
      {
        sku: 'SEED-MJ-002-FBL-32',
        size: '32',
        color: 'Faded Blue',
        colorHex: '#4682B4',
        stock: 14,
      },
      { sku: 'SEED-MJ-002-FBL-34', size: '34', color: 'Faded Blue', colorHex: '#4682B4', stock: 8 },
      { sku: 'SEED-MJ-002-FBL-36', size: '36', color: 'Faded Blue', colorHex: '#4682B4', stock: 2 }, // Low stock!
    ],
  },
  {
    title: 'बनारसी सिल्क साड़ी', // Hindi title 1!
    categoryName: 'Sarees',
    gender: 'women',
    fabric: 'Silk',
    fit: 'regular',
    hsnCode: '5007',
    basePrice: 599900,
    discountPrice: 499900,
    isFeatured: true,
    featuredRank: 1,
    description: 'पारंपरिक बनारसी कतान सिल्क साड़ी ज़री बूटा और रिच पल्लू के साथ।',
    tags: ['seed-data', 'saree', 'banarasi', 'silk', 'featured'],
    colorName: 'Crimson Red',
    colorHex: '#DC143C',
    variants: [
      {
        sku: 'SEED-WSA-001-RED-FREE',
        size: 'FREE',
        color: 'Crimson Red',
        colorHex: '#DC143C',
        stock: 15,
      },
    ],
  },
  {
    title: 'Kanjivaram Zari Woven Pure Silk Saree',
    categoryName: 'Sarees',
    gender: 'women',
    fabric: 'Silk',
    fit: 'regular',
    hsnCode: '5007',
    basePrice: 899900,
    isFeatured: true,
    featuredRank: 2,
    description:
      'Authentic South Indian Kanjivaram pure silk saree featuring temple borders and pure gold zari motifs.',
    tags: ['seed-data', 'kanjivaram', 'silk', 'bridal', 'featured'],
    colorName: 'Deep Purple',
    colorHex: '#301934',
    variants: [
      {
        sku: 'SEED-WSA-002-PUR-FREE',
        size: 'FREE',
        color: 'Deep Purple',
        colorHex: '#301934',
        stock: 8,
      },
    ],
  },
  {
    title: 'Handblocked Chanderi Cotton Silk Saree',
    categoryName: 'Sarees',
    gender: 'women',
    fabric: 'Silk',
    fit: 'regular',
    hsnCode: '5007',
    basePrice: 349900,
    description:
      'Lightweight Chanderi cotton-silk saree embellished with traditional Bagru handblock floral prints.',
    tags: ['seed-data', 'chanderi', 'handblock', 'saree'],
    colorName: 'Mustard Yellow',
    colorHex: '#FFDB58',
    variants: [
      {
        sku: 'SEED-WSA-003-YEL-FREE',
        size: 'FREE',
        color: 'Mustard Yellow',
        colorHex: '#FFDB58',
        stock: 20,
      },
    ],
  },
  {
    title: 'खादी कॉटन कुर्ता', // Hindi title 2!
    categoryName: 'Kurtas',
    gender: 'women',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6211',
    basePrice: 189900,
    description: 'हैंडवोवेन खादी कॉटन स्ट्रैट कट कुर्ता जिसमें वुडन बटन्स और साइड पॉकेट्स हैं।',
    tags: ['seed-data', 'khadi', 'kurta', 'cotton'],
    colorName: 'Coral Peach',
    colorHex: '#F88379',
    variants: [
      {
        sku: 'SEED-WKU-001-COR-S',
        size: 'S',
        color: 'Coral Peach',
        colorHex: '#F88379',
        stock: 15,
      },
      {
        sku: 'SEED-WKU-001-COR-M',
        size: 'M',
        color: 'Coral Peach',
        colorHex: '#F88379',
        stock: 25,
      },
      {
        sku: 'SEED-WKU-001-COR-L',
        size: 'L',
        color: 'Coral Peach',
        colorHex: '#F88379',
        stock: 20,
      },
      {
        sku: 'SEED-WKU-001-COR-XL',
        size: 'XL',
        color: 'Coral Peach',
        colorHex: '#F88379',
        stock: 10,
      },
    ],
  },
  {
    title: 'Lucknowi Chikankari Hand Embroidered Georgette Kurta',
    categoryName: 'Kurtas',
    gender: 'women',
    fabric: 'Georgette',
    fit: 'regular',
    hsnCode: '6211',
    basePrice: 299900,
    description:
      'Exquisite Lucknowi Chikankari shadow-work embroidered georgette tunic with matching slip.',
    tags: ['seed-data', 'chikankari', 'georgette', 'ethnic'],
    colorName: 'Mint Green',
    colorHex: '#98FF98',
    variants: [
      { sku: 'SEED-WKU-002-MNT-M', size: 'M', color: 'Mint Green', colorHex: '#98FF98', stock: 18 },
      { sku: 'SEED-WKU-002-MNT-L', size: 'L', color: 'Mint Green', colorHex: '#98FF98', stock: 22 },
      {
        sku: 'SEED-WKU-002-MNT-XL',
        size: 'XL',
        color: 'Mint Green',
        colorHex: '#98FF98',
        stock: 12,
      },
    ],
  },
  {
    title: 'Floral Printed Peplum Cotton Top',
    categoryName: 'Tops',
    gender: 'women',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6206',
    basePrice: 129900,
    description:
      'Flattering peplum silhouette top with ditsy floral print and elasticated smocked waist.',
    tags: ['seed-data', 'tops', 'floral', 'cotton'],
    colorName: 'Blush Pink',
    colorHex: '#FFD1DC',
    variants: [
      { sku: 'SEED-WTO-001-PNK-S', size: 'S', color: 'Blush Pink', colorHex: '#FFD1DC', stock: 15 },
      { sku: 'SEED-WTO-001-PNK-M', size: 'M', color: 'Blush Pink', colorHex: '#FFD1DC', stock: 20 },
      { sku: 'SEED-WTO-001-PNK-L', size: 'L', color: 'Blush Pink', colorHex: '#FFD1DC', stock: 18 },
    ],
  },
  {
    title: 'Schiffli Embroidered Balloon Sleeve Casual Top',
    categoryName: 'Tops',
    gender: 'women',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6206',
    basePrice: 159900,
    description:
      'Pure cotton eyelet Schiffli embroidered summer top featuring playful balloon sleeves.',
    tags: ['seed-data', 'tops', 'schiffli', 'cotton', 'price-override'],
    colorName: 'Pure White',
    colorHex: '#FFFFFF',
    variants: [
      { sku: 'SEED-WTO-002-WHT-S', size: 'S', color: 'Pure White', colorHex: '#FFFFFF', stock: 15 },
      { sku: 'SEED-WTO-002-WHT-M', size: 'M', color: 'Pure White', colorHex: '#FFFFFF', stock: 20 },
      { sku: 'SEED-WTO-002-WHT-L', size: 'L', color: 'Pure White', colorHex: '#FFFFFF', stock: 15 },
      {
        sku: 'SEED-WTO-002-WHT-XL',
        size: 'XL',
        color: 'Pure White',
        colorHex: '#FFFFFF',
        stock: 10,
        priceOverride: { basePrice: 179900, discountPrice: 169900 }, // Variant price override!
      },
    ],
  },
  {
    title: 'Regal Jacquard Silk Festive Kurta Set With Dupatta',
    categoryName: 'Kurta Sets',
    gender: 'men',
    fabric: 'Silk',
    fit: 'tailored',
    hsnCode: '6203',
    basePrice: 499900,
    description:
      'Festive jacquard silk straight kurta paired with matching churidar and woven Banarasi dupatta.',
    tags: ['seed-data', 'kurta-set', 'jacquard', 'festive'],
    colorName: 'Ruby Red',
    colorHex: '#9B111E',
    variants: [
      { sku: 'SEED-EKU-001-RED-S', size: 'S', color: 'Ruby Red', colorHex: '#9B111E', stock: 8 },
      { sku: 'SEED-EKU-001-RED-M', size: 'M', color: 'Ruby Red', colorHex: '#9B111E', stock: 14 },
      { sku: 'SEED-EKU-001-RED-L', size: 'L', color: 'Ruby Red', colorHex: '#9B111E', stock: 16 },
      { sku: 'SEED-EKU-001-RED-XL', size: 'XL', color: 'Ruby Red', colorHex: '#9B111E', stock: 10 },
    ],
  },
  {
    title: 'Premium Handwoven Chanderi Silk Kurta Set With Zari Embroidery And Organza Dupatta', // Long title!
    categoryName: 'Kurta Sets',
    gender: 'women',
    fabric: 'Silk',
    fit: 'regular',
    hsnCode: '6204',
    basePrice: 649900,
    discountPrice: 549900,
    isFeatured: true,
    featuredRank: 3,
    description:
      'Heritage artisan kurta set featuring delicate zari cord work along the placket, trousers, and sheer organza dupatta.',
    tags: ['seed-data', 'kurta-set', 'chanderi', 'featured', 'sale'],
    colorName: 'Champagne Gold',
    colorHex: '#F7E7CE',
    variants: [
      {
        sku: 'SEED-EKU-002-GLD-M',
        size: 'M',
        color: 'Champagne Gold',
        colorHex: '#F7E7CE',
        stock: 12,
      },
      {
        sku: 'SEED-EKU-002-GLD-L',
        size: 'L',
        color: 'Champagne Gold',
        colorHex: '#F7E7CE',
        stock: 15,
      },
      {
        sku: 'SEED-EKU-002-GLD-XL',
        size: 'XL',
        color: 'Champagne Gold',
        colorHex: '#F7E7CE',
        stock: 8,
      },
    ],
  },
  {
    title: 'Tussar Silk Embroidered Pathani Kurta Set',
    categoryName: 'Kurta Sets',
    gender: 'men',
    fabric: 'Silk',
    fit: 'relaxed',
    hsnCode: '6203',
    basePrice: 449900,
    description:
      'Rustic textured Tussar silk Pathani suit with classic collar, shoulder epaulettes, and salwar.',
    tags: ['seed-data', 'pathani', 'tussar', 'ethnic'],
    colorName: 'Charcoal Grey',
    colorHex: '#36454F',
    variants: [
      {
        sku: 'SEED-EKU-003-GRY-M',
        size: 'M',
        color: 'Charcoal Grey',
        colorHex: '#36454F',
        stock: 10,
      },
      {
        sku: 'SEED-EKU-003-GRY-L',
        size: 'L',
        color: 'Charcoal Grey',
        colorHex: '#36454F',
        stock: 15,
      },
      {
        sku: 'SEED-EKU-003-GRY-XL',
        size: 'XL',
        color: 'Charcoal Grey',
        colorHex: '#36454F',
        stock: 12,
      },
    ],
  },
  {
    title: 'Embroidered Royal Raw Silk Wedding Sherwani',
    categoryName: 'Sherwanis',
    gender: 'men',
    fabric: 'Silk',
    fit: 'tailored',
    hsnCode: '6203',
    basePrice: 1499900,
    description:
      'Opulent raw silk wedding sherwani adorned with handcrafted French knots and bullion wire embroidery.',
    tags: ['seed-data', 'sherwani', 'wedding', 'out-of-stock'],
    colorName: 'Cream Ivory',
    colorHex: '#FFFDD0',
    variants: [
      { sku: 'SEED-ESH-001-CRM-M', size: 'M', color: 'Cream Ivory', colorHex: '#FFFDD0', stock: 5 },
      { sku: 'SEED-ESH-001-CRM-L', size: 'L', color: 'Cream Ivory', colorHex: '#FFFDD0', stock: 4 },
      {
        sku: 'SEED-ESH-001-CRM-XL',
        size: 'XL',
        color: 'Cream Ivory',
        colorHex: '#FFFDD0',
        stock: 0,
      }, // Out of stock!
    ],
  },
  {
    title: 'Brocade Woven Achkan Style Designer Sherwani',
    categoryName: 'Sherwanis',
    gender: 'men',
    fabric: 'Silk',
    fit: 'tailored',
    hsnCode: '6203',
    basePrice: 1899900,
    description:
      'Regal Varanasi brocade achkan sherwani with jewel buttons and structured velvet collar.',
    tags: ['seed-data', 'sherwani', 'achkan', 'designer'],
    colorName: 'Midnight Blue',
    colorHex: '#191970',
    variants: [
      {
        sku: 'SEED-ESH-002-BLU-M',
        size: 'M',
        color: 'Midnight Blue',
        colorHex: '#191970',
        stock: 3,
      },
      {
        sku: 'SEED-ESH-002-BLU-L',
        size: 'L',
        color: 'Midnight Blue',
        colorHex: '#191970',
        stock: 4,
      },
      {
        sku: 'SEED-ESH-002-BLU-XL',
        size: 'XL',
        color: 'Midnight Blue',
        colorHex: '#191970',
        stock: 2,
      },
    ],
  },
  {
    title: 'Heavyweight Fleece Boxy Fit Streetwear Hoodie',
    categoryName: 'Hoodies',
    gender: 'unisex',
    fabric: 'Cotton',
    fit: 'oversized',
    hsnCode: '6110',
    basePrice: 249900,
    description:
      '450 GSM ultra-heavyweight combed fleece hoodie with double-layered hood and kangaroo pocket.',
    tags: ['seed-data', 'streetwear', 'hoodie', 'oversized'],
    colorName: 'Pitch Black',
    colorHex: '#000000',
    variants: [
      {
        sku: 'SEED-SHO-001-BLK-S',
        size: 'S',
        color: 'Pitch Black',
        colorHex: '#000000',
        stock: 20,
      },
      {
        sku: 'SEED-SHO-001-BLK-M',
        size: 'M',
        color: 'Pitch Black',
        colorHex: '#000000',
        stock: 30,
      },
      {
        sku: 'SEED-SHO-001-BLK-L',
        size: 'L',
        color: 'Pitch Black',
        colorHex: '#000000',
        stock: 25,
      },
      {
        sku: 'SEED-SHO-001-BLK-XL',
        size: 'XL',
        color: 'Pitch Black',
        colorHex: '#000000',
        stock: 15,
      },
    ],
  },
  {
    title: 'Acid Wash French Terry Drop Shoulder Hoodie',
    categoryName: 'Hoodies',
    gender: 'unisex',
    fabric: 'Cotton',
    fit: 'relaxed',
    hsnCode: '6110',
    basePrice: 269900,
    description:
      'Mineral wash French terry hoodie engineered with dropped shoulders and raw edge ribbing.',
    tags: ['seed-data', 'streetwear', 'acid-wash', 'hoodie'],
    colorName: 'Mineral Grey',
    colorHex: '#8A9A5B',
    variants: [
      {
        sku: 'SEED-SHO-002-GRY-M',
        size: 'M',
        color: 'Mineral Grey',
        colorHex: '#8A9A5B',
        stock: 16,
      },
      {
        sku: 'SEED-SHO-002-GRY-L',
        size: 'L',
        color: 'Mineral Grey',
        colorHex: '#8A9A5B',
        stock: 18,
      },
      {
        sku: 'SEED-SHO-002-GRY-XL',
        size: 'XL',
        color: 'Mineral Grey',
        colorHex: '#8A9A5B',
        stock: 10,
      },
    ],
  },
  {
    title: 'Oversized Heavyweight 240 GSM Graphic Tee',
    categoryName: 'Oversized Tees',
    gender: 'unisex',
    fabric: 'Cotton',
    fit: 'oversized',
    hsnCode: '6109',
    basePrice: 129900,
    description:
      'Boxy streetwear silhouette t-shirt crafted from tight-knit 240 GSM combed cotton.',
    tags: ['seed-data', 'streetwear', 'oversized-tee', 'graphic'],
    colorName: 'Off White',
    colorHex: '#F8F8FF',
    variants: [
      { sku: 'SEED-STE-001-WHT-S', size: 'S', color: 'Off White', colorHex: '#F8F8FF', stock: 25 },
      { sku: 'SEED-STE-001-WHT-M', size: 'M', color: 'Off White', colorHex: '#F8F8FF', stock: 35 },
      { sku: 'SEED-STE-001-WHT-L', size: 'L', color: 'Off White', colorHex: '#F8F8FF', stock: 30 },
      {
        sku: 'SEED-STE-001-WHT-XL',
        size: 'XL',
        color: 'Off White',
        colorHex: '#F8F8FF',
        stock: 15,
      },
    ],
  },
  {
    title: 'Acid Washed Anime Art Oversized Drop Tee',
    categoryName: 'Oversized Tees',
    gender: 'unisex',
    fabric: 'Cotton',
    fit: 'oversized',
    hsnCode: '6109',
    basePrice: 139900,
    description:
      'Custom pigment dyed oversized tee featuring original cyberpunk neo-Tokyo back graphic.',
    tags: ['seed-data', 'streetwear', 'anime', 'oversized-tee'],
    colorName: 'Washed Burgundy',
    colorHex: '#58111A',
    variants: [
      {
        sku: 'SEED-STE-002-BUR-M',
        size: 'M',
        color: 'Washed Burgundy',
        colorHex: '#58111A',
        stock: 20,
      },
      {
        sku: 'SEED-STE-002-BUR-L',
        size: 'L',
        color: 'Washed Burgundy',
        colorHex: '#58111A',
        stock: 25,
      },
      {
        sku: 'SEED-STE-002-BUR-XL',
        size: 'XL',
        color: 'Washed Burgundy',
        colorHex: '#58111A',
        stock: 15,
      },
    ],
  },
  {
    title: 'Bandhani Print Festive Cotton Casual Shirt',
    categoryName: 'Shirts',
    gender: 'men',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6205',
    basePrice: 169900,
    description:
      'Festive printed casual shirt inspired by traditional Rajasthani tie-and-dye motifs.',
    tags: ['seed-data', 'bandhani', 'shirt', 'cotton'],
    colorName: 'Saffron Yellow',
    colorHex: '#F4C430',
    variants: [
      {
        sku: 'SEED-MSH-003-YEL-M',
        size: 'M',
        color: 'Saffron Yellow',
        colorHex: '#F4C430',
        stock: 15,
      },
      {
        sku: 'SEED-MSH-003-YEL-L',
        size: 'L',
        color: 'Saffron Yellow',
        colorHex: '#F4C430',
        stock: 20,
      },
      {
        sku: 'SEED-MSH-003-YEL-XL',
        size: 'XL',
        color: 'Saffron Yellow',
        colorHex: '#F4C430',
        stock: 12,
      },
    ],
  },
  {
    title: 'Bandhani Georgette Traditional Gota Patti Saree',
    categoryName: 'Sarees',
    gender: 'women',
    fabric: 'Georgette',
    fit: 'regular',
    hsnCode: '5007',
    basePrice: 429900,
    description:
      'Vibrant Rajasthani bandhani georgette saree finished with delicate hand-done Gota Patti work.',
    tags: ['seed-data', 'bandhani', 'saree', 'gota-patti'],
    colorName: 'Rani Pink',
    colorHex: '#E0115F',
    variants: [
      {
        sku: 'SEED-WSA-004-PNK-FREE',
        size: 'FREE',
        color: 'Rani Pink',
        colorHex: '#E0115F',
        stock: 14,
      },
    ],
  },
  {
    title: 'Angrakha Style Embroidered Festive Kurta Set',
    categoryName: 'Kurta Sets',
    gender: 'women',
    fabric: 'Cotton',
    fit: 'regular',
    hsnCode: '6204',
    basePrice: 519900,
    description:
      'Classic Mughal crossover Angrakha tunic embellished with mirror embroidery and flared sharara.',
    tags: ['seed-data', 'angrakha', 'kurta-set', 'festive'],
    colorName: 'Pista Green',
    colorHex: '#93C572',
    variants: [
      {
        sku: 'SEED-EKU-004-GRN-S',
        size: 'S',
        color: 'Pista Green',
        colorHex: '#93C572',
        stock: 10,
      },
      {
        sku: 'SEED-EKU-004-GRN-M',
        size: 'M',
        color: 'Pista Green',
        colorHex: '#93C572',
        stock: 15,
      },
      {
        sku: 'SEED-EKU-004-GRN-L',
        size: 'L',
        color: 'Pista Green',
        colorHex: '#93C572',
        stock: 12,
      },
      {
        sku: 'SEED-EKU-004-GRN-XL',
        size: 'XL',
        color: 'Pista Green',
        colorHex: '#93C572',
        stock: 8,
      },
    ],
  },
];

export const generatePlaceholderImageBuffer = async (title, colorHex = '#2C3E50') => {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg = `
  <svg width="900" height="1200" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" style="stop-color:${colorHex};stop-opacity:1" />
        <stop offset="100%" style="stop-color:#1A202C;stop-opacity:1" />
      </linearGradient>
    </defs>
    <rect width="900" height="1200" fill="url(#grad)" />
    <rect x="60" y="60" width="780" height="1080" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-opacity="0.3" rx="16" />
    <text x="450" y="550" font-family="Arial, sans-serif" font-size="44" font-weight="bold" fill="#FFFFFF" text-anchor="middle" letter-spacing="1">
      GIRI VASTRALAYA
    </text>
    <text x="450" y="620" font-family="Arial, sans-serif" font-size="28" fill="#E2E8F0" text-anchor="middle">
      ${safeTitle.length > 28 ? safeTitle.substring(0, 26) + '...' : safeTitle}
    </text>
  </svg>
  `;

  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
};

export const seedAdminUser = async () => {
  const adminSeedEmail = process.env.ADMIN_SEED_EMAIL?.trim();
  let adminUser = null;

  if (adminSeedEmail) {
    adminUser = await User.findOne({
      email: adminSeedEmail.toLowerCase(),
      isDeleted: false,
    }).lean();
  }

  if (!adminUser) {
    adminUser = await User.findOne({ role: 'admin', isDeleted: false }).lean();
  }

  if (!adminUser) {
    throw new Error(
      'No active admin user found in database. Please run npm run seed:admin first to create an admin user.',
    );
  }

  return adminUser;
};

export const seedProducts = async ({
  isConfirmed = false,
  createProductFn = createProduct,
} = {}) => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed script in production environment!');
  }

  const rawArgs = process.argv.slice(2);
  console.log(
    `[seed-products] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📦 CATALOG SEED SCRIPT (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  if (!isConfirmed) {
    console.log('⚠️  DRY RUN ONLY. No data will be written to MongoDB or AWS S3.');
    console.log(
      'ℹ️  To execute changes, pass the --confirm flag: npm run seed:products -- --confirm\n',
    );
  }

  // 1. Fetch categories map
  const categories = await Category.find({ isDeleted: false }).lean();
  const categoryMap = new Map();
  for (const cat of categories) {
    categoryMap.set(cat.name, cat);
  }

  // 2. Look up existing admin user (never creates or uses password)
  const adminUser = await seedAdminUser();

  const plannedActions = [];
  let index = 1;

  for (const item of SEED_PRODUCTS) {
    const category = categoryMap.get(item.categoryName);
    if (!category) {
      console.warn(
        `⚠️  Leaf category '${item.categoryName}' not found in database! Please run 'npm run seed:categories' first.`,
      );
      continue;
    }

    // Deterministic UUID for seed image: pad index to 12 hex digits
    const paddedIndex = String(index).padStart(12, '0');
    const deterministicId = `00000000-0000-0000-0000-${paddedIndex}`;
    const expectedLargeKey = `products/prod-img-${deterministicId}-large.webp`;

    plannedActions.push({
      index,
      title: item.title,
      categoryName: item.categoryName,
      categoryId: category._id,
      basePricePaise: item.basePrice,
      discountPricePaise: item.discountPrice || null,
      variantsCount: item.variants.length,
      imageKey: expectedLargeKey,
      deterministicId,
      item,
    });
    index += 1;
  }

  console.log(`📋 Total products planned: ${plannedActions.length}`);
  for (const p of plannedActions) {
    console.log(
      `   [${p.index}/${plannedActions.length}] ${p.title} | ${p.categoryName} | Base: ₹${(p.basePricePaise / 100).toFixed(2)} | Variants: ${p.variantsCount}`,
    );
  }

  if (!isConfirmed) {
    console.log('\n✅ Dry run simulation complete. Exiting without modifications.');
    return { dryRun: true, count: plannedActions.length };
  }

  console.log('\n🚀 Executing seed writes to S3 and MongoDB...');
  let createdCount = 0;

  for (const p of plannedActions) {
    // 1. Process and upload deterministic placeholder image through real image-processing-service
    const existingImage = await ProcessedImage.findOne({ key: p.imageKey });
    if (!existingImage) {
      const buffer = await generatePlaceholderImageBuffer(p.title, p.item.colorHex);
      await processDirectImageUpload({
        buffer,
        profileName: 'product',
        userId: adminUser._id,
        skipConcurrencyGate: true,
        customId: p.deterministicId,
      });
      console.log(`   📸 Created S3 WebP image variants for: ${p.title}`);
    }

    // 2. Check if product already exists by SKU
    const primarySku = p.item.variants[0].sku;
    const existingProduct = await Product.findOne({ 'variants.sku': primarySku, isDeleted: false });

    if (!existingProduct) {
      await createProductFn({
        title: p.title,
        category: p.categoryId,
        gender: p.item.gender,
        fabric: p.item.fabric,
        fit: p.item.fit,
        hsnCode: p.item.hsnCode,
        basePrice: p.basePricePaise,
        discountPrice: p.discountPricePaise,
        description: p.item.description,
        tags: p.item.tags,
        imageKeys: [p.imageKey],
        variants: p.item.variants.map((v) => ({
          ...v,
          colorKey: v.color ? v.color.trim().toLowerCase() : undefined,
        })),
        isFeatured: p.item.isFeatured ?? false,
        featuredRank: p.item.featuredRank ?? null,
        adminId: adminUser._id,
      });
      createdCount += 1;
      console.log(`   ✅ Created product: ${p.title} (${primarySku})`);
    } else {
      console.log(`   ℹ️  Product already exists: ${p.title}`);
    }
  }

  console.log(`\n🎉 Seed execution finished: ${createdCount} products created.`);
  logger.info(`Product seed execution finished: ${createdCount} created.`);
  return { dryRun: false, createdCount };
};

export const cleanSeedProducts = async ({ isConfirmed = false } = {}) => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run clean seed script in production environment!');
  }

  const rawArgs = process.argv.slice(2);
  console.log(
    `[seed-products:clean] Raw CLI args: ${JSON.stringify(rawArgs)} | Mode: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'}`,
  );
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`🧹 CLEAN SEED PRODUCTS SCRIPT (MODE: ${isConfirmed ? 'EXECUTE' : 'DRY RUN'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const seedProducts = await Product.find({
    'variants.sku': { $regex: '^SEED-' },
  });

  // Strict safety check: refuse if any product has non-seed SKUs
  for (const prod of seedProducts) {
    const hasNonSeedSku = (prod.variants || []).some((v) => !v.sku || !v.sku.startsWith('SEED-'));
    if (hasNonSeedSku) {
      throw new Error(
        `Refusing cleanup: product ${prod._id} (${prod.title}) contains non-seed SKU!`,
      );
    }
  }

  console.log(`🔍 Found ${seedProducts.length} seed products marked for cleanup.`);

  if (!isConfirmed) {
    console.log('⚠️  DRY RUN ONLY. Pass --confirm to delete these products and their S3 images.');
    return { dryRun: true, count: seedProducts.length };
  }

  let deletedImagesCount = 0;
  let deletedProductsCount = 0;

  for (const prod of seedProducts) {
    // 1. Collect and delete S3 objects and ProcessedImage documents
    for (const key of prod.imageKeys || []) {
      const imgDoc = await ProcessedImage.findOne({ key });
      if (imgDoc && imgDoc.variants) {
        const variantKeys = Object.values(
          imgDoc.variants instanceof Map ? Object.fromEntries(imgDoc.variants) : imgDoc.variants,
        );
        for (const vk of variantKeys) {
          await deleteObject({ key: vk, isPrivate: false }).catch(() => {});
          deletedImagesCount += 1;
        }
      }
      await ProcessedImage.deleteOne({ key }).catch(() => {});
    }

    // 2. Delete inventory logs for this seed product using collection-level delete.
    // Bypassing the Mongoose schema append-only guard via direct native MongoDB collection.deleteMany()
    // is explicitly permitted here solely for development/test environment reset of synthetic seed data.
    // Production execution is strictly rejected at the top of this function.
    const seedSkus = (prod.variants || []).map((v) => v.sku);
    await InventoryLog.collection
      .deleteMany({
        product: prod._id,
        sku: { $in: seedSkus },
      })
      .catch(() => {});

    // 3. Delete seed product document
    await Product.deleteOne({ _id: prod._id });
    deletedProductsCount += 1;
  }

  console.log(
    `✅ Cleanup complete: ${deletedProductsCount} products and associated S3 images removed.`,
  );
  logger.info(`Clean seed products finished: ${deletedProductsCount} products removed.`);
  return { dryRun: false, deletedProductsCount, deletedImagesCount };
};

const run = async () => {
  const args = process.argv.slice(2);
  const isConfirmed = args.includes('--confirm');
  const isClean = args.includes('--clean');
  const modeLabel = isClean
    ? isConfirmed
      ? 'CLEAN (EXECUTE)'
      : 'CLEAN (DRY RUN)'
    : isConfirmed
      ? 'SEED (EXECUTE)'
      : 'SEED (DRY RUN)';

  console.log(`[seed-products] Raw CLI args: ${JSON.stringify(args)} | Mode: ${modeLabel}`);

  try {
    await connectDatabase();
    if (isClean) {
      await cleanSeedProducts({ isConfirmed });
    } else {
      await seedProducts({ isConfirmed });
    }
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error('❌ Seed script error:', error.message);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
