# 06. End-to-End Flows

Each flow is the required order of events. Implementations must match.

## Auth Token Flow

1. **Login**: Login succeeds; the server issues a short-lived **access token** (returned in JSON data) and a **refresh token** stored in an `httpOnly`, `SameSite=Lax` cookie (hashed server-side in the `sessions` collection).
2. **Access Token Usage**: Client sends the access token in the `Authorization: Bearer <token>` header on each protected API request.
3. **Token Refresh & Rotation**: When the access token expires, the client calls `POST /api/v1/auth/refresh`. The server verifies the token signature and rotates the refresh token atomically:
   - The active `tokenHash` is updated to the newly minted token's hash.
   - The old `tokenHash` is pushed with `rotatedAt` into a capped `tokenHistory` array (retaining up to the last 5 used tokens).
   - The new refresh token is set in the `httpOnly` cookie and a fresh access token is returned (HTTP 200).
4. **Token Reuse & Replay Detection**:
   - If a rotated token from `tokenHistory` is presented within the grace window (`REFRESH_TOKEN_REUSE_GRACE_WINDOW_MS`, default 15s), the server responds with **HTTP 409 `REFRESH_CONCURRENT_RETRY`**. No new tokens are issued, no sessions are revoked, and the refresh cookie is untouched. Frontends coordinate refresh calls across tabs (via Web Locks or `BroadcastChannel`) and retry once on 409.
   - If a rotated token is presented **after the grace window** (indicating token theft or replay), the server immediately **revokes ALL sessions of that user**, clears the refresh token cookie, logs a security alert (never exposing the raw token), and returns **HTTP 401 `TOKEN_REUSE_DETECTED`**.
   - If an unissued, invalid, or expired token is presented, the server returns **HTTP 401 `INVALID_REFRESH_TOKEN`** without touching other sessions or clearing the cookie.
5. **Cookie Clearing Policy**: The refresh cookie is cleared with `Max-Age=0` **only** upon explicit logout (`POST /api/v1/auth/logout`) and on `TOKEN_REUSE_DETECTED`. It is preserved on 409 retries and 401 invalid/unissued tokens.
6. **Session Management & Logout**: Explicit logout revokes the current session and clears the cookie. Users can also view and revoke other active device sessions from the session list.
7. **Brute Force Protection**: Repeated failed logins lock the account temporarily (`LOCKOUT_DURATION_MINUTES`).

## Email Verification Flow

1. Register, server sends a verification link with a time-limited token
2. User opens the link, server marks the email verified
3. Unverified users can browse but cannot place orders or write reviews

## Image Upload Flow (Public Images)

1. Client sends a single image file via `multipart/form-data` to the upload endpoint (`/api/v1/admin/uploads/product-image`, `/api/v1/admin/uploads/category-image`, or `/api/v1/users/me/avatar`).
2. Server enforces concurrency limit (max 2 active processing tasks across the server). If the limit is reached, the server rejects the request with HTTP 429 `PROCESSING_CONCURRENCY_LIMIT` and a `Retry-After: 2` header. Clients (admin panel, web app) must upload one image at a time and retry after the specified delay upon receiving a 429. An early Content-Length header check (<= 5 MB) rejects oversized uploads immediately before reading the stream.
3. Multer buffers the single file in memory with strict caps (fileSize 5 MB, files 1, fieldSize 1024).
4. Server uses `sharp` to verify image magic bytes (strictly allowing JPEG, PNG, WebP; rejecting GIF, TIFF, AVIF, HEIC), limits input pixels to 25M, extracts first frame for animated images, auto-orients and strips EXIF tags, and enforces dimension limits (products min 600px width, categories min 300x300, avatars min 128x128).
5. Sharp generates WebP variants (e.g. large, medium, thumb) and uploads them directly to S3.
6. Server records large/medium image dimensions in `processed_images` collection as the single source of truth (rollback deletes S3 variants if DB save fails).
7. Server responds with the generated server-side keys, dimensions, and CloudFront preview URLs.
8. Product and category create/update endpoints strictly reject any image keys that do not exist in `processed_images`.

## Private File Flow (Returns, Try-On, Invoices)

