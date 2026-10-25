
import swaggerJsdoc from 'swagger-jsdoc';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Giri Vastralaya API',
      version: '1.0.0',
      description: 'API documentation for Girigiri Vastralaya Backend',
    },
    servers: [
      {
        url: '/',
        description: 'Current server',
      },
    ],
  },
  apis: [path.resolve(currentDirectory, '../routes/**/*.js').replaceAll('\\', '/')],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);

export default swaggerSpec;
