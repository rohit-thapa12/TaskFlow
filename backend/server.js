import { createApp } from './src/app.js';
import { connectDatabase } from './src/config/db.js';

const { PORT = 4000, MONGODB_URI, JWT_SECRET, NODE_ENV, TRUST_PROXY = 0 } = process.env;

try {
  if (!MONGODB_URI) throw new Error('MONGODB_URI is missing. Copy .env.example to .env first.');
  if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. See .env.example.');
  }

  const { host, name } = await connectDatabase(MONGODB_URI);
  console.log(`Connected to MongoDB: database "${name}" on ${host}`);

  const app = createApp({
    jwtSecret: JWT_SECRET,
    production: NODE_ENV === 'production',
    trustProxy: Number(TRUST_PROXY),
  });

  app.listen(PORT, (err) => {
    if (err) {
      console.error(`TaskFlow could not start: ${err.message}`);
      process.exit(1);
    }
    console.log(`TaskFlow is running at http://localhost:${PORT}`);
  });
} catch (err) {
  console.error(`TaskFlow could not start: ${err.message}`);
  process.exit(1);
}