1. Same as above but the object is stored under a private prefix, never public
2. To show it, the backend creates a short-lived presigned read URL for an authorized user only
3. Try-on files are auto-deleted by lifecycle rule and job

## Price Calculation & Checkout Preview Flow (Chunk C3.7)

`Cart snapshot (live prices) -> mrpTotal -> productDiscount -> merchandiseSubtotal -> couponDiscount (allocated across lines) -> discountedSubtotal (order min/max basis) -> shippingCharge & shippingDiscount -> codCharge -> tax (inclusive 0 / exclusive authoritative check) -> grandTotal`
- All values in integer paise (`Number.isSafeInteger`).
- `POST /api/v1/checkout/preview` resolves `StoreSettings`, customer `Address`, and `Cart` **once** per request and passes the shared snapshot to `validateCouponForCustomer` and `calculateShippingQuote` (zero duplicate cart reads, zero DB writes).
- `taxPricingMode: 'inclusive'` sets `additionalTax: 0`; `'exclusive'` requires `gstRegistered: true`, `gstin`, explicit `gstPercent` on every product, and `shippingCharge === 0 && codCharge === 0` (otherwise `checkoutReady: false, readinessErrors: ['TAX_CONFIGURATION_INCOMPLETE']`).
- Preview is informational only; `POST /api/v1/checkout/preview` returns an additive deterministic SHA-256 `checkoutFingerprint` (canonical sorted lines, address, coupon, shipping, pricing, and policy fields — no timestamps).
- **Final Checkout Validation (`POST /api/v1/checkout/validate`, Chunk C4.2)**: Recomputes fresh authoritative `User`, `StoreSettings`, `Address`, and single `Cart` snapshot, verifies `checkoutReady === true`, and compares `checkoutFingerprint` via `timingSafeEqual`. Any material change returns `409 CHECKOUT_CHANGED` with `errors.updatedPreview`; otherwise prepares a detached `orderContext` for C4.3/C4.4 without creating orders, generating order numbers, reserving stock, or consuming coupons.
- **Inventory Reservation, Commitment & Release (Chunk C4.3)**: `inventory-reservation-service.js` manages `InventoryReservation` holds (`ACTIVE` -> `COMMITTED` | `RELEASED` | `EXPIRED`) inside a single MongoDB transaction (`session` caller-owned or self-managed). `reserveInventoryForOrder` sorts items deterministically by `productId:variantId`, atomically decrements variant stock via `applyProductVariantStockUpdate` (`reason: 'reservation'`), and enforces `idempotencyKey` and `order` uniqueness; `commitInventoryReservation` finalizes `ACTIVE -> COMMITTED` before `expiresAt`; `releaseInventoryReservation` and `releaseExpiredReservations` (skipping order-linked holds) restore stock (`reason: 'release'`) atomically.
- **Transactional Order Placement & Coupon Reservation (Chunk C4.4)**: `POST /api/v1/orders` (`Idempotency-Key` header + strict Zod) calls `placeOrder`: checks `OrderIdempotency` (`{ user, key }`), runs one sequential `session.withTransaction` that revalidates checkout (`validateCheckoutForOrder` with `session`), pre-assigns `orderId`, reserves inventory (`reserveInventoryForOrder`), reserves coupon total (`Coupon.reservedCount`) and per-user (`CouponUserCounter`) capacity (`reserveCouponUsage`), generates IST `orderNumber`, and persists `Order` (`PENDING_PAYMENT` or `PENDING_COD_CONFIRMATION`, `paymentStatus: PENDING`) + `OrderIdempotency` while preserving the cart until confirmation. `expirePendingOrders` coordinates atomic cancellation + inventory & coupon release.

## Coupon Validation Flow (Chunk C3.4)

