import express from 'express';

import { errorHandler, notFound } from '../middlewares/error-middleware.js';
import healthRoutes from '../routes/health-routes.js';

const app = express();

app.use(express.json());
app.use('/api/v1/health', healthRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
