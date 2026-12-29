import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

// Use direct (unpooled) connection for schema migrations when connected to Neon.
const migrationUrl =
  process.env['DATABASE_URL_UNPOOLED']?.trim() ||
  process.env['DATABASE_URL']?.trim();

function resolveDbCredentials() {
  if (migrationUrl) {
    return { url: migrationUrl };
  }

  const sqlHost = process.env['SQL_HOST'];
  const sqlDbName = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'] || process.env['SQL_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];

  if (!sqlHost) throw new Error('Set DATABASE_URL_UNPOOLED/DATABASE_URL or SQL_HOST in .env.');
  if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
  if (!user) throw new Error('SQL_ADMIN_USER must be set in environment variables.');
  if (!password) throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');

  const isLocal = sqlHost === 'localhost' || sqlHost === '127.0.0.1';
  return {
    host: sqlHost,
    port: Number(process.env['SQL_PORT'] || 5432),
    user,
    password,
    database: sqlDbName,
    ssl: isLocal ? false : true,
  };
}

export default defineConfig({
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: resolveDbCredentials(),
  verbose: false,
});
