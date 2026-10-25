# PROGRESS.md

The agent updates this file after every step. The owner reads it to see the state of the project.
No dates or deadlines here. Order and status only.

## Current Position

- **Current phase:** B-1 (Foundation + Auth + Storage setup)
- **Current chunk:** C1.4 (Refresh, logout, protect, authorize)
- **Chunks done:** C0.1, C1.1, C1.2, C1.3 (owner confirmed)
- **Current step:** C1.4 ready for owner review and manual checks
- **Last completed step:** C1.3 (owner confirmed)
- **Blocked on:** nothing

## Phase Status

| Phase | Focus | Status |
|---|---|---|
| B-0 | Accounts and pre-setup | Done (owner confirmed) |
| B-1 | Foundation + Auth + Storage setup | In progress |
| B-2 | Catalog | Not started |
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

## Step Log

Format: `Phase / Step number: short result. Tested how. Notes.`

- B-0 / C0.1 setup: renamed the unborn default branch to `main`; added ignore rules for environment files, dependencies, and logs; added names-only `.env.example`; prepared the owner account/key checklist. Verified by inspecting Git ignore results and the example file. Owner confirmed this chunk.
- B-1 / C1.1 foundation: pinned Express to `4.22.3`; added the Express application skeleton, versioned health route, MongoDB-before-listening startup path, shared async wrapper, and standard global error responses. Node built-in tests pass for the health and unknown-route responses. A deliberately unreachable MongoDB URI prevents startup as required. Awaiting owner manual checks and confirmation.
- B-1 / C1.2 security, logging, validation: added Helmet, origin-whitelisted CORS, global rate limiting, NoSQL query sanitizing, HPP protection, Winston/Morgan request and error logs, and reusable Zod validation middleware. Node built-in tests pass for health, validation errors, CORS allow/block behavior, rate limiting, and log-file creation. Owner confirmed this chunk.
- B-1 / C1.3 authentication basics: added the documented User model with password hashing, soft delete, lock fields, and safe serialization; added validated register and login APIs; added stricter auth-only rate limiting. Login returns an access token, while refresh-token sessions remain in C1.4. Node built-in tests pass for registration, validation, duplicate email, login, generic credential failures, auth limiting, and password hashing. Owner confirmed this chunk.
- B-1 / approved exception: configured Swagger route discovery for Windows, added documentation for the implemented health and auth routes, mounted `/api-docs` after the existing security and logging middleware, and added `SWAGGER_UI_ORIGIN` to the CORS allow list. Tests confirm the OpenAPI paths, Swagger UI response, and allowed Swagger origin.
- B-1 / C1.4 refresh sessions and authorization: added the documented Session model with only a refresh-token hash, device information, expiry, and revocation state; login now sets the refresh token in a same-site, httpOnly cookie (secure in production). Refresh rotates that token and returns a new access token; logout revokes its session and clears the cookie. Added access-token protection, `user`/`admin` authorization, and test-only routes gated to `NODE_ENV=test`. Node built-in tests pass for token hashing, rotation, revocation, validation, protected and admin access, blocked-user rejection, and all earlier behavior. Awaiting owner manual checks and confirmation.
- B-1 / C1.4 Swagger update: documented the completed public refresh and logout APIs. The temporary test-only routes remain undocumented. Swagger specification tests now verify all five public endpoints.

## Blockers

(empty)

## Open Questions For The Owner

(empty)

## Owner Actions Needed

Things only the owner can do (create accounts, add keys to `.env`, confirm decisions).

- Set `JWT_ACCESS_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_SECRET`, `JWT_REFRESH_EXPIRES_IN`, `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX_REQUESTS`, and `SWAGGER_UI_ORIGIN` in `Backend/.env`.
