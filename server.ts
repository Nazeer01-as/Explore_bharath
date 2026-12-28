import 'dotenv/config';
import { createApp } from './src/server/app.ts';
import { ensureHeritageDataSeeded } from './src/server/db/repository.ts';

// A flag rather than `NODE_ENV=... ` in package.json, so `npm start` also works on Windows.
if (process.argv.includes('--production')) process.env.NODE_ENV = 'production';

const PORT = Number(process.env.PORT || 3000);

createApp()
  .then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Explore Barath server listening on http://localhost:${PORT}`);
      // Load the catalogue up front so the first visitor does not wait for seeding.
      ensureHeritageDataSeeded().catch(() => {
        console.error('Database is not ready. Check the SQL_* settings in .env and run: npm run db:push');
      });
    });
  })
  .catch((err) => {
    console.error('Failed to start Explore Barath server:', err);
    process.exit(1);
  });
