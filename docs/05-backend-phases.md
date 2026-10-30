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
8. Coupon model and admin CRUD
9. Apply coupon API (minimum order, maximum discount, expiry, usage limit, per-user limit)
10. Store Settings collection and admin API (free shipping limit, shipping charge, GST, return window, COD limit)
11. Shipping charge calculation based on settings
12. Pincode serviceability API and estimated delivery date
13. Price calculation service: subtotal, discount, coupon, shipping, tax, final total, with GST inclusive or exclusive decision and tax breakup (ask the owner which)

Rules:
- Server calculates every price; never trust the client
- Cart stores no prices, only product, variant, quantity
- Coupon is only validated here; marked used only when the order is confirmed

Done When: out-of-stock items cannot be added, quantity cannot exceed stock, coupon rules apply correctly, totals are right.
Frontend gets: cart, wishlist, address book, coupon box.

---

## Phase B-4: Orders and Payments

**Goal:** From cart to paid order.
**Why now:** The most sensitive part; needs solid cart and price logic first.
**Tech:** Razorpay, MongoDB transactions, PDF generation.

Steps:
1. Order model with snapshots, price breakdown, statuses, timeline
2. Create order from cart (re-validate everything: cart, address, stock, price)
3. Idempotency key on order creation
4. Razorpay: create order API
5. Razorpay: verify signature API
6. Webhook endpoint with signature check and duplicate event protection
7. COD flow (order confirmed, payment status COD pending)
8. Stock reduction inside a transaction using atomic conditional decrement, only after payment success or COD confirmation
9. Inventory log entry for every stock change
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
