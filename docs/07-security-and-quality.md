# 07. Security and Quality Rules

This file is the checklist the agent applies to every step and the final review in Phase B-8.

## Authentication and Sessions

- [ ] Passwords hashed with bcrypt, never logged, never returned
- [ ] Strong, separate secrets for access and refresh tokens
- [ ] Access token short-lived; refresh token httpOnly, secure, same-site cookie
- [ ] Refresh tokens stored as hashes and revocable
- [ ] Login, register, forgot password, and try-on have strict rate limits
- [ ] Account lockout after repeated failed logins
- [ ] Same message for wrong email and wrong password
- [ ] Email verification before ordering and reviewing
- [ ] Reset tokens are time-limited and single use

## Authorization

- [ ] `protect` on every private route
- [ ] Role and permission checks on every admin route
- [x] Users can only read and change their own cart, orders, addresses, reviews, returns (shipping quote enforces address ownership and never trusts client subtotal, discount, weight, or shipping charge)
- [ ] Blocked users cannot log in or use tokens
- [ ] Admin actions are written to the audit log

## Input and Output

- [ ] Zod validation on body, query, and params for every route
- [ ] Input sanitizing against NoSQL injection and parameter pollution
- [ ] Pagination limits capped
- [x] Responses never include password hashes, tokens, internal flags, or stack traces (public store settings use an explicit allowlist excluding internal/tax/audit fields)
- [ ] Uploaded file type and size enforced when the signed URL is created
- [ ] CORS allows only the real frontend origins

## Money and Inventory

- [x] All money in integer paise
- [x] Server-side price calculation only (centralized `price-calculation-service.js` + `checkout-validation-service.js` with `POST /api/v1/checkout/preview` and `POST /api/v1/checkout/validate` rejecting client-submitted prices, weights, discounts, shipping charges, taxes, and totals, and detecting stale checkouts via `409 CHECKOUT_CHANGED`)
- [x] Atomic conditional stock decrement inside a transaction (`applyProductVariantStockUpdate` + `inventory-reservation-service.js` with `InventoryReservation` holds, deterministic item ordering, and multi-item rollback)
- [x] Idempotency on order creation and payment events (`OrderIdempotency` scoped by `{ user, key }`, natural idempotency on `confirm-cod`, partial-unique `Payment` initiation lock, and `PaymentWebhookEvent` `{ provider, eventId }` atomic deduplication)
- [x] Razorpay payment and webhook signatures verified (`verifyCheckoutSignature` against stored `razorpayOrderId` + `fetchRazorpayPayment` capture check; `verifyWebhookSignature` over `express.raw` bytes before `express.json()`)
- [x] Webhook events processed once (`PaymentWebhookEvent` unique `{ provider, eventId }` with `PROCESSING | PROCESSED | IGNORED | FAILED` retry-safe recovery)
- [x] Every stock change has an inventory log entry (`InventoryLog` append-only records for `sale`, `return`, `cancel`, `manual`, `correction`, `reservation`, `release`)
- [ ] Reconciliation job compares payments and orders (Phase B-6)

## Files and Storage

- [ ] S3 buckets private; public images served only through CloudFront
- [ ] IAM user has least privilege
- [ ] Private files (try-on, returns, invoices) only via short-lived signed URLs
- [ ] Lifecycle rules delete try-on data automatically
- [ ] Orphan file cleanup job (Phase B-6)

## Secrets and Config

- [ ] No secrets in git; `.env.example` has names only
- [ ] Different keys for development, staging, and production
- [ ] AWS billing alert active
- [ ] Gemini usage limited per user and per day

## Privacy

- [ ] User photo consent recorded before try-on
- [ ] Photos deleted after use
- [ ] Logs contain no personal photos, tokens, passwords, or payment details
- [ ] Account delete and data export planned for Phase B-9

## Reliability

- [ ] Global error handler and request IDs
- [ ] Graceful shutdown
- [ ] Health check route
- [ ] Failed background jobs retry and then log
- [ ] Database backups configured before launch
- [ ] Sentry configured before launch

## Testing Standards

- Every endpoint: success, validation failure, unauthenticated, unauthorized
- Critical flows with automated tests: auth, cart and price calculation, order creation, payment webhook, stock atomicity, idempotency, cancel, refund
- Concurrency test: two simultaneous purchases of the last item, exactly one succeeds
- Test mode keys and a separate test database only

## Code Review Questions (Ask Before Finishing Any Step)

1. Could a client send a wrong price, quantity, or ID and gain something?
2. Could two requests at the same time break stock or create duplicates?
3. Does this route check who is calling it and what they may do?
4. Does the response expose anything it should not?
5. Is any secret or personal data being logged?
6. Is this logic in the service layer, not in the controller or route?
7. Is there a test proving it works and a test proving it refuses bad input?

## Common Mistakes To Avoid

- Trusting the frontend price or the browser's payment success message
- Reducing stock before payment is confirmed
- Hard deleting products used by old orders
- Orders without snapshots
- Business logic inside controllers
- Adding caching or queues before their phase
- Processing the same webhook twice
- Forgetting indexes on filter and sort fields
- Committing keys or `.env`

### Customer Order Read Security & Privacy (C4.8)
- **Strict Ownership & IDOR Prevention:** All C4.8 endpoints (`GET /api/v1/orders`, `GET /api/v1/orders/:id`, `GET /api/v1/orders/:id/timeline`) require `protect` and filter directly on `user: req.user._id`; missing or cross-customer orders return `404 ORDER_NOT_FOUND`.
- **Injection & Search Safety:** Zod `.strict()` rejects unknown query parameters and MongoDB operator objects; `search` is bounded (`<= 64` chars) and regex-escaped (`escapeRegex`).
- **Customer-Safe Serialization:** Never exposes `razorpayKeySecret`, `webhookSecret`, signatures, raw provider payloads, `receipt`, `reconciliationRequired`, `reconciliationReason`, `failureCode`, `failureReason`, `lastFailedPaymentId`, `latePaymentId`, `conflictingPaymentIds`, `PaymentWebhookEvent`, `actorId`, or `actorType`.
- **Read-Only Guarantee:** Zero writes occur on any C4.8 GET endpoint.

### Admin Order Security & Auditability (C4.9)
- **Authorization:** All `/api/v1/admin/orders*` routes require `protect` + `authorize('admin')`; customer tokens receive `403 FORBIDDEN`.
- **Controlled Transitions:** `PATCH /api/v1/admin/orders/:id/status` restricts transitions to `CONFIRMED -> PROCESSING`, rejects unpaid online orders and uncommitted reservations, and never mutates inventory, coupons, or payment amounts.
- **Auditability & Redaction:** Appends `{ actorType: 'admin', actorId, reason, timestamp }` atomically to `statusHistory` and logs structured audit metadata with `requestId` (never logging addresses, signatures, or secrets).
