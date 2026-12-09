# CHUNKS.md: Build In Small Chunks

A chunk is a small group of steps from `docs/05-backend-phases.md` that fits in one agent session and ends with something the owner can test. Work one chunk at a time. Never start the next chunk until the owner confirms the current one.

Step numbers below refer to the numbered steps of that phase in `docs/05-backend-phases.md`.

## The Loop For Every Chunk

1. **Start:** owner tells the agent which chunk to build
2. **Plan:** agent reads the chunk's steps, lists files to create or change, and lists anything it needs from the owner
3. **Build:** agent builds only the steps in this chunk
4. **Test:** agent runs the tests, updates the folder-organized committed Postman collection for any API changes, and gives the owner the exact manual checks to try
5. **Review:** owner runs the checks and reads the diff
6. **Fix:** agent fixes whatever the owner found
7. **Close:** owner confirms, agent updates `PROGRESS.md` (chunk done, notes), suggests commit messages
8. **Next:** owner starts the next chunk, ideally in a fresh session

## Checkpoint (Owner Checks Before Confirming A Chunk)

- [ ] The "You can test" item for the chunk really works
- [ ] No step from a later chunk was built early
- [ ] No new dependency was added without approval
- [ ] No secrets in the code or in git; `.env.example` updated
- [ ] Tests exist and pass for what was built
- [ ] `postman/Giri-Vastralaya-API.postman_collection.json` contains every new or changed endpoint, with no real credentials or tokens
- [ ] `PROGRESS.md` shows the chunk and its notes

## Chunk Map

### Phase B-0: Accounts and Pre-setup

| Chunk | Steps | You can test |
|---|---|---|
| C0.1 | 1 to 9 (repo setup, `.env.example`, accounts checklist) | Repo exists, ignore rules cover env files, every key is in your local `.env` |

### Phase B-1: Foundation, Auth, Storage Setup

| Chunk | Steps | You can test |
|---|---|---|
| C1.1 | 1 to 3 (server skeleton, DB connection, error handling) | Server starts, health route works, a wrong route returns a clean JSON error, server refuses to start if DB is down |
| C1.2 | 4 to 6 (security middleware, logging, validation) | Invalid input returns field errors, rate limit triggers, logs are written |
| C1.3 | 7 to 9 (User model, register, login) | Register and login work, password is never in responses |
| C1.4 | 10 to 12 (refresh, logout, `protect`, `authorize`) | Protected route needs a token, admin route rejects normal user, refresh and logout work |
| C1.5 | 13 to 14 (forgot and reset password, profile, change password) | Reset email flow works end to end, profile update works |
| C1.6 | 16 and 19 (email service, email verification, welcome email) | Verification link works, unverified user is flagged |
| C1.7 | 15 (Google login) | Google login creates or logs in a user |
| C1.8 | 20 to 23 (lockout, sessions and multi-device logout, request ID, graceful shutdown) | Account locks after repeated failures, sessions can be revoked, every response has a request ID |
| C1.9 | 17 and 18 (S3 service, admin seed) | Presigned upload to S3 works, first admin can log in |

### Phase B-2: Catalog

| Chunk | Steps | You can test |
|---|---|---|
| C2.1 | 1 (categories) | Category CRUD with parent and child |
| C2.2 | 2 to 5 (product, variants, paise, GST fields) | Admin can create a product with variants; amounts stored as paise |
| C2.3 | 6 (image upload flow with `sharp`) | Image uploads and thumbnail, medium, large, WebP versions appear through CloudFront |
| C2.4 | 7 (admin product APIs) | Update, soft delete, active toggle work |
| C2.5 | 8 and 9 (public list, filters, sort, pagination, search) | Filters, sort, search, pagination work together |
| C2.6 | 10 to 12 (detail, related, home data) | Product detail, related products, trending, new arrivals respond correctly |
| C2.7 | 13 to 15 (inventory log design, soft delete and index review, seed) | Seed creates 20 to 30 products; indexes exist |
| C2.8 | Integration tests against real MongoDB Atlas test database | 19/19 Atlas integration tests passing; clean unit isolation |

### Phase B-3: Shopping

| Chunk | Steps | You can test |
|---|---|---|
| C3.1 | 1 to 4 (cart core and stock check) | Add, update, remove; out-of-stock and over-quantity are blocked |
| C3.2 | 5 and 6 (guest cart merge, wishlist) | Guest cart merges on login; wishlist works |
| C3.3 | 7 (addresses) | Address CRUD, default address, pincode validation |
| C3.4 | 8 and 9 (coupons) | Coupon rules (minimum, maximum, expiry, limits) apply correctly |
| C3.5 | 10 to 12 (Store Settings, shipping, serviceability) | Admin changes settings and shipping charge follows them; pincode check works |
| C3.6 | 13 (price calculation service) | Totals are correct for many cart and coupon combinations (agent asks you the GST decision first) |

