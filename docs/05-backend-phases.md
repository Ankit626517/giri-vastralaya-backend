# 05. Backend Phases (Step By Step)

Work phase by phase, step by step, in the order written. Do not start a phase until the previous phase's **Done When** is true and the owner confirms.
Each phase lists: Goal, Why this order, Tech used, Steps, Rules, Done When, What the frontend gets.
Every step also follows `AGENTS.md`.

---

## Phase B-0: Accounts and Pre-setup

**Goal:** All external accounts and keys ready before code.
**Why first:** Avoids getting blocked mid-build.
**Owner does most of this. The agent prepares the checklist and `.env.example`.**

Steps:
1. Repo with branches `main` and `dev`, `.gitignore` covering env files and dependencies
2. MongoDB Atlas free cluster, database user, access rules
3. AWS account with a billing alert enabled on day one
4. S3 bucket(s), IAM user with least privilege (only the actions needed on those buckets), CloudFront distribution in front of the public bucket
5. Razorpay account with test keys
6. Google Cloud project with OAuth credentials (for Google login)
7. Gemini API key (needed in Phase B-7)
8. Email provider (Gmail app password or Resend)
9. `.env.example` listing every variable name (no values)

Done When: all keys exist in the owner's local `.env`, none committed to git.

---

## Phase B-1: Foundation, Auth, Storage Setup

**Goal:** A secure server skeleton, login system, and S3 base.
**Why now:** Every other module depends on users and roles.
**Tech:** Express, Mongoose, Zod, JWT, bcrypt, Nodemailer, security middleware, morgan, winston, S3, CloudFront.

Steps:
1. Express app with the folder structure from `docs/03` and a health check route
2. MongoDB connection (server must not start if the database fails to connect)
3. Global error handler, shared error class, async wrapper
4. Security middleware: helmet, CORS whitelist, rate limiting, input sanitizing, parameter pollution protection
5. Logging: request logs and error logs to files
6. Generic validation middleware using Zod schemas
7. User model (see `docs/04`)
8. Register API (duplicate email check, password hashing)
9. Login API (access token short-lived, refresh token in httpOnly cookie)
10. Refresh API and Logout API (revoke refresh token)
11. `protect` middleware (verify token, attach user)
12. `authorize` middleware (role check)
13. Forgot password and Reset password (time-limited token by email)
14. Get and update profile; change password
15. Google login (verify Google token, create or log in user)
16. Email service with templates: welcome, verify email, reset password
17. S3 service: create presigned upload URL, presigned read URL, delete object
18. Seed script for the first admin user (credentials from env)
19. Email verification: verification link after register; unverified users cannot place orders or review
20. Account lockout after repeated failed logins
21. Multi-device logout: list active sessions and revoke them
22. Request ID on every request
23. Graceful shutdown

Rules:
- Passwords never appear in responses or logs
- Login and forgot-password routes have stricter rate limits
- Blocked users cannot log in
- Wrong email and wrong password return the same message

Done When: register, verify email, login, refresh, logout, reset password, Google login, protected route, admin-only route all pass; a test file uploads to S3 through a presigned URL.
Frontend gets: login, signup, forgot password pages.

---

## Phase B-2: Catalog

**Goal:** Complete product system with search and filters.
**Why now:** Cart and orders are built on products.
**Tech:** Mongoose, multer, S3, `sharp`, MongoDB text index.

Steps:
1. Category model and CRUD (parent and child, slug, image)
2. Product model (basic info, gender, fabric, fit, tags, active flag, size chart, ratings summary)
3. Variants: color, size, SKU, stock, optional price override
4. All amounts as integer paise (price, discount price, variant price)
5. HSN code and GST percent fields on product
6. Direct multipart image upload flow: single-file upload via multer in memory, sharp generates WebP variants (thumb, medium, large for product; square thumb and medium for category; square avatar for users) directly to S3, records dimensions in `processed_images` as the single source of truth
7. Admin APIs: create, update, soft delete, active toggle
8. Public list API with filters (category, size, color, price range, gender, rating), sorting, pagination
9. Text search and indexes
10. Product detail by slug (variants, size chart, ratings)
11. Related products API
12. Home data APIs: trending, new arrivals, by category
13. Inventory log model design (used in B-4)
14. Soft delete and index review for every collection created so far
15. Seed script with 20 to 30 dummy products

