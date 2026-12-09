# Girigiri Vastralaya — Backend Development Status Report

> **Project**: Clothing E-commerce Backend (MERN Stack: Node.js, Express, MongoDB Atlas, AWS S3/CloudFront)  
> **Repository Owner**: Ankit Rathore  
> **Development Model**: Phase-wise, chunk-based engineering strictly adhering to `AGENTS.md` and `docs/` specifications.

---

## 1. Executive Summary & Current Position

```mermaid
flowchart LR
    B0["Phase B-0<br/>Accounts & Setup<br/>✅ Confirmed"] --> B1["Phase B-1<br/>Foundation & Auth<br/>✅ Confirmed"]
    B1 --> B2["Phase B-2<br/>Catalog & Inventory<br/>🛠️ Build & Audit Done"]
    B2 -.-> B3["Phase B-3<br/>Shopping & Cart<br/>📐 Design Ready"]
    B3 -.-> B4["Phase B-4<br/>Orders & Payments<br/>⏳ Pending"]
    B4 -.-> B5["Phase B-5<br/>Reviews & Admin<br/>⏳ Pending"]
```

- **Completed & Owner-Confirmed Phases**:
  - **Phase B-0**: Accounts & Pre-setup (Environment configuration, Git branches, AWS S3/CloudFront setup, Atlas configuration).
  - **Phase B-1**: Foundation, Authentication, User Security & Storage Setup (Complete authentication lifecycle, session tracking, S3 service).
- **Current Phase**:
  - **Phase B-2**: Catalog, Category Trees, Products, Variants, Sharp Image Pipeline, Inventory Ledger & Atlas Integration Test Suite.
  - **Status**: Build complete, comprehensive audit complete, 100% unit test pass (215 tests), Atlas integration harness built with strict fail-closed safety guards (awaiting owner live run of `npm run test:integration`).
- **Next Up**:
  - **Phase B-3, Chunk C3.1**: Shopping Cart Core (Model, atomic race safety, live pricing on read, stock validation). Technical design prepared.

---

## 2. Phase-by-Phase Detailed Breakdown

### Phase B-0: Accounts and Pre-setup (✅ Confirmed)
*Goal: Foundation setup, security configuration, and external account provisioning.*

- **Repository Setup**: Initialized Git repository structure with `main` and `dev` branch flow; strict `.gitignore` rules preventing leaks of `.env`, logs, credentials, or node modules.
- **Environment Schema**: Created `.env.example` defining all required configuration variables without storing sensitive values.
- **Infrastructure Checklist**: Pre-flight checklist for AWS IAM least-privilege, S3 public/private buckets, CloudFront distribution, Razorpay test account, Google OAuth credentials, and MongoDB Atlas.

---

### Phase B-1: Foundation, Auth & Storage Setup (✅ Confirmed)
*Goal: Secure server core, user authentication, session rotation, and AWS storage integration.*

#### Key Deliverables:
1. **Server Architecture (Chunk C1.1)**:
   - Modern ES Module Express application (`src/server/server.js`, `src/app/app.js`).
   - Fail-closed startup: server refuses to listen if MongoDB fails to connect.
   - Standardized error handling (`AppError`, `asyncHandler`, global error middleware).
   - Standardized API response format: `{ success: true, message: string, data: any }`.

2. **Security & Validation Layer (Chunk C1.2)**:
   - **Helmet**: Secure HTTP header configuration.
   - **CORS**: Origin whitelist protection with wildcard subdomains for preview environments.
   - **HPP & Mongo Sanitize**: HTTP parameter pollution prevention and NoSQL injection protection.
   - **Rate Limiting**: Sliding window rate limits separating public, auth, and upload routes.
   - **Validation Middleware**: Generic Zod validation middleware parsing `body`, `query`, and `params`.
   - **Logging**: Dual Winston logging (`combined.log`, `error.log`) with Morgan HTTP stream integration and automatic redaction of passwords, tokens, and authorization headers.

3. **Authentication Core (Chunks C1.3 & C1.4)**:
   - **User Model**: Password hashing using bcrypt (cost factor 12 in production, 4 in test), soft deletion (`isDeleted`), lock flags.
   - **JWT Dual-Token Flow**: Short-lived access token in Authorization header, long-lived refresh token in `httpOnly`, `sameSite: strict`, `secure` cookie.
   - **Session Model**: Server-side session tracking storing cryptographic SHA-256 token hashes, device info, client IP, and TTL index auto-eviction.
   - **Atomic Token Rotation**: Refreshing an access token rotates the refresh token atomically.
   - **Role-Based Access Control (RBAC)**: `protect` (authentication) and `authorize('admin')` middlewares.

