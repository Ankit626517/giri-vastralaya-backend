# PROGRESS.md

The agent updates this file after every step. The owner reads it to see the state of the project.
No dates or deadlines here. Order and status only.

## Current Position

- **Current phase:** B-2 (Catalog)
- **Current chunk:** C2.2 (Product model, variants, money in paise, GST fields: Phase B-2 steps 2 to 5)
- **Chunks done:** C0.1, C1.1, C1.2, C1.3, C1.4, C1.5, C1.6, C1.7, C1.8, C1.9, C2.1 (owner confirmed)
- **Current step:** C2.2 ready for owner review and manual checks
- **Last completed step:** C2.1 (owner confirmed)
- **Blocked on:** nothing

## Phase Status

| Phase | Focus | Status |
|---|---|---|
| B-0 | Accounts and pre-setup | Done (owner confirmed) |
| B-1 | Foundation + Auth + Storage setup | Done (owner confirmed) |
| B-2 | Catalog | In progress |
| B-3 | Cart, Wishlist, Address, Coupons, Settings, Shipping | Not started |
| B-4 | Orders + Payments | Not started |
| B-5 | Reviews + Admin APIs | Not started |
| B-6 | Redis, Queue, Docs, Tests, Extras | Not started |
| B-7 | Size Recommendation + Virtual Try-On | Not started |
| B-8 | Deploy + DevOps | Not started |
| B-9 | Extras and Version 2 | Not started |

Status values: Not started, In progress, Blocked, Done (owner confirmed).

## Decisions Log

Add a line whenever the owner makes or changes a decision.

- JavaScript + Zod for validation
- S3 + CloudFront for storage, presigned URL uploads, `sharp` for resizing on the backend
- MongoDB text index for search first, upgrade later
- Razorpay + COD for payments
- Manual shipping status first, Shiprocket later
- Redis and BullMQ arrive in Phase B-6, Gemini try-on in Phase B-7
- All money in paise (integer)
- The committed Postman collection is maintained folder-wise with every API change; it uses only empty or example variables and never real credentials or tokens.
- Apparel GST updated to 5% (<= Rs 2,500) and 18% (> Rs 2,500) with optional product override in [0, 5, 18]; dynamic threshold and rates defined in DEFAULT_APPAREL_GST_RULE, to be confirmed with accountant before Phase B-3.

## Step Log

Format: `Phase / Step number: short result. Tested how. Notes.`