1. Authenticated customer submits `{ code }` to `POST /api/v1/coupons/validate`.
2. Server normalizes the code (trim + uppercase) and looks up non-deleted coupon in `coupons`.
3. Server derives authoritative lifecycle status using server UTC time (`DELETED -> INACTIVE -> EXPIRED -> SCHEDULED -> USAGE_EXHAUSTED -> ACTIVE`), enforcing `startsAt <= currentTime && currentTime < expiresAt`.
4. Server resolves the user's cart via `getCartWithLivePrices(userId)` (never trusting client subtotal, discount, or product prices) and verifies cart is non-empty and all items/variants are available with sufficient stock.
5. Server checks `cartSubtotal >= minOrderAmount` and `CouponUsage.countDocuments({ coupon, user }) < perUserLimit` (when `perUserLimit !== null`).
6. Server computes integer-paise discount (`floor(cartSubtotal * value / 100)` capped by `maxDiscount` for percent, or `value` for flat, capped at `cartSubtotal`) and returns the validation preview with UTC and IST (`Asia/Kolkata`) timestamps without modifying the cart or creating `coupon_usages` records.

## Store Settings Flow (Chunk C3.5)

1. **Admin Read (`GET /api/v1/admin/store-settings`)**: Protected by `protect` + `authorize('admin')`. Reads the singleton `store_settings` document (`singletonKey: 'default'`). If not yet initialized in DB, returns safe read-only defaults (`isConfigured: false`, `version: 0`, `acceptOrders: false`, `codEnabled: false`, `onlinePaymentEnabled: false`) without writing to DB.
2. **Admin Update (`PATCH /api/v1/admin/store-settings`)**: Requires `version` for optimistic concurrency (`409 STORE_SETTINGS_VERSION_CONFLICT` on stale version). Deep-merges partial updates with existing nested fields, validates the complete merged state (`maxOrderAmount >= minOrderAmount`, `acceptOrders` requires at least one enabled payment method, `freeShippingEnabled` requires `freeShippingThreshold`, `gstRegistered` requires `gstin`), and atomically increments `__v`. Maintenance mode never blocks admin routes.
3. **Public Storefront Read (`GET /api/v1/store/settings`)**: Unauthenticated endpoint returning an explicitly allowlisted storefront projection (excluding `singletonKey`, `version`, `updatedBy`, `tax`, `gstin`, and `businessAddress.line1`/`line2`/`pincode`). Future checkout/shipping/order APIs enforce authoritative settings server-side.

## Shipping Serviceability & Quote Flow (Chunk C3.6)

1. **Zone & Pincode Resolution Precedence**:
   - Check `shipping_pincodes` for the exact 6-digit Indian pincode. If found and `!isActive || !isServiceable`, fail closed (`PINCODE_BLOCKED` — never falls back to state or national zones). If serviceable and active, use its `shippingZone` (or its trusted `pincodeDoc.state` if the assigned zone is inactive).
   - If no `shipping_pincodes` record exists, unverified customer `address.state` is NEVER used to grant state-based serviceability; only an explicit active `national`-scoped zone can match, otherwise fail closed (`PINCODE_NOT_SERVICEABLE`).
2. **Shipping Calculation, Weight Priority & Free Shipping**:
   - `flat`: `baseCharge` paise.
   - `weight_based`: `baseCharge + ceil(max(0, totalWeightGrams - baseWeightGrams) / additionalWeightStepGrams) * additionalWeightCharge`. Packed item weight resolution priority: `variant.weightGrams` → `product.weightGrams` → `PRODUCT_WEIGHT_MISSING` (never assumes 0 weight; flat rates remain functional). Dimensions (`lengthCm`, `widthCm`, `heightCm`) are stored for future logistics integration without volumetric charging.
   - Shipping methods without any valid payment option (`codAvailable === false && onlinePaymentAvailable === false`) or during `maintenanceMode` / `!acceptOrders` are marked ineligible (`NO_PAYMENT_METHOD_AVAILABLE` / `STORE_IN_MAINTENANCE` / `STORE_NOT_ACCEPTING_ORDERS`) and excluded from public checkout-ready methods.
   - Free shipping applies only when `StoreSettings.shipping.freeShippingEnabled === true`, `rate.freeShippingEligible === true`, and `eligibleMerchandiseSubtotal` (live cart subtotal minus validated coupon discount) `>= StoreSettings.shipping.freeShippingThreshold`.
   - Effective COD requires `StoreSettings.order.acceptOrders && StoreSettings.payment.codEnabled && pincode.codAvailable && rate.codAvailable`; free shipping never waives `StoreSettings.payment.codExtraCharge`.

