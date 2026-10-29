
import app from '../app/app.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { getPort, validateRequiredEnv } from '../config/env.js';
import logger from '../utils/logger.js';

export const createGracefulShutdownHandler = (server, options = {}) => {
  const timeoutMs = options.timeoutMs ?? 10000;
  const disconnectDb = options.disconnectDb ?? disconnectDatabase;
  const exitProcess = options.exitProcess ?? ((code) => process.exit(code));
  const serverLogger = options.logger ?? logger;
  let isShuttingDown = false;

  return async (signal) => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    serverLogger.info(`Received ${signal}. Starting graceful shutdown...`);

    const forceTimer = setTimeout(() => {
      serverLogger.error(`Graceful shutdown timed out after ${timeoutMs}ms. Forcing exit.`);
      exitProcess(1);
    }, timeoutMs);

    if (typeof forceTimer.unref === 'function') {
      forceTimer.unref();
    }

    try {
      if (server && typeof server.close === 'function') {
        await new Promise((resolve, reject) => {
          server.close((error) => {
            if (error) {
              return reject(error);
            }
            resolve();
          });
        });
        serverLogger.info('HTTP server closed successfully.');
      }

      await disconnectDb();
      serverLogger.info('Database disconnected successfully.');

      clearTimeout(forceTimer);
      serverLogger.info('Graceful shutdown completed successfully.');
      exitProcess(0);
    } catch (error) {
      clearTimeout(forceTimer);
      serverLogger.error(`Error during graceful shutdown: ${error.message}`);
      exitProcess(1);
    }
  };
};

export const startServer = async () => {
  validateRequiredEnv();
  await connectDatabase();

  const port = getPort();

  const server = app.listen(port, () => {
    console.log('\n========================================');
    console.log('🚀 Server started successfully!');
    console.log(`🌐 Server URL: http://localhost:${port}`);
    console.log(`📡 Port: ${port}`);
    console.log(`🟢 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('========================================\n');
  });

  const handleShutdown = createGracefulShutdownHandler(server);

  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));

  return server;
};

if (process.env.NODE_ENV !== 'test') {
  startServer().catch((error) => {
    console.error('\n❌ Server could not start.');
    console.error('Reason:', error.message);
    process.exitCode = 1;
  });
}