Rules:
- Never hard delete a product
- Slugs unique and URL friendly
- Upload type (jpg, png, webp) and size (max 5 MB) are enforced via early Content-Length check, multer caps, and sharp magic byte inspection
- Public APIs return only active, non-deleted products

Done When: filter, sort, search, and pagination work together; images load through CloudFront.
Frontend gets: home, product listing, product detail.

---

## Phase B-3: Shopping (Cart, Wishlist, Address, Coupons, Settings, Shipping)

**Goal:** Shopping flow up to checkout.
**Why now:** Orders need correct cart and price logic.

Steps:
1. Cart model; add item at variant level
2. Stock check on every add and update
3. Update quantity, remove item, clear cart
4. Cart read API returning live prices and availability per item
5. Guest cart merge on login
6. Wishlist add, remove, list
7. Address CRUD, default address, pincode validation
8. Coupon model and admin CRUD (C3.4: name, description, unique normalized code, mandatory UTC `startsAt`/`expiresAt` with IST `+05:30` display, dynamic lifecycle status, usage limits, safe search/filter/sort, soft delete)
9. Apply/validate coupon API (C3.4: `POST /api/v1/coupons/validate` using authoritative server-side cart subtotal, minimum order, maximum discount, `startsAt <= now < expiresAt`, usage limit, per-user limit; read-only preview without consuming usage)
10. Store Settings collection and admin/public APIs (C3.5: singleton `store_settings` with `general`, `order`, `shipping`, `payment`, `returnPolicy`, `tax`, `availability`, `socialLinks`, optimistic concurrency `version`, safe read-only defaults, allowlisted `GET /api/v1/store/settings`, and reusable domain getters)
11. Shipping charge calculation based on settings (C3.6: `ShippingZone`, `ShippingRate` flat & weight-based formulas, coupon-adjusted free shipping threshold, and `POST /api/v1/shipping/quote` preview)
12. Pincode serviceability API and estimated delivery date (C3.6: `ShippingPincode`, bulk CSV import with dry-run, blocked pincode override, `GET /api/v1/shipping/serviceability/:pincode` with delivery methods, min/max delivery days, and effective COD availability)
13. Price calculation service: subtotal, discount, coupon, shipping, tax, final total, with GST inclusive or exclusive decision and tax breakup (C3.7: `price-calculation-service.js` + `POST /api/v1/checkout/preview` using single cart snapshot, integer paise arithmetic, largest-remainder line coupon allocation, discounted-subtotal order limits, payment method surcharge, and inclusive/exclusive tax readiness checks)

Rules:
- Server calculates every price; never trust the client
- Cart stores no prices, only product, variant, quantity
- Coupon is only validated here; marked used only when the order is confirmed

Done When: out-of-stock items cannot be added, quantity cannot exceed stock, coupon rules apply correctly, totals are right. (Phase B-3 C3.1–C3.7 complete; awaiting owner confirmation before Phase B-4.)
Frontend gets: cart, wishlist, address book, coupon box.

---

## Phase B-4: Orders and Payments

**Goal:** From cart to paid order.
**Why now:** The most sensitive part; needs solid cart and price logic first.
**Tech:** Razorpay, MongoDB transactions, PDF generation.

