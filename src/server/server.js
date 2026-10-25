import app from '../app/app.js';
import { connectDatabase } from '../config/database.js';
import { getPort } from '../config/env.js';

const startServer = async () => {
  await connectDatabase();

  app.listen(getPort());
};

startServer().catch(() => {
  process.stderr.write('Server could not start because configuration or database connection failed.\n');
  process.exitCode = 1;
});
