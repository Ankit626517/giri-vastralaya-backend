import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import { errorHandler, notFound } from '../middlewares/error-middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id-middleware.js';
import { requestLogger } from '../middlewares/request-logger-middleware.js';
import {
  corsMiddleware,
  rateLimitMiddleware,
  requestSanitizers,
} from '../middlewares/security-middleware.js';
import healthRoutes from '../routes/health-routes.js';
import authRoutes from '../routes/auth-routes.js';
import authCheckRoutes from '../routes/auth-check-routes.js';
import userRoutes from '../routes/user-routes.js';
import categoryRoutes from '../routes/category-routes.js';
import productRoutes from '../routes/product-routes.js';
import cartRoutes from '../routes/cart-routes.js';
import checkoutRoutes from '../routes/checkout-routes.js';
import orderRoutes from '../routes/order-routes.js';
import paymentRoutes from '../routes/payment-routes.js';
import webhookRoutes from '../routes/webhook-routes.js';
import wishlistRoutes from '../routes/wishlist-routes.js';
import addressRoutes from '../routes/address-routes.js';
import couponRoutes from '../routes/coupon-routes.js';
import homeRoutes from '../routes/home-routes.js';
import shippingRoutes from '../routes/shipping-routes.js';
import storeSettingsRoutes from '../routes/store-settings-routes.js';
import adminCategoryRoutes from '../routes/admin-category-routes.js';
import adminCouponRoutes from '../routes/admin-coupon-routes.js';
import adminInventoryRestorationRoutes from '../routes/admin-inventory-restoration-routes.js';
import adminNotificationRoutes from '../routes/admin-notification-routes.js';
import adminOrderRoutes from '../routes/admin-order-routes.js';
import adminProductRoutes from '../routes/admin-product-routes.js';
import adminShippingRoutes from '../routes/admin-shipping-routes.js';
import adminStoreSettingsRoutes from '../routes/admin-store-settings-routes.js';
import adminUploadRoutes from '../routes/admin-upload-routes.js';
import adminInventoryLogRoutes from '../routes/admin-inventory-log-routes.js';
import notificationRoutes from '../routes/notification-routes.js';

const app = express();

app.use(requestIdMiddleware);
app.use(requestLogger);
app.use(helmet());
app.use(corsMiddleware);
app.use(rateLimitMiddleware);
// Mount webhook routes before express.json() and requestSanitizers so raw body bytes remain intact for HMAC verification
app.use('/api/v1/webhooks', webhookRoutes);
app.use(express.json());
app.use(cookieParser());
app.use(requestSanitizers);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/health', healthRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/cart', cartRoutes);
app.use('/api/v1/checkout', checkoutRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/wishlist', wishlistRoutes);
app.use('/api/v1/addresses', addressRoutes);
app.use('/api/v1/users/me/addresses', addressRoutes);
app.use('/api/v1/coupons', couponRoutes);
app.use('/api/v1/shipping', shippingRoutes);
app.use('/api/v1/store', storeSettingsRoutes);
app.use('/api/v1/home', homeRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/admin/categories', adminCategoryRoutes);
app.use('/api/v1/admin/coupons', adminCouponRoutes);
app.use('/api/v1/admin/inventory-restorations', adminInventoryRestorationRoutes);
app.use('/api/v1/admin/notifications', adminNotificationRoutes);
app.use('/api/v1/admin/orders', adminOrderRoutes);
app.use('/api/v1/admin/products', adminProductRoutes);
app.use('/api/v1/admin/shipping', adminShippingRoutes);
app.use('/api/v1/admin/store-settings', adminStoreSettingsRoutes);
app.use('/api/v1/admin/uploads', adminUploadRoutes);
app.use('/api/v1/admin/inventory-logs', adminInventoryLogRoutes);

if (process.env.NODE_ENV === 'test') {
  app.use('/api/v1/test', authCheckRoutes);
}

app.use(notFound);
app.use(errorHandler);

export default app;