Steps:
1. Order model with snapshots, price breakdown, statuses, timeline (C4.1: `Order` & `Counter` models, `GV-YYYYMMDD-NNNNNN` IST atomic counter, immutable purchase/address/policy/pricing snapshots, separated order & payment state machines, `statusHistory` audit trail, and pricing snapshot validation utilities — no placement API yet)
2. Create order from cart (C4.2 final validation layer: `validateCheckoutForOrder` + `POST /api/v1/checkout/validate`; C4.4 transactional placement: `POST /api/v1/orders` via `placeOrder` in `order-placement-service.js` executing checkout revalidation, `reserveInventoryForOrder`, `reserveCouponUsage`, IST `generateOrderNumber`, `Order` snapshot persistence in `PENDING_PAYMENT` / `PENDING_COD_CONFIRMATION`, and `OrderIdempotency` inside one sequential MongoDB transaction while preserving the cart until confirmation)
3. Idempotency key on order creation (C4.4 `OrderIdempotency` scoped by `{ user, key }` + canonical `requestHash` returning HTTP 200 on matching replay and `409 ORDER_IDEMPOTENCY_CONFLICT` on payload mismatch)
4. Razorpay: create order API (C4.6: `Payment` model + `razorpay-service.js` + `payment-initiation-service.js` + `POST /api/v1/orders/:id/initiate-payment` using `pricingSnapshot.grandTotal`, partial-unique concurrency lock, idempotent reuse, and `RECONCILIATION_REQUIRED` for ambiguous failures; verification & webhooks deferred to C4.7)
5. Razorpay: verify signature API (C4.7: `POST /api/v1/payments/razorpay/verify` via `payment-verification-service.js` verifying HMAC-SHA256 against stored `razorpayOrderId` + server `fetchRazorpayPayment` amount/currency/capture status -> shared transactional `confirmOnlinePaymentOrder`)
6. Webhook endpoint with signature check and duplicate event protection (C4.7: `POST /api/v1/webhooks/razorpay` mounted before `express.json()` with `express.raw`, `X-Razorpay-Signature` HMAC-SHA256 verification, `PaymentWebhookEvent` `{ provider, eventId }` deduplication, `payment.authorized`/`payment.captured`/`payment.failed`/`order.paid`, late-payment reconciliation, and `reconcilePaymentAttempt`)
7. COD flow (order confirmed, payment status COD pending) — C4.5 `POST /api/v1/orders/:id/confirm-cod` (`cod-confirmation-service.js`) transitions `PENDING_COD_CONFIRMATION -> CONFIRMED` with `paymentStatus: PENDING` inside one transaction, committing inventory & coupon reservations, removing only purchased cart quantities (`consumePurchasedCartItems`), and sending non-blocking `sendOrderConfirmationEmail` post-commit
8. Stock reduction inside a transaction using atomic conditional decrement, only after payment success or COD confirmation (C4.3: `InventoryReservation` model + `inventory-reservation-service.js` providing `reserveInventoryForOrder`, `commitInventoryReservation`, `releaseInventoryReservation`, and `releaseExpiredReservations` with caller/self-managed MongoDB transactions, idempotency keys, and deterministic variant ordering)
9. Inventory log entry for every stock change (C4.3 extended `INVENTORY_LOG_REASONS` with `'reservation'` and `'release'` via `applyProductVariantStockUpdate`)
10. Order status flow: placed, confirmed, packed, shipped, out for delivery, delivered (admin updates, timeline records each change; statuses only move forward)
11. My orders list and order detail
12. Cancel order (rules: not after shipped) and restore stock
13. Return and exchange request: reason, private photos, refund method; return policy rules (window, eligible items, exchange stock handling)
14. COD refund details (bank or UPI) and refund tracking
15. Refund API for admin through Razorpay
16. Order emails: confirmation, shipped, delivered
17. GST invoice PDF: GSTIN, HSN, tax breakup, invoice number series
18. Pending-payment orders expire automatically (simple scheduled check until Phase B-6 queue exists)
19. Automated tests for: order creation, payment verification, webhook duplicates, stock atomicity, cancel

Rules:
- Browser "payment success" is never trusted; verification and webhook decide
- Orders keep snapshots
- Status never goes backward
- No overselling under any concurrent requests

Done When: test mode covers payment success, failure, COD, cancel, return, refund, duplicate webhook, and simultaneous last-item purchase.
Frontend gets: checkout, payment, order success, my orders, tracking.

---

## Phase B-5: Reviews and Admin APIs

**Goal:** Social proof and everything the admin panel needs.

Steps:
1. Review model (rating, comment, photos, fit feedback, reviewer height and weight)
2. Create review (only for delivered orders; one review per product per order)
3. Ratings aggregate update and rating breakdown API
4. Admin dashboard stats (revenue, orders, users, top products) using aggregation
5. Sales chart data (daily, weekly, monthly)
6. Admin orders list with filters (status, date, payment)
7. Customers list, block and unblock
8. Banner CRUD
9. Low stock alerts API
10. Review moderation (hide, delete)
11. Admin roles (RBAC): super admin, manager, support, each with permissions
12. Audit log for price, stock, order status, and refund changes