## Order and Payment Flow (Online Payment)

1. User starts checkout; client sends cart, address ID, and an idempotency key
2. Backend validates cart, address, stock, and recalculates the price
3. Backend creates the order with status pending payment (snapshots saved)
4. **Payment Initiation (Chunk C4.6)**: Customer calls `POST /api/v1/orders/:id/initiate-payment` (rate-limited, `protect`, strict empty body). `initiateRazorpayPayment` verifies ownership, `PENDING_PAYMENT` + `PENDING`, unexpired reservations, and `StoreSettings.payment.onlinePaymentEnabled`, atomically acquires an `INITIATING` `Payment` record (partial unique index prevents concurrent duplicates), calls Razorpay `orders.create` outside any MongoDB transaction using immutable `pricingSnapshot.grandTotal` (`>= 100` paise, `INR`, receipt `<= 40` chars, no PII), and records `PROVIDER_ORDER_CREATED` (reused idempotently), `FAILED` (definitive 4xx rejection), or `RECONCILIATION_REQUIRED` (timeout/network/ambiguous/mid-call expiry, blocking unsafe retries). Order remains `PENDING_PAYMENT` / `PENDING` until C4.7 verification/webhook.
5. User pays in the Razorpay checkout
6. **Customer Verification & Webhook Confirmation (Chunk C4.7)**: Client calls `POST /api/v1/payments/razorpay/verify` (`verifyCustomerRazorpayPayment`: constant-time HMAC-SHA256 against stored `razorpayOrderId` + `fetchRazorpayPayment` capture/amount/currency check) and/or Razorpay delivers `POST /api/v1/webhooks/razorpay` (mounted before `express.json()` using `express.raw` + `X-Razorpay-Signature` verification + `PaymentWebhookEvent` `{ provider, eventId }` atomic deduplication)
7. Both flows share `confirmOnlinePaymentOrder` inside **one sequential MongoDB transaction**: verify active reservations, atomically set `Order` `CONFIRMED` + `PAID`, update `Payment` `CAPTURED`, commit `InventoryReservation` & `CouponUsage`, selectively consume purchased cart quantities (`consumePurchasedCartItems`), and mark `PaymentWebhookEvent` `PROCESSED`. Late captured payments on expired/released reservations preserve financial evidence (`reconciliationRequired: true`) without resurrecting cancelled orders
8. Non-blocking confirmation email (`sendOrderConfirmationEmail`) is sent strictly after commit for the winning confirmation path only; failed attempts record `lastFailedPaymentId` without blocking legitimate retries or overwriting `CAPTURED` payments
10. On failure or expiry: order stays unpaid and is auto-cancelled later; no stock was reduced

## COD Flow

1. Same validation as above, plus COD limit and serviceability checks (`POST /api/v1/orders` creates `PENDING_COD_CONFIRMATION` with `paymentStatus: PENDING`, reserving inventory & coupon capacity and preserving the cart)
2. Customer confirms via `POST /api/v1/orders/:id/confirm-cod` (`cod-confirmation-service.js`): inside one MongoDB transaction, atomically transitions `PENDING_COD_CONFIRMATION -> CONFIRMED` (keeping `paymentStatus: PENDING`), commits inventory & coupon reservations, and removes only purchased quantities from the cart (`consumePurchasedCartItems`) while preserving unrelated items and post-placement additions
3. Non-blocking confirmation email (`sendOrderConfirmationEmail`) is sent after transaction commit; duplicate/concurrent requests are idempotent (`200 OK`) and mutually exclusive with expiry/cancellation
4. Payment is marked collected (`PAID`) only when the order is `DELIVERED`

## Order Status Flow

