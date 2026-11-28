import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../src/app.ts';
import { createAccount, getAccount, migrate, transfer } from '../src/ledger.ts';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/payledger',
});
const run = Date.now();
let bank: number, asha: number, ravi: number;

before(async () => {
  await migrate(pool);
  bank = (await createAccount(pool, 'bank', true)).id;
  asha = (await createAccount(pool, 'asha')).id;
  ravi = (await createAccount(pool, 'ravi')).id;
  await transfer(pool, `fund-${run}`, { from: bank, to: asha, amount: 1000 });
});
after(() => pool.end());

test('20 simultaneous retries move money once', async () => {
  const results = await Promise.all(
    Array.from({ length: 20 }, () => transfer(pool, `retry-${run}`, { from: asha, to: ravi, amount: 100 })),
  );
  assert.equal(results.filter((r) => !r.replayed).length, 1);
  assert.equal(new Set(results.map((r) => r.id)).size, 1);
  assert.equal((await getAccount(pool, asha)).balance, 900);
});

test('reusing a key for a different request is rejected', async () => {
  await assert.rejects(transfer(pool, `retry-${run}`, { from: asha, to: ravi, amount: 5 }), { status: 422 });
});

test('concurrent spending cannot overdraw', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 15 }, (_, i) => transfer(pool, `spend-${run}-${i}`, { from: asha, to: ravi, amount: 100 })),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 9);
  assert.equal((await getAccount(pool, asha)).balance, 0);
});

test('a failed transfer can be retried with the same key', async () => {
  const input = { from: asha, to: ravi, amount: 50 };
  await assert.rejects(transfer(pool, `later-${run}`, input), { status: 409 });
  await transfer(pool, `topup-${run}`, { from: bank, to: asha, amount: 50 });
  assert.equal((await transfer(pool, `later-${run}`, input)).replayed, false);
});

test('opposite transfers do not deadlock and the ledger sums to zero', async () => {
  await transfer(pool, `seed-${run}`, { from: bank, to: asha, amount: 500 });
  await Promise.all(Array.from({ length: 20 }, (_, i) =>
    transfer(pool, `cross-${run}-${i}`,
      i % 2 ? { from: asha, to: ravi, amount: 10 } : { from: ravi, to: asha, amount: 10 })));
  const { rows } = await pool.query('SELECT COALESCE(SUM(amount), 0) AS total FROM entries');
  assert.equal(Number(rows[0].total), 0);
});

test('HTTP API validates input', async () => {
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const noKey = await fetch(`${url}/transfers`, { method: 'POST', body: JSON.stringify({ from: asha, to: ravi, amount: 1 }) });
  const badBody = await fetch(`${url}/accounts`, { method: 'POST', body: 'nope' });
  const missing = await fetch(`${url}/accounts/999999999`);
  assert.deepEqual([noKey.status, badBody.status, missing.status], [400, 400, 404]);
  server.close();
});