4. **Self-Service & Verification (Chunks C1.5 & C1.6)**:
   - **Password Reset**: Secure forgot-password flow delivering expiring single-use reset tokens via Nodemailer; revokes all active sessions on password reset or change.
   - **Profile Management**: Safe profile read and update (`GET /users/me`, `PATCH /users/me`) exposing only safe fields.
   - **Email Verification**: Cryptographically hashed verification tokens, verification link dispatch, single-use `POST /auth/verify-email`, and `requireEmailVerified` middleware.

5. **Advanced Auth & Hardening (Chunks C1.7 & C1.8)**:
   - **Google OAuth Login**: Federated Google ID token verification via `google-auth-library` with safe account linking (revokes untrusted passwords and existing sessions upon linking).
   - **Brute-Force Account Lockout**: Lockout after threshold login failures (`MAX_LOGIN_ATTEMPTS = 5`, `LOCKOUT_DURATION_MINUTES = 15`) returning generic 401 messages to prevent email enumeration.
   - **Multi-Device Session Management**: `GET /api/v1/users/me/sessions` (list active devices), `DELETE /users/me/sessions/:id` (terminate single session), `DELETE /users/me/sessions` (terminate all other sessions).
   - **Distributed Tracing & Shutdown**: `X-Request-Id` request tracing and graceful process shutdown handlers (`SIGTERM`, `SIGINT`).

6. **AWS S3 Storage & Admin Provisioning (Chunk C1.9)**:
   - **S3 Service**: Presigned upload URLs (JPG, PNG, WebP up to 5 MB), presigned read URLs, and CloudFront CDN resolution.
   - **Admin Seed**: Idempotent administrative user seed script (`npm run seed:admin`) with strict password complexity requirements.

---

### Phase B-2: Catalog, Product Pipeline & Inventory (🛠️ Built & Audited)
*Goal: Complete clothing catalog hierarchy, multi-variant products, automated image resizing, atomic inventory ledger, and production database verification.*

#### Key Deliverables:
1. **Category Tree & Unicode Hierarchy (Chunk C2.1)**:
   - **Tree Structure**: Nested category tree supporting root, subcategories, and leaf nodes.
   - **Strict Rules**: Max depth capped at 3 levels; cycle detection prevents moving an ancestor under its own child.
   - **Unicode Slug Generation**: Custom slugifier supporting Hindi / Devanagari script marks (`\p{Mark}`) with NFC normalization (`"कुर्ता & पायजामा"` $\rightarrow$ `"कुर्ता-पायजामा"`).
   - **Ancestor Hiding**: If a parent or ancestor category is inactive or soft-deleted, all child categories and products are automatically hidden from the public tree and slug endpoints.
   - **Category Seed**: Idempotent script (`npm run seed:categories`) populating the catalog baseline.

2. **Product Model, Variants & Money (Chunk C2.2)**:
   - **Financial Invariant**: Every price, discount, and total is strictly stored as an **integer in paise** (₹149.50 $\rightarrow$ `14950`). Floats are strictly prohibited.
   - **Variant Architecture**: Each sellable unit defines size (flexible format e.g. S, M, L, 32, 38/40), color name, `colorHex`, normalized `colorKey`, global SKU, and individual stock.
   - **Taxation Support**: Apparel GST slabs ([0, 5, 18]%) with dynamic ₹2,500 threshold rules and product overrides; validated 4, 6, or 8-digit HSN codes.

3. **Sharp Image Processing Pipeline (Chunk C2.3 & C2.3b)**:
   - **Direct & Staged Uploads**: Supports presigned direct S3 staging and direct multipart upload (`multer@2.4.0`).
   - **Processing Specs**: Resizes via `sharp@0.35.5` with `limitInputPixels: 25000000`, auto-orientation, and EXIF stripping (GPS coordinates removed).
   - **Variant Output**: Generates 3 optimized WebP images per upload:
     - `large`: 1280px max width.
     - `medium`: 640px max width.
     - `thumb`: 320px max width.
   - **Concurrency Gate**: Strict semaphore limiting concurrent image processing to 2 requests to protect server memory.
   - **Processed Image Ledger**: `processed_images` collection tracks attachment state, entity references, and dimensions. S3 images are only deleted when reference count drops to 0 across all products.

4. **Product Admin CRUD & Concurrency (Chunk C2.4)**:
   - **Optimistic Concurrency Control (OCC)**: `PATCH /api/v1/admin/products/:id` requires `version: product.__v` and performs atomic conditional updates via `findOneAndUpdate({ _id, __v })`, returning `409 CONCURRENT_MODIFICATION` on race collisions.
   - **Stock Choke Point**: Normal product updates cannot modify stock; stock modifications are exclusively routed through `applyProductVariantStockUpdate`.
   - **Dedicated Stock API**: `PATCH /api/v1/admin/products/:id/variants/:variantId/stock` accepts delta adjustments or absolute counts, atomically guaranteeing stock never drops below 0.

