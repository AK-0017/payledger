import pg from 'pg';
import { createApp } from './app.ts';
import { migrate } from './ledger.ts';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/payledger',
});
await migrate(pool);
const port = Number(process.env.PORT ?? 3000);
// Local demo only: there is no authentication, so listen on this machine alone.
createApp(pool).listen(port, '127.0.0.1', () => console.log(`PayLedger on http://localhost:${port}`));
