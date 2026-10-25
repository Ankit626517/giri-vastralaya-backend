# 03. Architecture and Conventions

## Layers

`Route -> Middleware -> Controller -> Service -> Model -> Database`

| Layer | Responsibility | Must not |
|---|---|---|
| Route | Defines URL and attaches middleware | Contain logic |
| Middleware | Auth check, role check, validation, rate limiting, request ID | Contain business rules |
| Controller | Reads the request, calls a service, sends the response | Call the database directly, hold business logic |
| Service | All business logic: price calculation, stock, orders, coupons, size recommendation | Know about HTTP request or response objects |
| Model | Mongoose schema, indexes, simple schema-level helpers | Call other services |

Reason: logic in one place means user APIs and admin APIs reuse it, and it is easy to test.

## Request Journey

`Client -> CORS, helmet, rate limit -> request ID -> validation -> protect (login check) -> authorize (role/permission) -> controller -> service -> model -> MongoDB -> response`
On any failure: `-> global error handler -> standard error response`.

## Folder Structure (server)

- `src/config`: environment, database, S3, Razorpay, Redis (later) setup
- `src/models`: Mongoose schemas
- `src/routes`: route definitions grouped by module, mounted under `/api/v1`
- `src/controllers`: thin request handlers
- `src/services`: business logic
- `src/middlewares`: auth, role, validation, error, rate limit, request ID
- `src/validators`: Zod schemas per module
- `src/utils`: shared helpers (error class, async wrapper, response helper, money helpers, logger)
- `src/jobs`: queue workers and cron jobs (Phase B-6)
- `src/app`: express app setup (middlewares and routes)
- `src/server`: starts the server, connects database, handles graceful shutdown
- `tests`: mirrors `src` structure
- Root: `.env.example`, lock file, lint and format config, README

Do not change this structure without the owner's approval.

## Standard Response Format

Every response has the same shape:
- Success: `success: true`, a short `message`, and `data` (plus `meta` for pagination: page, limit, total, total pages)
- Failure: `success: false`, a short `message`, optional `errors` (field-level validation problems), and an error `code`
Never include stack traces or internal details in responses.

## Errors

- One shared application error class carrying an HTTP status and a code.
- One global error handler formats all errors.
- Controllers are wrapped by the shared async wrapper so there are no repeated try and catch blocks.
- Use correct status codes: 400 validation, 401 not logged in, 403 not allowed, 404 not found, 409 conflict, 429 rate limited, 500 unexpected.

## API Conventions

- Base path: `/api/v1`
- Plural nouns: `/products`, `/orders`, `/users`
- Admin routes under `/api/v1/admin/...`
- Pagination: `page` and `limit` with sane defaults and a maximum limit
- Filtering and sorting through query params; validate them too
- Public product endpoints return only active, non-deleted products
- IDs in URLs are validated before use

## Money Rules

- Integer paise only. Helper functions convert paise to a display string at the edge (frontend), never inside storage.
- Price calculation order: subtotal, discount, coupon, shipping, tax (GST), final total. The service is the single source of truth.

## Data Rules (Summary, details in `04-database.md`)

- Order snapshots for items and address
- Soft delete for core entities
- Indexes for every field used in filters, sorts, lookups
- Timestamps on every collection

## Logging

- Request logs through morgan; app and error logs through winston
- Every request has a request ID, included in logs and error responses
- Never log secrets, tokens, passwords, or payment details

## Naming

- Files: kebab-case (example pattern: `product-service`, `order-controller`)
- Variables and functions: camelCase
- Models: PascalCase singular; collections plural
- Environment variables: UPPER_SNAKE_CASE
- Statuses and enums defined once in a shared constants location and reused

## Documentation

- Every endpoint gets API docs (Swagger) in Phase B-6; until then keep a short endpoint list in the README
- Comments explain why a decision was made, not what the code does
