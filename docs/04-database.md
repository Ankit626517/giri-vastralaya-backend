# 04. Database

MongoDB with Mongoose. All collections have created and updated timestamps. Core collections support soft delete.

## Global Rules

- Money fields are integers in paise.
- Add indexes for every field used in filters, sorting, lookups, and unique constraints.
- Soft delete (a deleted flag and deleted time) for users, products, categories, coupons, banners.
- Order and return records keep **snapshots**, not live references only.
- Never store raw payment card data. Store Razorpay IDs and status only.
- Uploaded files are stored as S3 keys, not full public URLs. URLs are built when responding.

## Collections

| Collection | Purpose | Key fields and notes |
|---|---|---|
| users | Accounts | name, email (unique), phone, password hash, role, avatar key, addresses, body measurements (height, weight, body type, fit preference), email verified flag, blocked flag, login attempt and lock info |
| sessions (or token records) | Refresh tokens and devices | user, token hash, device info, expiry, revoked flag (used for multi-device logout) |
| categories | Category tree | name, slug (unique), parent, image key, active flag, sort order |
| brands | Optional brands | name, slug, logo key |
| products | Product catalog | title, slug (unique), description, category, brand, gender, fabric, fit, tags, image keys (thumb, medium, large), base price, discount price, size chart (per size: chest, waist, length), HSN code, GST percent, ratings summary, active flag |
| variants (inside product) | Sellable units | color, size, SKU (unique), stock, price override (optional). Stock lives here |
| inventory_logs | Stock history | product, variant SKU, change amount, reason (sale, return, cancel, manual, correction), reference (order or admin), actor, before and after |
| carts | Shopping cart | user, items (product, variant SKU, quantity). No stored prices; price is live |
| wishlists | Saved products | user, product list |
| coupons | Discounts | code (unique), type (percent or flat), value, minimum order, maximum discount, expiry, total usage limit, per-user limit, used count, active flag |
| coupon_usages | Who used what | coupon, user, order |
| orders | Purchases | order number, user, items snapshot (title, image, variant, quantity, unit price paise), address snapshot, price breakdown (subtotal, discount, coupon, shipping, tax, total), payment method, payment status, order status, status timeline, idempotency key, invoice number |
| payments | Razorpay records | order, Razorpay order ID, payment ID, signature verified flag, status, amount, method, raw webhook event IDs processed |
| returns | Return and exchange requests | order, item, reason, photo keys (private), type (return or exchange), refund method, bank or UPI details for COD refunds, status, timeline |
| reviews | Ratings | user, product, order, rating, comment, photo keys, fit feedback (true to size, small, large), reviewer height and weight, hidden flag |
| banners | Home banners | image key, link, position, active flag, sort order |
| settings | Store Settings (single document) | free shipping limit, shipping charge, GST defaults, return window, COD limit, store name, store GSTIN, invoice prefix |
| admin_roles | RBAC | role name, permission list |
| audit_logs | Admin action history | actor, action, entity, entity ID, before and after summary |
| tickets | Support queries | user or email, subject, message, status |
| newsletter | Subscribers | email, subscribed flag |
| tryon_jobs | Virtual try-on (Phase B-7) | user, product, status, input photo key (private), result key (private), expiry |
| processed_images | Verified uploaded image metadata | key (unique), width, height, format ('webp'). Single source of truth for valid product and category image keys |

## Important Design Choices

1. **Variants inside the product document.** Each variant has its own stock, so stock updates target a single variant using an atomic conditional update.
2. **Snapshots in orders.** If a product price or title changes later, old orders must not change.
3. **Idempotency keys** on orders and on payment events so duplicates are ignored safely.
4. **Soft delete** keeps old orders and reviews valid.
5. **Settings as data, not code.** Shipping, tax, return window, and limits are editable by admin.

## Index Checklist (Create As The Module Is Built)

- users: email unique, role
- products: slug unique, category, gender, price, active, created time, text index on title and tags and description
- variants: SKU unique
- carts: user unique
- orders: user plus created time, order number unique, status, idempotency key unique
- payments: Razorpay order ID, payment ID unique
- coupons: code unique
- reviews: product plus created time, user plus product unique per order
- inventory_logs: SKU plus created time
- audit_logs: entity plus created time
- processed_images: key unique

## Seed Data

- One super admin account (credentials come from env, never committed)
- 20 to 30 realistic dummy products with variants and images
- Default Store Settings document
- Default admin roles (super admin, manager, support)
