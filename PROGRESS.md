# PROGRESS.md

The agent updates this file after every step. The owner reads it to see the state of the project.
No dates or deadlines here. Order and status only.

## Current Position

- **Current phase:** B-1 (Foundation + Auth + Storage setup)
- **Current chunk:** C1.1 (server skeleton, database connection, error handling)
- **Chunks done:** none
- **Current step:** C1.1 ready for owner review and MongoDB startup check
- **Last completed step:** C0.1 (owner confirmed by starting C1.1)
- **Blocked on:** local `MONGODB_URI` is required to start the server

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

- B-0 / C0.1 setup: renamed the unborn default branch to `main`; added ignore rules for environment files, dependencies, and logs; added names-only `.env.example`; prepared the owner account/key checklist. Verified by inspecting Git ignore results and the example file. The `dev` branch requires the repository's first commit before Git can create it. Awaiting owner completion of local accounts and `.env`.
- B-1 / C1.1 foundation: added the Express application skeleton, versioned health route, MongoDB-before-listening startup path, and standard global error responses. Added health and unknown-route tests. Automated HTTP tests run locally; owner must add a reachable `MONGODB_URI` and valid `PORT` to verify full server startup.

## Blockers

- Local `MONGODB_URI` and `PORT` values are required to start the server.

## Open Questions For The Owner

(empty)

## Owner Actions Needed

Things only the owner can do (create accounts, add keys to `.env`, confirm decisions).

- Create MongoDB Atlas access and add `MONGODB_URI` to the local `.env`.
- Create AWS S3, CloudFront, and least-privilege IAM credentials; add the `AWS_*` and `CLOUDFRONT_DOMAIN` variables to the local `.env`.
- Create Razorpay test and webhook credentials; add the `RAZORPAY_*` variables to the local `.env`.
- Create Google OAuth credentials; add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the local `.env`.
- Create email-provider credentials; add the `EMAIL_*` variables to the local `.env`.
- Add the remaining names in `.env.example` when their scheduled phases need them; do not commit `.env`.
- Create the `dev` branch from `main` after the repository's initial commit.
- Add `PORT` and `MONGODB_URI` to the local `.env` before running the server.