- B-0 / C0.1 setup: renamed the unborn default branch to `main`; added ignore rules for environment files, dependencies, and logs; added names-only `.env.example`; prepared the owner account/key checklist. Verified by inspecting Git ignore results and the example file. Owner confirmed this chunk.
- B-1 / C1.1 foundation: pinned Express to `4.22.3`; added the Express application skeleton, versioned health route, MongoDB-before-listening startup path, shared async wrapper, and standard global error responses. Node built-in tests pass for the health and unknown-route responses. A deliberately unreachable MongoDB URI prevents startup as required. Awaiting owner manual checks and confirmation.
- B-1 / C1.2 security, logging, validation: added Helmet, origin-whitelisted CORS, global rate limiting, NoSQL query sanitizing, HPP protection, Winston/Morgan request and error logs, and reusable Zod validation middleware. Node built-in tests pass for health, validation errors, CORS allow/block behavior, rate limiting, and log-file creation. Owner confirmed this chunk.
- B-1 / C1.3 authentication basics: added the documented User model with password hashing, soft delete, lock fields, and safe serialization; added validated register and login APIs; added stricter auth-only rate limiting. Login returns an access token, while refresh-token sessions remain in C1.4. Node built-in tests pass for registration, validation, duplicate email, login, generic credential failures, auth limiting, and password hashing. Owner confirmed this chunk.
- B-1 / C1.4 refresh sessions and authorization: added the documented Session model with only a refresh-token hash, device information, expiry, and revocation state; login now sets the refresh token in a same-site, httpOnly cookie (secure in production). Refresh rotates that token and returns a new access token; logout revokes its session and clears the cookie. Added access-token protection, `user`/`admin` authorization, and test-only routes gated to `NODE_ENV=test`. Node built-in tests pass for token hashing, rotation, revocation, validation, protected and admin access, blocked-user rejection, and all earlier behavior. Owner confirmed this chunk.
- B-1 / owner change: removed the early Swagger exception completely. There is no Swagger runtime route, configuration, environment variable, CORS allowance, package dependency, lockfile entry, or test remaining before its planned B-6 implementation.
- B-1 / C1.5 password and profile: added minimal SMTP password-reset email delivery, hashed and expiring single-use reset tokens, strict forgot-password limiting, protected profile read/update, and authenticated password change. Reset and password change revoke all active refresh sessions. Email sending is mocked in automated tests. Automated tests also confirm reset tokens and reset URLs never appear in application error or request logs. Owner confirmed this chunk.
- B-1 / workflow: added the source-maintained, folder-organized Postman collection for all implemented endpoints and made its update/validation a required step in `AGENTS.md` and `CHUNKS.md` for every future API change.
- B-1 / C1.6 email verification & welcome: extended the email service with verification and welcome templates (reset template preserved); registration now generates a hashed, time-limited verification token and sends a verification link, gracefully continuing and safely logging without exposing tokens if email dispatch fails; added single-use verify email API which marks the account verified and triggers a welcome email; added generic-response resend verification API with strict rate limiting; unverified users can still log in; exposed `emailVerified` on `GET /users/me`; created reusable `requireEmailVerified` middleware with unit tests. Centralized `STORE_NAME` constant/env defaulting to "Giri Vastralaya" across templates and Postman collection. Automated tests verify tokens never appear in logs and mock email transport. Owner confirmed this chunk.
- B-1 / C1.7 Google login: added Google ID token verification against `GOOGLE_CLIENT_ID` (audience, issuer, `email_verified`); implemented safe account-linking (clears untrusted unverified passwords and revokes existing sessions when linking via Google); creates new verified user without password if new; issues access token and httpOnly refresh cookie; sends welcome email; strict auth rate limiting applied; never logs ID tokens or raw profile payloads. Node tests mock Google verification without network calls. Owner confirmed this chunk.
- B-1 / C1.8 lockout, sessions, request ID, graceful shutdown: implemented account lockout with env-configurable `MAX_LOGIN_ATTEMPTS` and `LOCKOUT_DURATION_MINUTES` returning identical generic 401 error payloads to prevent email enumeration; password reset and Google authentication reset lock; added `GET /api/v1/users/me/sessions` exposing device info and `isCurrent` without exposing tokens or hashes; added `DELETE /api/v1/users/me/sessions/:id` (single session) and `DELETE /api/v1/users/me/sessions` (all other sessions); added validated `X-Request-Id` tracing middleware returning header and attaching to logs and error responses; added graceful shutdown handler closing HTTP server, disconnecting MongoDB, and enforcing safety timeout on `SIGTERM` and `SIGINT`. All 46 automated tests pass. Postman collection updated with Sessions folder and `sessionId` variable. Owner confirmed this chunk.
- B-1 / C1.9 S3 service and admin seed: implemented S3 service for presigned uploads (JPG, PNG, WebP up to 5 MB, server-generated key prefixing), presigned reads, deletion, and CloudFront URL resolution with graceful fallback to presigned read URLs when `CLOUDFRONT_DOMAIN` is empty; added rate-limited authenticated `POST /api/v1/uploads/avatar` endpoint; added idempotent admin seed script (`scripts/seed-admin.js`, `npm run seed:admin`) that safely creates or promotes an admin user from `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` with verified email and hashed password without logging passwords. Node tests mock AWS operations cleanly. End-to-end presigned S3 upload, read, and delete verified against actual S3 bucket. Postman collection updated with Uploads folder. Owner confirmed this chunk.
- B-2 / C2.1 Category model and CRUD: implemented Category model with soft delete, parent/child relationships, and unique partial index on `slug` (`isDeleted: false`); created Unicode-aware slugify supporting Devanagari marks (`\p{Mark}`) with NFC normalization (tested `"कुर्ता & पायजामा"` -> `"कुर्ता-पायजामा"`) and 80-char cap; child slugs combine parent slug and name (`men-shirts`), parent renames keep children's slugs stable, and race conditions retry automatically on duplicate key error (code 11000); max depth capped at 3 levels with subtree moving depth check (`targetParentDepth + subtreeHeight <= 3`) and cycle detection; parent validation rejects non-existent or soft-deleted parents with 400; `imageKey` validation rejects path traversal (`..`), backslashes, and invalid extensions; public tree and `GET /api/v1/categories/:slug` hide categories whose parent or ancestor is inactive or deleted; deleting category with active subcategories is blocked with 400; implemented idempotent category seed script (`scripts/seed-categories.js`, `npm run seed:categories`) seeding Men, Women, Ethnic, and Streetwear hierarchies; updated Postman collection with Categories and Admin Categories folders. All 64 tests pass. Owner confirmed this chunk.
- B-2 / C2.2 Product model, variants, money in paise, GST fields: created Product model with schema indexes (slug, SKU partial unique, category, gender, basePrice, createdAt, text search on title/tags/description); defined shared enums (`PRODUCT_GENDER`, `PRODUCT_FIT`) and flexible size string format (`SIZE_FORMAT_REGEX`: 1-10 alphanumeric, hyphen, slash) with non-restrictive `COMMON_SIZES` suggestions; defined apparel GST slabs (`ALLOWED_GST_PERCENTS`: `[0, 5, 18]`) and `DEFAULT_APPAREL_GST_RULE` (`thresholdPaise: 250000`, 5% below and 18% above) for dynamic resolution in C3.6 (noting owner will confirm rules with accountant), with product `gstPercent` optional/acting as manual override; added optional `colorHex` (`#RRGGBB`) to variants; validated `hsnCode` to strictly 4, 6, or 8 digits; strictly enforced all amounts as positive integers in paise with discount price < base price; enforced variants array (color, colorHex, size, SKU, stock >= 0, optional priceOverride); enforced SKU uniqueness in payload and across database; enforced leaf category constraint; validated S3 `imageKeys` against path traversal (`..`), backslashes, prefix `products/`, and allowed extensions; built admin create endpoint (`POST /api/v1/admin/products`), admin get-by-id (`GET /api/v1/admin/products/:id`), and paginated admin list (`GET /api/v1/admin/products`); updated Postman collection with Admin Products folder. All 75 tests pass. Ready for owner review.

## Blockers

(empty)

## Open Questions For The Owner

(empty)

## Owner Actions Needed

Things only the owner can do (create accounts, add keys to `.env`, confirm decisions).

- Set `JWT_ACCESS_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_SECRET`, `JWT_REFRESH_EXPIRES_IN`, `PASSWORD_RESET_EXPIRES_IN_MINUTES`, `EMAIL_VERIFICATION_EXPIRES_IN_HOURS`, `MAX_LOGIN_ATTEMPTS`, `LOCKOUT_DURATION_MINUTES`, `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX_REQUESTS`, `EMAIL_PROVIDER`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USERNAME`, `EMAIL_PASSWORD`, `EMAIL_FROM`, `CLIENT_URL`, `STORE_NAME`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET` in `Backend/.env`.