5. **Public Catalog, Search & Filtering (Chunks C2.5 & C2.6)**:
   - **Multikey Variant Filtering**: `$elemMatch` ensures filters for `size`, `colorKey`, and `inStock` match the **same** variant.
   - **Effective Price Indexing**: Indexed `minEffectivePrice` and `maxEffectivePrice` support lightning-fast range queries and sorting without in-memory sort penalties.
   - **Deterministic Sorting**: Every sort appends `_id` as the final tie-breaker to prevent pagination jitter.
   - **Search Engine**: Full-text search with weights (Title: 10, Tags: 5, Description: 1) and operator neutralization (`-` and `"`).
   - **Home Aggregations**: Aggregates trending items, new arrivals, and top-level category product counts in a single non-blocking aggregation pass.

6. **Immutable Inventory Ledger & Index Audit (Chunk C2.7)**:
   - **Append-Only Ledger**: `inventory_logs` collection records every stock movement (`product`, `variantId`, `sku`, `changeAmount`, `beforeStock`, `afterStock`, `reason`, `actor`, `reference`). Pre-hooks permanently reject `updateOne`, `updateMany`, and `delete*` operations.
   - **MongoDB Transactions**: Stock updates and log entries commit inside `session.withTransaction`, automatically retrying transient write conflicts.
   - **Index Audit (`npm run audit:indexes`)**: Verified 0 `COLLSCAN` and 0 in-memory blocking sorts across all 13 core queries.
   - **Product Catalog Seed (`npm run seed:products`)**: Generates 25 realistic apparel products with Sharp WebP variants, protected by safe dry-run mode and clean/re-seed lifecycle scripts.

7. **Audit Remediation & Codebase Hardening (Chunk C2.8 / Steps A–H)**:
   - **Mongoose 9.11.4**: Exact pin resolving prototype pollution CVEs.
   - **Token Reuse Detection**: Capped 5-token history on `Session` with a 15-second grace window (returns 409 on race, revokes all sessions on malicious replay).
   - **Script Safety**: All scripts enforce safe dry-run by default and require `--confirm`.
   - **Logger Isolation**: Unit tests isolate file logs to an ephemeral temp directory via `LOG_DIR`.
   - **Dependencies Exact Pin**: 100% of dependencies pinned to exact versions with `save-exact=true` in `.npmrc`.
   - **Modular Refactoring**: Monolithic services decomposed into single-responsibility modules under 400 lines (Zero circular dependencies).
   - **Public Color Indexing**: Removed `$or` regex fallback; color filter queries indexed `colorKey` directly (1:1 docs examined to returned ratio).
   - **MongoDB Atlas Integration Suite**: Built full integration harness (`tests/integration-setup.js`) with fail-closed safety guard (`integration-safety-guard.js`), privilege whitelist verification (`connectionStatus`), Atlas SRV network guard, and 18 live integration test specs.

---

## 3. Database Architecture & Collections Overview

All collections run with `autoIndex: false` and `autoCreate: false` across all environments. Schema migrations are performed via `npm run migrate:indexes:apply`.

| Collection | Model File | Purpose | Soft Delete? | Key Indexes |
|---|---|---|---|---|
| `users` | `src/models/user-model.js` | User accounts & roles | `isDeleted: true` | `{ email: 1 }` (unique), `{ googleId: 1 }` (unique, sparse), `{ isDeleted: 1 }` |
| `sessions` | `src/models/session-model.js` | Auth refresh tokens & sessions | TTL / Hard delete | `{ tokenHash: 1 }` (unique), `{ user: 1 }`, `{ expiresAt: 1 }` (TTL: 0s), `{ 'tokenHistory.tokenHash': 1 }` |
| `categories` | `src/models/category-model.js` | 3-level catalog hierarchy | `isDeleted: true` | `{ slug: 1 }` (unique, partial), `{ parent: 1, isActive: 1, sortOrder: 1 }`, `{ isDeleted: 1, isActive: 1 }` |
| `products` | `src/models/product-model.js` | Product catalog & variants | `isDeleted: true` | `{ slug: 1 }` (unique, partial), `{ 'variants.sku': 1 }` (unique), `{ isActive: 1, isDeleted: 1, minEffectivePrice: 1, _id: 1 }`, `{ 'variants.size': 1, 'variants.colorKey': 1 }`, Text index on title, tags, description |
| `processed_images` | `src/models/processed-image-model.js` | S3 image metadata & tracking | Hard delete on 0 refs | `{ key: 1 }` (unique), `{ profile: 1 }`, `{ isAttached: 1 }` |
| `inventory_logs` | `src/models/inventory-log-model.js` | Append-only stock audit ledger | Immutable (No delete) | `{ sku: 1, createdAt: -1 }`, `{ product: 1, createdAt: -1 }`, `{ createdAt: -1 }`, `{ reason: 1 }` |

