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
| products | Product catalog | title, slug (unique), description, category, brand, gender, fabric, fit, tags, image keys (thumb, medium, large), base price, discount price, size chart (per size: chest, waist, length), optional packed shipping attributes (weightGrams, lengthCm, widthCm, heightCm), HSN code, GST percent, ratings summary, active flag |
| variants (inside product) | Sellable units | color, size, SKU (unique), stock, price override (optional), optional packed shipping attributes (weightGrams, lengthCm, widthCm, heightCm). Stock lives here |
| inventory_logs | Stock history | product, variant SKU, change amount, reason (sale, return, cancel, manual, correction, reservation, release), reference (order or admin), actor, before and after |
| inventory_reservations | Temporary order stock holds | order (unique), user, idempotencyKey (unique), status (ACTIVE, COMMITTED, RELEASED, EXPIRED), items (product, variantId, sku, quantity), expiresAt, committedAt, releasedAt, expiredAt, releaseReason |
| carts | Shopping cart | user, items (product, variant SKU, quantity). No stored prices; price is live |
| wishlists | Saved products | user, product list |
| coupons | Discounts | name, description, code (unique), type (percent or flat), value, minOrderAmount, maxDiscount, startsAt (UTC), expiresAt (UTC), totalUsageLimit (nullable), perUserLimit (nullable), usedCount, reservedCount, isActive, isDeleted, deletedAt, createdBy, updatedBy |
| coupon_usages | Who used what | coupon, user, order (unique per coupon + order), status (RESERVED, REDEEMED, RELEASED, EXPIRED), expiresAt, lifecycle timestamps |
| coupon_user_counters | Concurrency-safe per-user coupon limits | coupon, user (unique `{ coupon, user }`), activeCount |
| orders | Purchases | orderNumber (unique, GV-YYYYMMDD-NNNNNN), user, currency (INR), status (PENDING_PAYMENT/PENDING_COD_CONFIRMATION..DELIVERED/CANCELLED), paymentStatus, paymentMethod (cod/online), reservationExpiresAt, immutable customerSnapshot, shippingAddressSnapshot, billingAddressSnapshot, taxSnapshot, items snapshot, pricingSnapshot, couponSnapshot, shippingSnapshot, policySnapshot, cancellation, shipment (nullable), invoice (nullable summary: invoiceId, invoiceNumber, issuedAt), statusHistory, refundedAmount |
| invoices | Immutable order invoices | order (unique), user, invoiceNumber (unique, GV/YY-YY/NNNNNN), financialYear, documentType (TAX_INVOICE, BILL_OF_SUPPLY, COMMERCIAL_INVOICE), currency (INR), generationStatus (PENDING, GENERATING, READY, FAILED), sellerSnapshot, customerSnapshot, billingAddressSnapshot, shippingAddressSnapshot, itemsSnapshot, pricingSnapshot, taxSnapshot, paymentSnapshot, issuedAt, pdfObjectKey, pdfChecksum, pdfSizeBytes, templateVersion, generationAttempts, workerLockId, generationStartedAt, generationCompletedAt |
| order_idempotencies | Order placement idempotency | user, key (unique `{ user, key }`), requestHash, order (unique), orderNumber |
| counters | Atomic sequences | `_id` (e.g. `order_number:YYYYMMDD` in IST), seq (safe integer) |
| payments | Razorpay records | order, user, provider, attemptId (unique), receipt (unique, <= 40 chars), amount (paise >= 100), currency (INR), initiationStatus (INITIATING, PROVIDER_ORDER_CREATED, FAILED, RECONCILIATION_REQUIRED), providerPaymentStatus, razorpayOrderId, razorpayPaymentId, signatureVerified, reconciliationRequired, reconciliationReason, lastFailedPaymentId, latePaymentId, latePaymentAmount, conflictingPaymentIds, capturedAt, failureCode, failureReason |
| payment_webhook_events | Razorpay webhook deduplication | provider, eventId (unique `{ provider, eventId }`), eventType, razorpayOrderId, razorpayPaymentId, status (PROCESSING, PROCESSED, IGNORED, FAILED), receivedAt, processingStartedAt, processedAt, failureCode, failureReason |
| returns | Return and exchange requests | order, item, reason, photo keys (private), type (return or exchange), refund method, bank or UPI details for COD refunds, status, timeline |
| reviews | Ratings | user, product, order, rating, comment, photo keys, fit feedback (true to size, small, large), reviewer height and weight, hidden flag |
| banners | Home banners | image key, link, position, active flag, sort order |
| store_settings | Store Settings (single document) | singletonKey (unique), general (storeName, description, support contact, businessAddress, currency INR, timezone Asia/Kolkata), order (acceptOrders, min/maxOrderAmount, allowCancellation), shipping (standardShippingCharge, freeShippingEnabled, freeShippingThreshold), payment (codEnabled, onlinePaymentEnabled, codExtraCharge), returnPolicy, tax (legalBusinessName, gstRegistered, gstin, taxPricingMode), availability (maintenanceMode, maintenanceMessage), socialLinks, updatedBy |
| shipping_zones | Delivery zones | name, code (unique), description, countryCode (IN), scope (pincodes, states, national), states, priority, isActive, isDeleted, deletedAt, createdBy, updatedBy |
| shipping_pincodes | Pincode rules | pincode (unique, 6-digit Indian), city, district, state, countryCode (IN), shippingZone, isServiceable, codAvailable, isActive, createdBy, updatedBy |
| shipping_rates | Zone shipping rates | shippingZone, name, code (unique per zone where isDeleted=false), deliveryType (standard, express), calculationType (flat, weight_based), baseCharge, weight step fields, freeShippingEligible, codAvailable, min/maxDeliveryDays, isActive, isDeleted |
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
- orders: `orderNumber` unique, `{ user, createdAt: -1 }`, `{ status, createdAt: -1 }`, `{ paymentStatus, createdAt: -1 }`, `{ status, reservationExpiresAt }`
- order_idempotencies: `{ user, key }` unique, `order` unique
- payments: `attemptId` unique, `receipt` unique, `razorpayOrderId` unique (partial string), `razorpayPaymentId` unique (partial string), `order` unique (partial `INITIATING | PROVIDER_ORDER_CREATED | RECONCILIATION_REQUIRED`), `{ order, createdAt: -1 }`, `{ user, createdAt: -1 }`
- payment_webhook_events: `{ provider, eventId }` unique, `{ status, receivedAt: -1 }`
- coupons: code unique (global including soft-deleted), `{ isDeleted, isActive, startsAt, expiresAt, createdAt }`, `{ isDeleted, startsAt, _id }`, `{ isDeleted, expiresAt, _id }`
- coupon_usages: `{ coupon, user, createdAt }`, `{ coupon, order }` unique, `{ status, expiresAt }`
- coupon_user_counters: `{ coupon, user }` unique
- store_settings: `singletonKey` unique
- shipping_zones: `code` unique, `{ isDeleted, isActive, scope, priority, _id }`, `{ isDeleted, isActive, states, priority }`
- shipping_pincodes: `pincode` unique, `{ shippingZone, isActive, isServiceable }`, `{ state, city }`
- shipping_rates: `{ shippingZone, code }` unique (partial `isDeleted: false`), `{ shippingZone, isDeleted, isActive, deliveryType }`
- reviews: product plus created time, user plus product unique per order
- inventory_logs: SKU plus created time
- inventory_reservations: `order` unique, `idempotencyKey` unique, `{ status, expiresAt }`, `{ user, createdAt: -1 }`
- audit_logs: entity plus created time
- processed_images: key unique
- inventory_restorations (C4.12): `order` unique, `{ status, requestedAt: -1, _id: -1 }`, `{ 'items.variantId', status }`, `{ orderNumber }`
- refund_obligations (C4.12): `dedupKey` unique (`capture:{provider}:{providerPaymentId}:{obligationType}` or `order:{orderId}:payment:{paymentId}:{obligationType}`), `{ order, createdAt: -1 }`, `{ user, createdAt: -1 }`, `{ status, createdAt: -1 }`
- notifications (C4.12): `{ recipientType, recipientId, eventKey }` unique, `{ recipientType, recipientId, createdAt: -1, _id: -1 }`, `{ recipientType, recipientId, readAt, createdAt: -1, _id: -1 }`

