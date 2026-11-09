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
import homeRoutes from '../routes/home-routes.js';
import adminCategoryRoutes from '../routes/admin-category-routes.js';
import adminProductRoutes from '../routes/admin-product-routes.js';
import adminUploadRoutes from '../routes/admin-upload-routes.js';
import adminInventoryLogRoutes from '../routes/admin-inventory-log-routes.js';

const app = express();

app.use(requestIdMiddleware);
app.use(requestLogger);
app.use(helmet());
app.use(corsMiddleware);
app.use(rateLimitMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(requestSanitizers);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/health', healthRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/home', homeRoutes);
app.use('/api/v1/admin/categories', adminCategoryRoutes);
app.use('/api/v1/admin/products', adminProductRoutes);
app.use('/api/v1/admin/uploads', adminUploadRoutes);
app.use('/api/v1/admin/inventory-logs', adminInventoryLogRoutes);

if (process.env.NODE_ENV === 'test') {
  app.use('/api/v1/test', authCheckRoutes);
}

app.use(notFound);
app.use(errorHandler);

export default app;
