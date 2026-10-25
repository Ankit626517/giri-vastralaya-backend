
import app from '../app/app.js';
import { connectDatabase } from '../config/database.js';
import { getPort } from '../config/env.js';

const startServer = async () => {
  await connectDatabase();

  const port = getPort();

  app.listen(port, () => {
    console.log('\n========================================');
    console.log('🚀 Server started successfully!');
    console.log(`🌐 Server URL: http://localhost:${port}`);
    console.log(`📡 Port: ${port}`);
    console.log(`🟢 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('========================================\n');
  });
};

startServer().catch((error) => {
  console.error('\n❌ Server could not start.');
  console.error('Reason:', error.message);
  process.exitCode = 1;
});