Rules:
- Every admin route checks role and permission
- Aggregations have supporting indexes

Done When: the admin panel can run the store using only these APIs.
Frontend gets: reviews section, full admin panel.

---

## Phase B-6: Redis, Queue, Docs, Tests, Extras

**Goal:** Faster, more stable, better documented backend.
**Why now:** First make it work, then make it fast.
**Tech:** Redis, BullMQ, Swagger, Jest, Supertest.

Steps:
1. Redis connection
2. Cache: home data, categories, trending, product lists (define keys and expiry)
3. Cache invalidation when products or categories change
4. Move rate limit counters to Redis
5. Refresh token blacklist in Redis
6. BullMQ setup and an email worker (emails go through the queue)
7. Scheduled jobs: auto-cancel pending orders, wishlist price-drop alerts
8. Swagger docs for every endpoint
9. Complete test coverage for critical flows (auth, cart, price, order, payment webhook)
10. Slow query review and index tuning
11. Support ticket API
12. Newsletter subscribe and unsubscribe
13. Abandoned cart email job
14. Search autocomplete and recent searches
15. Recently viewed and product view tracking
16. Bulk product upload via CSV (admin)
17. Reconciliation job comparing Razorpay payments with orders
18. Orphan S3 file cleanup job
19. Notification preferences

Rules:
- Cache only public, rarely changing data; never user-specific or payment data
- Failed jobs retry, then log

Done When: cached endpoints are fast, emails go through the queue, tests pass, Swagger covers all routes.

---

## Phase B-7: USP (Size Recommendation and Virtual Try-On)

**Goal:** The features that make the store unique.
**Tech:** Rule-based engine, Gemini API, BullMQ, private S3 with lifecycle rules.

Steps:
1. User measurements save and update API
2. Final size chart structure on every product
3. Size recommendation service and API (user measurements against size chart, closest size with confidence)
4. Improve suggestions using fit feedback from reviews
5. Try-on: private upload URL and file validation
6. Try-on job model and queue worker
7. Gemini API integration (key only on the backend)
8. Per-user daily limit and result caching (same photo and product is not regenerated)
9. Auto-delete of user photos and results (lifecycle rule plus job)
10. Complete the Look and AI stylist (optional)

Rules:
- Try-on requires login and has a daily limit (each generation costs money)
- User photo consent is recorded; photos are deleted after use
- Check the official Gemini docs for current model names and pricing before building

Done When: size suggestion and try-on work end to end with limits and auto-delete.

---

## Phase B-8: Deploy and DevOps

Steps:
1. Dockerfile for the server
2. Production environment variables and CORS for live domains
3. Deploy to the chosen host with a health check
4. Atlas production settings and backups
5. Razorpay live keys and webhook URL
6. CI pipeline: lint, test, deploy
7. Sentry error tracking
8. Uptime monitoring and log access
9. Staging environment (separate database, Razorpay test keys)
10. Data migration scripts
11. Shiprocket integration (only if the owner wants it)
12. Final security review using `docs/07`

Done When: the live API supports the full journey from signup to order without errors.

---

## Phase B-9: Extras and Version 2 (After Launch)

Steps (each only when the owner asks):
1. SMS, WhatsApp, and OTP
2. Courier webhook for automatic tracking updates
3. Account delete and data export
4. SEO helpers: sitemap data and slug redirects
5. Analytics dashboard: conversion, abandoned cart rate, top searches
6. Gift cards, loyalty points, referral program

Done When: the chosen feature runs on live data and its effect is measured.

### Chunk C4.8 — Customer Order History, Order Details & Status Timeline (Read-Only)
- **Endpoints:**
  - `GET /api/v1/orders` (`protect`, `listCustomerOrdersQuerySchema`): Paginated (`page` default `1`, `limit` default `10` max `50`), filtered (`status`, `paymentStatus`, `paymentMethod`, bounded `search` on `orderNumber`, IST `startDate`/`endDate` inclusive-start / exclusive-end), sorted (`newest` / `oldest` with `_id` tie-breaker). Returns compact summary with up to 3 `itemsPreview` items (`ORDER_HISTORY_ITEM_PREVIEW_LIMIT = 3`).
  - `GET /api/v1/orders/:id` (`protect`, `getCustomerOrderRequestSchema`): Returns immutable snapshots (`items`, `pricing`, `coupon`, `shipping`, `shippingAddress`, `policy`), customer-safe `payment` summary (`method`, `status`, `amount`, `currency`, `capturedAmount`, `paidAt`), chronological `timeline`, and read-only `eligibility` (`canConfirmCod`, `canInitiatePayment`, `isReservationExpired`).
  - `GET /api/v1/orders/:id/timeline` (`protect`, `getCustomerOrderRequestSchema`): Returns chronological customer-safe status transitions with `actorId`, `actorType`, and internal `reason` redacted.