## C4.12 Schema Extensions

- `orders.cancellation`: Extended with `reasonCode`, `reasonNote`, `previousStatus`, `source`, `inventoryRestorationId`, `refundObligationId` (retains legacy `reason`, `cancelledBy`, `cancelledByActorType`, `cancelledAt`).
- `coupon_usages`: Extended `status` enum with `REVERSED`; added `reversedAt` and `reversalReason`.
- `invoices`: Extended `generationStatus` enum with `VOIDED`; added `isVoided`, `voidedAt`, `voidedBy`, `voidedByType`, `voidReason`, `voidSource`, `cancellationOrderId`. Invoice numbers, financial years, and snapshots are never deleted or reused.
- `payments`: Added bounded `capturedPayments[]` array preserving distinct verified capture evidence alongside legacy `latePaymentId`, `latePaymentAmount`, and `conflictingPaymentIds`.
- `inventory_restorations`: Durable per-order verification record for committed stock (`PENDING_VERIFICATION | RESTORED | RESOLVED_WITH_ADJUSTMENT`), preserving immutable `committedQuantity` and recording `resellableQuantity`, `nonResellableQuantity`, `dispositionNote`, and append-only `verificationHistory`.
- `refund_obligations`: Durable financial obligation record in integer paise (`PENDING_INITIATION | RECONCILIATION_REQUIRED`). Actual refund execution belongs to C4.14.
- `notifications`: Recipient-scoped persistent in-app notification foundation (`CUSTOMER | ADMIN`) with independent per-admin `readAt` state and no TTL retention auto-delete.

## Seed Data

- One super admin account (credentials come from env, never committed)
- 20 to 30 realistic dummy products with variants and images
- Default Store Settings document
- Default admin roles (super admin, manager, support)
