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

## Price Calculation Flow

`Cart items (live prices) -> subtotal -> product discounts -> coupon -> shipping (from settings) -> tax (GST) -> final total`
All values in paise. The same service is used by the cart view, the checkout preview, and order creation.

## Order and Payment Flow (Online Payment)

1. User starts checkout; client sends cart, address ID, and an idempotency key
2. Backend validates cart, address, stock, and recalculates the price
3. Backend creates the order with status pending payment (snapshots saved)
4. Backend creates a Razorpay order and returns its details
5. User pays in the Razorpay checkout
6. Client sends the payment result; backend **verifies the signature**
7. Razorpay webhook arrives; backend verifies its signature and ignores events already processed
8. On confirmed success, in **one transaction**: mark payment paid, atomically reduce stock (fail safely if stock is gone), write inventory logs, mark coupon used, set order confirmed, clear the cart
9. Queue the confirmation email
10. On failure or expiry: order stays unpaid and is auto-cancelled later; no stock was reduced

## COD Flow

1. Same validation as above, plus COD limit and serviceability checks
2. Order is confirmed with payment status COD pending
3. Stock reduces in a transaction at confirmation
4. Payment is marked collected when the order is delivered

## Order Status Flow

`placed -> confirmed -> packed -> shipped -> out for delivery -> delivered`
- Only admins change status (until a courier integration exists)
- Every change adds a timeline entry and an audit log entry
- Status never moves backward
- Cancel allowed only before shipped; stock is restored with an inventory log entry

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