`PENDING_PAYMENT` / `PENDING_COD_CONFIRMATION` `-> CONFIRMED -> PROCESSING -> PACKED -> SHIPPED -> OUT_FOR_DELIVERY -> DELIVERED` (with `CANCELLED` allowed from `PENDING_PAYMENT`, `PENDING_COD_CONFIRMATION`, `CONFIRMED`, `PROCESSING`, `PACKED`; `DELIVERED` and `CANCELLED` are terminal states).
- Online orders start in `PENDING_PAYMENT` / `paymentStatus: PENDING` and confirm only after verified payment + atomic inventory & coupon commitment.
- COD orders start in `PENDING_COD_CONFIRMATION` / `paymentStatus: PENDING` (with inventory & coupon capacity reserved) and transition to `CONFIRMED` via `POST /api/v1/orders/:id/confirm-cod` (committing inventory & coupon reservations and selectively removing purchased cart quantities; `paymentStatus` remains `PENDING` until `DELIVERED`).
- Purchase snapshots (`orderNumber`, `user`, `customerSnapshot`, `shippingAddressSnapshot`, `items`, `pricingSnapshot`, `couponSnapshot`, `shippingSnapshot`, `policySnapshot`) are immutable after creation; `statusHistory` records chronological server-managed transitions.

## Return and Refund Flow

1. User opens a return or exchange request for a delivered item within the return window
2. User gives a reason and uploads photos (private storage)
3. Admin reviews and approves or rejects
4. Pickup and receipt are updated manually
5. Refund through Razorpay for online payments; for COD the user's bank or UPI details are used
6. Exchange adjusts stock for the old and new variant, with inventory log entries
7. Request closes and the user is notified

## Review Flow

1. Only a user with a delivered order for that product can review it
2. One review per product per order
3. Review includes rating, comment, optional photos, fit feedback, and optional height and weight
4. Product rating summary is recalculated
5. Admin can hide or delete inappropriate reviews

## Size Recommendation Flow (Phase B-7)

`User measurements -> compare with the product's size chart -> closest size + confidence -> later adjusted using fit feedback from reviews`

## Virtual Try-On Flow (Phase B-7)

1. Logged-in user uploads a photo to private storage and gives consent
2. Backend checks the daily limit and the result cache
3. A job is queued
4. Worker calls Gemini with the user photo and the product image
5. Result is saved privately and the job status updates
6. Client polls the job status and shows the result
7. Photos and results are deleted after use or by lifecycle rule

## Cache Flow (Phase B-6)

1. Read: check Redis, on a miss read from MongoDB and store with an expiry
2. Write: when a product or category changes, clear the related keys
3. Never cache user-specific, cart, order, or payment data

### Customer Order History & Details Flow (C4.8)
1. **List (`GET /api/v1/orders`):** Authenticated customer requests orders; query is strictly scoped to `{ user: req.user._id }` using `{ user: 1, createdAt: -1 }` index, projection, and `.lean()`.
2. **Details (`GET /api/v1/orders/:id`):** Queries `Order.findOne({ _id: orderId, user: req.user._id }).lean()`. For online orders, reads only `{ providerPaymentStatus, amount, capturedAt }` from `Payment`. Derives read-only `eligibility` without mutating expired orders.
3. **Timeline (`GET /api/v1/orders/:id/timeline`):** Sorts `statusHistory` chronologically and maps statuses to customer-safe descriptions (zero business-data writes).

### Admin Order Management Flow (C4.9)
1. **Listing & Stats (`GET /api/v1/admin/orders`, `/stats`):** Protected by `protect` + `authorize('admin')`. Lists orders across all customers with bounded pagination and IST date filters; `/stats` uses MongoDB `$facet` aggregation for status/payment counts.
2. **Status Transition (`PATCH /api/v1/admin/orders/:id/status`):** Only `CONFIRMED -> PROCESSING` is permitted. Verifies online orders are `PAID`, `InventoryReservation` is `COMMITTED`, and executes atomic `findOneAndUpdate` matching `status: 'CONFIRMED'` and `__v`. Repeated `PROCESSING` requests return `200` idempotently without duplicate history entries.

