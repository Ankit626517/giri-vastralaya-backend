# 06. End-to-End Flows

Each flow is the required order of events. Implementations must match.

## Auth Token Flow

1. Login succeeds, the server issues a short-lived **access token** and a **refresh token** stored in an httpOnly cookie (a hash of it is stored server-side)
2. Client sends the access token on each request
3. Access token expires, client calls refresh, server verifies the refresh token and issues a new access token
4. Logout revokes the refresh token; other devices can be revoked from the session list
5. Repeated failed logins lock the account for a while

## Email Verification Flow

1. Register, server sends a verification link with a time-limited token
2. User opens the link, server marks the email verified
3. Unverified users can browse but cannot place orders or write reviews

## Image Upload Flow (Public Images)

1. Client asks the backend for a presigned upload URL, sending file type and size
2. Backend checks type (jpg, png, webp), size (max 5 MB), and the user's permission, then returns a short-lived URL and the object key
3. Client uploads directly to S3
4. Client tells the backend the key
5. Backend verifies the object exists, creates thumbnail, medium, large, and WebP versions with `sharp`
6. Backend saves the keys in the database
7. Responses build CloudFront URLs from the keys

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
