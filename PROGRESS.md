# PROGRESS.md

The agent updates this file after every step. The owner reads it to see the state of the project.
No dates or deadlines here. Order and status only.

## Current Position

- **Current phase:** B-1 (Foundation + Auth + Storage setup)
- **Current chunk:** C1.2 (security middleware, logging, validation)
- **Chunks done:** C0.1, C1.1 (owner confirmed)
- **Current step:** C1.2 ready for owner review and manual checks
- **Last completed step:** C1.1 (owner confirmed)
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
- B-1 / C1.2 security, logging, validation: added Helmet, origin-whitelisted CORS, global rate limiting, NoSQL query sanitizing, HPP protection, Winston/Morgan request and error logs, and reusable Zod validation middleware. Node built-in tests pass for health, validation errors, CORS allow/block behavior, rate limiting, and log-file creation. Awaiting owner manual checks and confirmation.

## Blockers

(empty)

## Open Questions For The Owner

(empty)

## Owner Actions Needed

Things only the owner can do (create accounts, add keys to `.env`, confirm decisions).

- Set `CLIENT_URL`, `ADMIN_URL`, `RATE_LIMIT_WINDOW_MS`, and `RATE_LIMIT_MAX_REQUESTS` in `Backend/.env`, then complete the C1.2 manual checks.