### Manual Order Dispatch & Customer Tracking Flow (C4.10)
1. **Dispatch (`POST /api/v1/admin/orders/:id/dispatch`):** Transitions `PROCESSING -> SHIPPED` atomically (`shipment: null`, `__v` check), stores manual courier/tracking details, appends `SHIPPED` to `statusHistory`, and sends post-commit `sendOrderDispatchedEmail` (best-effort; failures logged without rollback).
2. **Correction (`PATCH /api/v1/admin/orders/:id/shipment`):** Updates permitted shipment fields while `SHIPPED`, preserves `shippedAt`/`shippedBy`, and appends to `shipment.correctionHistory` without duplicating `SHIPPED` status history or resending dispatch email.
3. **Customer Tracking (`GET /api/v1/orders/:id/tracking`):** Read-only, ownership-scoped manual tracking view (`shipment: null` before dispatch; never calls external courier APIs).

### Automatic Invoice Generation & Download Flow (C4.11)
1. **Checkout & Order Snapshot:** `calculateCheckoutPricing` and `placeOrder` support optional `billingAddressId` (defaulting to shipping address) and persist immutable `billingAddressSnapshot` and `taxSnapshot` on `Order` (using `tax-calculation-service.js`).
2. **Dispatch-Time Generation:** `POST /api/v1/admin/orders/:id/dispatch` runs `ensureInvoiceReadyForOrder` before `PROCESSING -> SHIPPED`. Allocates `GV/YY-YY/NNNNNN` once, renders PDFKit A4 buffer, uploads to private S3 (`private/invoices/{fy}/{invoiceId}.pdf`), and marks `READY` using `workerLockId` fencing. If invoice generation fails, the order remains `PROCESSING` and no dispatch email is sent.
3. **Secure Downloads:** `GET /api/v1/orders/:id/invoice/download` and `GET /api/v1/admin/orders/:id/invoice/download` return 5-minute presigned S3 URLs with `Cache-Control: private, no-store`.

### Order Cancellation, Hybrid Inventory Restoration & Notifications Flow (C4.12)
1. **Customer & Admin Cancellation (`POST /api/v1/orders/:id/cancel`, `POST /api/v1/admin/orders/:id/cancel`):** Executes inside one sequential MongoDB transaction (`CANCELLED` transition, immutable cancellation metadata, `statusHistory` append, hybrid inventory handling, coupon restoration, refund obligation creation if captured, unissued invoice preparation voiding, and transactional in-app notification persistence). Idempotent replays return `200 OK` without overwriting original cancellation metadata or resending emails.
2. **Hybrid Inventory Restoration:** Pending orders (`PENDING_PAYMENT`, `PENDING_COD_CONFIRMATION`) automatically release `ACTIVE` reservations. Confirmed/processing orders (`CONFIRMED`, `PROCESSING`) create a `PENDING_VERIFICATION` `InventoryRestoration` obligation; committed stock remains unavailable until an admin resolves every line (`resellableQuantity + nonResellableQuantity === committedQuantity`) via `POST /api/v1/admin/inventory-restorations/:id/resolve` inside a separate transaction.
3. **Coupon Restoration:** `RESERVED` usages transition to `RELEASED` (`reservedCount - 1`); `REDEEMED` usages transition to `REVERSED` (`usedCount - 1`), with conditional `{$gt: 0}` guards. Expired/inactive coupons remain expired/inactive.
4. **Refund Obligations & Late Payment Capture:** Captured online payments create a durable `RefundObligation` (`PENDING_INITIATION` or `RECONCILIATION_REQUIRED`) without calling Razorpay Refund API or setting `paymentStatus: REFUNDED`. Late captures arriving after cancellation keep the order `CANCELLED`, record `capturedPayments[]`, create a single deduplicated `RefundObligation`, and notify both admin and customer.
5. **Cancellation vs Dispatch & Invoice Voiding:** Dispatch verifies the invoice is not voided and commits `Order` `SHIPPED` + `Invoice.issuedAt` in a MongoDB transaction. Invoice generation uses attempt-specific immutable S3 keys (`{invoiceId}-{workerLockId}.pdf`) and fenced finalization (`isVoided: { $ne: true }`).
6. **Notifications:** In-app notifications are persisted transactionally with unique `{ recipientType, recipientId, eventKey }` deduplication and independent per-admin `readAt` state. Emails are sent best-effort strictly after commit with HTML escaping.
