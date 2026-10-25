import express from 'express';
import helmet from 'helmet';

import { errorHandler, notFound } from '../middlewares/error-middleware.js';
import { requestLogger } from '../middlewares/request-logger-middleware.js';
import {
  corsMiddleware,
  rateLimitMiddleware,
  requestSanitizers,
} from '../middlewares/security-middleware.js';
import healthRoutes from '../routes/health-routes.js';

const app = express();

app.use(requestLogger);
app.use(helmet());
app.use(corsMiddleware);
app.use(rateLimitMiddleware);
app.use(express.json());
app.use(requestSanitizers);
app.use('/api/v1/health', healthRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