- **Pay-08 / Pay-09 Hardening:** Added 5-minute stale `PROCESSING` recovery to `payment-webhook-service.js` and non-overwriting `conflictingPaymentIds` evidence tracking to `payment-model.js` / `online-payment-confirmation-service.js`.
- **Deferred:** Admin order management (C4.9), cancellation, returns, refunds, and live Razorpay test-mode smoke test.

### Chunk C4.9 — Admin Order Management, Order Statistics & Controlled Status Transitions
- **Endpoints (`protect` + `authorize('admin')` on `/api/v1/admin/orders`):**
  - `GET /api/v1/admin/orders`: Paginated (`limit` default `20`, max `100`), filtered (`status`, `paymentStatus`, `paymentMethod`, `customerId`, IST `startDate`/`endDate`), searched (`orderNumber`, `customerSnapshot.{name,email,phone}` with `escapeRegex`), sorted (`newest`/`oldest`).
  - `GET /api/v1/admin/orders/stats`: Registered before `/:id`; bounded `$facet` aggregation returning order counts by `status`, `expiredOrders`, `paymentStatus`, and `paymentMethod` (no revenue totals).
  - `GET /api/v1/admin/orders/:id`: Full operational order details with `customer`, immutable snapshots, `payment` summary (secrets/signatures/raw payloads redacted), and `timeline`.
  - `GET /api/v1/admin/orders/:id/timeline`: Chronological `statusHistory` including `actorType`, `actorId`, and `reason`.
  - `PATCH /api/v1/admin/orders/:id/status`: Strictly scoped to `CONFIRMED -> PROCESSING` (`ADMIN_ALLOWED_STATUS_TRANSITIONS`), requiring `PAID` for online orders and `COMMITTED` `InventoryReservation`, using atomic OCC (`__v`) and idempotent replay when already `PROCESSING`.
- **Deferred:** Dispatch & tracking (C4.10), cancellation, returns, refunds, and live Razorpay test-mode smoke test.

### Chunk C4.10 — Manual Order Dispatch, Shipment Management & Customer Tracking
- **Business Decision (Option A — Manual Shipping):** One embedded `shipment` subdocument per `Order`; manual courier/AWB entry with no external Shiprocket/Delhivery/BlueDart API integration.
- **Endpoints:**
  - `POST /api/v1/admin/orders/:id/dispatch` (`protect` + `authorize('admin')`): Atomically transitions `PROCESSING -> SHIPPED` (requires `PAID` for online, `COMMITTED` `InventoryReservation`, and valid HTTPS `trackingUrl` without credentials, `estimatedDeliveryDate >= current IST date`), sends post-commit best-effort HTML-escaped `sendOrderDispatchedEmail`, and handles identical/conflicting retries idempotently (`409 ORDER_ALREADY_DISPATCHED`).
  - `GET /api/v1/admin/orders/:id/shipment`: Returns operational shipment details and `correctionHistory`.
  - `PATCH /api/v1/admin/orders/:id/shipment`: Corrects `courierName`, `trackingNumber`, `trackingUrl` (nullable), or `estimatedDeliveryDate` (nullable) while `SHIPPED` with required `reason`, preserving `shippedAt`/`shippedBy` and appending bounded `correctionHistory` (`$slice: -20`).
  - `GET /api/v1/orders/:id/tracking`: Customer-owned read-only manual tracking (`shipment: null` when undispatched, `404 ORDER_NOT_FOUND` cross-customer).
- **Deferred:** Invoice generation (C4.11), delivery confirmation, COD collection, cancellation, returns, refunds, and live Razorpay test-mode smoke test.

