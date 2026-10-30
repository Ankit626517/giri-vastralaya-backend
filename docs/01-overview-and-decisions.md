# 01. Overview and Decisions

## What We Are Building

A modern, mobile-first **clothing e-commerce platform** (men, women, ethnic wear, streetwear) for Indian customers.

Three apps:
- `server`: backend API (this pack focuses on it)
- `client`: customer website (React, Vite, Tailwind)
- `admin`: admin panel (React, Vite, Tailwind)

## Unique Selling Point (Built Last)

- **Size Recommendation:** user enters height, weight, body type, fit preference; the site suggests the best size per product.
- **AI Virtual Try-On:** user uploads a photo and sees the clothing on themselves (Gemini).

These are built in Phase B-7, after the core store works.

## Customer Features (What The Backend Must Support)

- Accounts: register, login, Google login, profile, saved addresses, body measurements
- Browse: categories, product listing with filters (size, color, price, gender, brand, rating), sorting, search, pagination
- Product detail: multiple images, color and size variants with stock, size chart, reviews with fit feedback
- Cart, wishlist, coupons
- Checkout with online payment (Razorpay) or COD
- Orders: history, tracking timeline, cancel, return and exchange
- Emails for key events

## Admin Features

- Dashboard: revenue, orders, customers, top products, low stock
- Product, category, inventory (variants) management
- Orders: status updates, returns, refunds
- Customers, coupons, banners, settings
- Admin roles and audit log

## Approved Decisions

| Topic | Decision |
|---|---|
| Language | JavaScript on Node.js LTS |
| Validation | Zod |
| Database | MongoDB Atlas with Mongoose |
| Auth | JWT access token + refresh token in httpOnly cookie, bcrypt |
| Storage | AWS S3 + CloudFront, direct multipart uploads via multer in memory, `sharp` for resizing in backend |
| Search | MongoDB text index first |
| Payments | Razorpay (online) + COD |
| Shipping | Manual status updates first, Shiprocket later |
| Cache and queue | Redis and BullMQ, introduced in Phase B-6 |
| AI | Gemini API for try-on, introduced in Phase B-7 |
| Money | Integer paise everywhere |
| Delivery order | Phase-wise, one phase at a time, no dates |

## Build Order

B-0 setup, B-1 foundation and auth, B-2 catalog, B-3 shopping, B-4 orders and payments, B-5 reviews and admin APIs, B-6 Redis and quality, B-7 USP, B-8 deploy, B-9 extras.

Reason for the order: each phase unlocks a matching part of the frontend, and nothing is left half-built.

## Non-Goals For Now

- Multi-vendor marketplace
- Mobile native apps
- Multi-language backend content (the frontend may add Hindi UI later)
- Anything marked Version 2 in Phase B-9 before launch
