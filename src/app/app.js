import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import swaggerUi from 'swagger-ui-express';
import swaggerSpec from '../config/swagger.js';

import { errorHandler, notFound } from '../middlewares/error-middleware.js';
import { requestLogger } from '../middlewares/request-logger-middleware.js';
import {
  corsMiddleware,
  rateLimitMiddleware,
  requestSanitizers,
} from '../middlewares/security-middleware.js';
import healthRoutes from '../routes/health-routes.js';
import authRoutes from '../routes/auth-routes.js';
import authCheckRoutes from '../routes/auth-check-routes.js';

const app = express();

app.use(requestLogger);
app.use(helmet());
app.use(corsMiddleware);
app.use(rateLimitMiddleware);
app.use(express.json());
app.use(cookieParser());
app.use(requestSanitizers);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/health', healthRoutes);

if (process.env.NODE_ENV === 'test') {
  app.use('/api/v1/test', authCheckRoutes);
}

app.use(notFound);
app.use(errorHandler);

export default app;