### Chunk C4.11 — Automatic Invoice Generation, GST Invoice PDF & Secure Downloads
- **Owner Decisions (Option C across all 5 gates):** Configurable GST/non-GST invoices via `StoreSettings.tax`, hybrid rate resolution (`product.gstPercent` override + configurable `apparelRule`), configurable shipping/COD tax (`composite`/`separate`/`exempt`), optional separate `billingAddressId` with canonical Indian state-code place-of-supply, deterministic integer-paise rounding, and automatic invoice generation during `POST /api/v1/admin/orders/:id/dispatch`.
- **Models & Services:** `Invoice` model (`invoices` collection), `invoice-numbering-service.js` (`GV/YY-YY/NNNNNN` IST April–March FY), `tax-calculation-service.js`, `invoice-pdf-service.js` (PDFKit A4, zero remote fetches), `invoice-service.js` (`PENDING -> GENERATING -> READY | FAILED` with worker fencing + 5-min stale lease recovery, private S3 `private/invoices/{fy}/{invoiceId}.pdf`, 5-min presigned download URLs).
- **Endpoints:** `POST /api/v1/admin/orders/:id/invoice/generate`, `GET /api/v1/admin/orders/:id/invoice`, `GET /api/v1/admin/orders/:id/invoice/download`, `GET /api/v1/orders/:id/invoice`, `GET /api/v1/orders/:id/invoice/download`.
- **Readiness Gate:** Software architecture complete; production invoice activation remains `NO-GO` until `StoreSettings.tax.taxPolicyApproved` is enabled by the owner with accountant-verified statutory rates.
- **Deferred:** Order cancellation (C4.12), delivery confirmation, COD collection, returns/exchanges, credit/debit notes, refunds, and live Razorpay test-mode smoke test.

### Chunk C4.12 — Order Cancellation, Hybrid Inventory Restoration, Refund Obligations & Notification Foundation
- **Owner-Confirmed Decisions (9/9):** Flexible pre-dispatch customer cancellation (Option B), admin cancellation before dispatch (Option A), refund obligations recorded now / executed in C4.14 (Option C), hybrid inventory restoration (Option C), automatic coupon restoration (Option A), mandatory predefined reasons (Option A), full-order cancellation only (Option A), preserve and void unissued invoice preparation (Option A), email + persistent in-app notification foundation (Option B).
- **Models:** `InventoryRestoration` (`inventory_restorations`), `RefundObligation` (`refund_obligations`), `Notification` (`notifications`). Extended `Order.cancellation`, `CouponUsage` (`REVERSED`), `Invoice` (`VOIDED` metadata), `Payment` (`capturedPayments[]`). Total models: 25.
- **Services & Fixes:** `order-cancellation-service.js`, `inventory-restoration-service.js`, `refund-obligation-service.js`, `notification-service.js`, `reverseCouponUsage`, `voidInvoicePreparationInSession`, attempt-specific immutable private S3 invoice keys (INV-01), transactional dispatch (`Order` + `Invoice.issuedAt`, INV-02/INV-05), variant deletion guard for unresolved restorations, late payment capture refund obligations, and post-commit HTML-escaped cancellation emails.
- **Endpoints:** `GET /api/v1/orders/:id/cancellation-eligibility`, `POST /api/v1/orders/:id/cancel`, `GET /api/v1/admin/orders/:id/cancellation`, `POST /api/v1/admin/orders/:id/cancel`, `GET /api/v1/admin/inventory-restorations`, `GET /api/v1/admin/inventory-restorations/:id`, `POST /api/v1/admin/inventory-restorations/:id/resolve`, `GET/PATCH /api/v1/notifications*`, `GET/PATCH /api/v1/admin/notifications*`.
- **Downstream Chunk Dependencies:**
  - **C4.14 (Refunds):** Must consume existing `RefundObligation` records created by C4.12 rather than creating a competing refund accounting system.
  - **C4.15 (Notifications):** Must extend the existing `Notification` model, service, and APIs rather than creating a duplicate notification architecture.
- **Deferred:** Actual Razorpay refund execution (C4.14), returns/exchanges (C4.13), credit/debit notes, partial cancellations, persistent email outbox/retry queues, SMS/WhatsApp/push/WebSocket delivery, and frontend UI components.
