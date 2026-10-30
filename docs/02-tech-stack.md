# 02. Tech Stack (What, Why, When)

Only the technologies below are approved. Adding anything else needs the owner's approval (see `AGENTS.md`).

| Tech | What it is | Why we use it | Phase |
|---|---|---|---|
| Node.js (LTS) | JavaScript runtime | Part of MERN, owner knows it | B-1 |
| Express.js | Web framework | Simple routing and middleware | B-1 |
| MongoDB Atlas + Mongoose | Cloud database + schema layer | Flexible data for product variants, free tier | B-1 |
| Zod | Input validation | Every request is checked before it reaches the database | B-1 |
| JWT (access + refresh) | Token-based login | Stateless auth; short-lived access token, refresh token renews it | B-1 |
| bcrypt | Password hashing | Passwords are never stored in plain text | B-1 |
| Nodemailer (Gmail SMTP or Resend) | Sending email | Verification, reset, order emails | B-1 |
| helmet, cors, express-rate-limit, express-mongo-sanitize, hpp | Security middleware | Protects against common web attacks and brute force | B-1 |
| morgan + winston | Logging | Request logs and error logs for debugging | B-1 |
| AWS S3 | File storage | Cheap and scalable for images and private files | B-1 onward |
| CloudFront | CDN | Fast global image delivery; keeps the bucket private | B-1 |
| multer | Multipart handling in memory | Direct image upload flow with early Content-Length and concurrency gates | B-2 |
| sharp | Image processing | Creates thumbnail, medium, large, and WebP versions after upload | B-2 |
| Razorpay | Payment gateway | UPI, cards, netbanking in India; test mode available | B-4 |
| PDFKit (or similar) | PDF generation | GST invoice | B-4 |
| Redis (Upstash or Redis Cloud) | In-memory store | Caching, rate limit store, token blacklist, short-lived codes | B-6 |
| BullMQ | Job queue on Redis | Background jobs: emails, cron jobs, try-on | B-6 |
| Swagger (OpenAPI) | API documentation | Documents every endpoint for the frontend and for future work | B-6 |
| Jest + Supertest | Testing | Automated tests for critical flows | B-6 (basic tests earlier) |
| Gemini API | Google AI model | Virtual try-on image generation | B-7 |
| Docker + GitHub Actions | Container + CI/CD | Same environment everywhere, automated test and deploy | B-8 |
| Sentry | Error tracking | Production errors visible immediately | B-8 |

## Environment Variables (Names Only, No Values)

Keep `.env.example` in sync. Groups:

- App: environment name, port, client URL, admin URL
- Database: MongoDB connection string
- Auth: access token secret, refresh token secret, token lifetimes, Google client ID and secret
- Email: provider settings and sender address
- AWS: region, bucket names, access key, secret key, CloudFront domain
- Razorpay: key ID, key secret, webhook secret
- Redis: connection URL (Phase B-6)
- Gemini: API key (Phase B-7)
- Sentry: DSN (Phase B-8)

## Version Rules

- Use current stable LTS or stable releases. Pin versions through the lock file.
- Do not install packages "just in case". Each package must be used by a current step.