### Phase B-4: Orders and Payments

| Chunk | Steps | You can test |
|---|---|---|
| C4.1 | 1 to 3 (order model, create order, idempotency) | Order is created from cart with snapshots; repeating the same request does not create a second order |
| C4.2 | 4 and 5 (Razorpay create and verify) | Test payment verifies correctly; a tampered signature is rejected |
| C4.3 | 6 (webhook) | Webhook marks payment; a duplicate event is ignored |
| C4.4 | 7 to 9 (COD, transactional stock, inventory logs) | Stock reduces only after success or COD confirm; two simultaneous buyers of the last item: only one succeeds |
| C4.5 | 10 and 11 (status flow, my orders) | Status moves forward only; timeline records each change; order list and detail work |
| C4.6 | 12 (cancel) | Cancel works before shipped and restores stock |
| C4.7 | 13 and 14 (returns, COD refund details) | Return request with photos; policy window enforced |
| C4.8 | 15 (refund API) | Admin refund goes through Razorpay test mode |
| C4.9 | 16 and 17 (order emails, GST invoice) | Emails arrive; invoice PDF shows GSTIN, HSN, tax breakup |
| C4.10 | 18 and 19 (pending expiry, automated tests) | Unpaid orders expire; test suite for order and payment flows passes |

### Phase B-5: Reviews and Admin APIs

| Chunk | Steps | You can test |
|---|---|---|
| C5.1 | 1 to 3 (reviews, aggregates) | Only delivered-order users can review; ratings update |
| C5.2 | 4 and 5 (dashboard stats, sales charts) | Stats and chart data return correct numbers |
| C5.3 | 6 to 9 (admin orders, customers, banners, low stock) | Filters work; block and unblock work; banners and low stock alerts respond |
| C5.4 | 10 to 12 (moderation, RBAC, audit log) | Roles limit what each admin can do; every change is in the audit log |

### Phase B-6: Redis, Queue, Docs, Tests, Extras

| Chunk | Steps | You can test |
|---|---|---|
| C6.1 | 1 to 3 (Redis, caching, invalidation) | Cached endpoints are faster; editing a product clears its cache |
| C6.2 | 4 and 5 (rate limit in Redis, token blacklist) | Rate limits persist across restarts; logged-out tokens are rejected |
| C6.3 | 6 and 7 (BullMQ, email worker, scheduled jobs) | Emails go through the queue; failed jobs retry; scheduled jobs run |
| C6.4 | 8 and 9 (Swagger, full critical tests) | Swagger lists all routes; tests pass |
| C6.5 | 10 (slow query and index review) | Heavy queries use indexes |
| C6.6 | 11 to 13 (tickets, newsletter, abandoned cart email) | Each feature works end to end |
| C6.7 | 14 to 16 (autocomplete, recently viewed, CSV upload) | Autocomplete responds; CSV upload creates products |
| C6.8 | 17 to 19 (reconciliation, S3 cleanup, notification preferences) | Reconciliation reports mismatches; orphan files are cleaned; preferences are respected |

### Phase B-7: Size Recommendation and Virtual Try-On

| Chunk | Steps | You can test |
|---|---|---|
| C7.1 | 1 to 4 (measurements, size chart, recommendation) | Different measurements give sensible sizes with confidence |
| C7.2 | 5 and 6 (try-on upload, job, worker) | Photo uploads privately and a job is queued |
| C7.3 | 7 to 9 (Gemini, limits, caching, auto-delete) | Try-on image is produced; daily limit blocks extra requests; photos are deleted |
| C7.4 | 10 (optional extras) | Only if you want them |

### Phase B-8: Deploy and DevOps

| Chunk | Steps | You can test |
|---|---|---|
| C8.1 | 1 and 2 (Docker, production env and CORS) | Container runs locally with production-style settings |
| C8.2 | 3 to 5 (deploy, Atlas production, Razorpay live) | Live health check works; live webhook reaches the server |
| C8.3 | 6 to 8 (CI, Sentry, monitoring) | Pipeline runs tests; a test error shows up in Sentry |
| C8.4 | 9 to 12 (staging, migrations, Shiprocket if wanted, final security review) | Staging works; security checklist in `docs/07` is fully ticked |

### Phase B-9: Extras and Version 2

Built only when the owner asks. Each item becomes its own chunk (C9.1, C9.2, and so on).

## Rules For Chunks (Agent)

- Build only the steps listed in the current chunk
- If a chunk feels too big, tell the owner and propose splitting it
- If a step needs a decision (for example GST inclusive or exclusive), ask before building
- At the end of every chunk report: files changed, tests run, manual checks for the owner, and what the next chunk is
- Never mark a chunk done yourself; the owner confirms