---

## 4. API Endpoints Currently Implemented

### Health & System
- `GET /api/v1/health` — Application health check and responsive confirmation.

### Authentication & Self-Service (`/api/v1/auth`)
- `POST /register` — Register new user account.
- `POST /login` — Authenticate credentials, return JWT access token, and set refresh cookie.
- `POST /refresh` — Atomically rotate refresh token and issue new access token.
- `POST /logout` — Revoke active session and clear cookie.
- `POST /forgot-password` — Generate expiring reset token and dispatch email.
- `POST /reset-password` — Validate token, update password, and revoke all active sessions.
- `POST /verify-email` — Verify email address via single-use token.
- `POST /resend-verification` — Request new verification link (generic rate-limited response).
- `POST /google` — Google OAuth federated login and safe account linking.

### User Profile & Sessions (`/api/v1/users`)
- `GET /me` — Retrieve current authenticated user profile.
- `PATCH /me` — Update name, phone, or preferences.
- `PATCH /me/password` — Change password with current password verification.
- `PUT /me/avatar` — Upload and process square WebP user avatar.
- `DELETE /me/avatar` — Remove avatar and clean up S3.
- `GET /me/sessions` — List active devices and login sessions.
- `DELETE /me/sessions/:id` — Revoke a specific session.
- `DELETE /me/sessions` — Revoke all other active sessions except current.

### Public Catalog & Home (`/api/v1`)
- `GET /categories` — Hierarchical active category tree.
- `GET /categories/:slug` — Category metadata, breadcrumbs, and active status.
- `GET /products` — Filtered, paginated, and sorted product listing with multikey variant matching.
- `GET /products/:slug` — Full product detail by slug with breadcrumbs, size chart, and stock masking.
- `GET /products/:slug/related` — Related products ranked by category and tag overlap.
- `GET /home` — Home page aggregated data (trending, new arrivals, category product counts).

### Admin Catalog & Inventory (`/api/v1/admin`)
- `POST /categories` — Create category (enforces 3-level depth limit).
- `PATCH /categories/:id` — Update category (enforces cycle prevention).
- `PATCH /categories/:id/toggle-active` — Activate/deactivate category branch.
- `DELETE /categories/:id` — Soft-delete category (blocked if active products or children exist).
- `POST /products` — Create product with variants, prices in paise, leaf category enforcement.
- `GET /products` — Paginated admin product listing.
- `GET /products/:id` — Product detail for admin edit.
- `PATCH /products/:id` — Optimistic concurrency update (`version: __v` required).
- `PATCH /products/:id/toggle-active` — Toggle product visibility (activation gate checked).
- `DELETE /products/:id` — Soft-delete product.
- `PATCH /products/:id/variants/:variantId/stock` — Atomic stock adjustments and logging.
- `GET /inventory-logs` — Filterable stock audit logs.
- `POST /uploads/product-image` — Presigned S3 upload URL generator.
- `POST /uploads/process-product-image` — Sharp image processing with concurrency gate.
- `POST /uploads/direct-image` — Direct multipart upload with magic-byte validation.

---

## 5. Quality, Verification & Tooling Metrics

- **Unit Test Suite (`npm test`)**:
  - Command: `node --import ./tests/setup.js --test --test-concurrency=4 "tests/{app,models}/**/*.test.js"`
  - Status: **215 passing tests, 0 failures, 0 skipped**.
  - Runtime: **~15–17 seconds** consistently.
- **Code Linting (`npm run lint`)**:
  - Engine: ESLint flat config (`eslint.config.js`).
  - Status: **0 errors, 0 warnings**.
- **Code Formatting (`npm run format:check`)**:
  - Engine: Prettier (`.prettierrc`).
  - Status: **100% clean across all 80+ tracked files**.
- **Index Performance Audit (`npm run audit:indexes`)**:
  - Status: Winning compound indexes mapped to all 13 core query workloads with 0 `COLLSCAN`.

---

## 6. Next Steps: Entering Phase B-3 (Shopping)

With Phase B-0 and Phase B-1 confirmed, and Phase B-2 built and verified, the next milestone is **Phase B-3: Shopping Flow (Cart, Wishlist, Address, Coupons, Settings, Shipping)**.

### Immediate Action Item (Chunk C3.1 — Cart Core):
1. **Owner Action**: Execute `npm run test:integration` against MongoDB Atlas to confirm Phase B-2.
2. **Review & Approve**: Review the technical design for Chunk C3.1 (Cart model, atomic race safety, live price resolution, stock validation).
3. **Execution**: Proceed with building Step 1 through 4 of Phase B-3 upon approval.

