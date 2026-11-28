import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

export class LedgerError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface TransferInput { from: number; to: number; amount: number }
export interface Transfer extends TransferInput { id: number; replayed: boolean }

const isPositiveInt = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;

export async function migrate(pool: pg.Pool): Promise<void> {
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
}

export async function createAccount(pool: pg.Pool, name: unknown, allowNegative = false) {
  if (typeof name !== 'string' || !name.trim()) throw new LedgerError(400, 'name is required');
  const { rows } = await pool.query(
    'INSERT INTO accounts (name, allow_negative) VALUES ($1, $2) RETURNING id',
    [name.trim(), allowNegative],
  );
  return getAccount(pool, Number(rows[0].id));
}

export async function getAccount(pool: pg.Pool, id: number) {
  const { rows } = await pool.query('SELECT id, name, balance FROM accounts WHERE id = $1', [id]);
  if (!rows[0]) throw new LedgerError(404, 'account not found');
  return { id: Number(rows[0].id), name: rows[0].name as string, balance: Number(rows[0].balance) };
}

/** Moves money once per idempotency key, however many times the request is sent. */
export async function transfer(pool: pg.Pool, key: string, input: TransferInput): Promise<Transfer> {
  const { from, to, amount } = input;
  if (!key || key.length > 200) throw new LedgerError(400, 'Idempotency-Key header is required (max 200 characters)');
  if (![from, to, amount].every(isPositiveInt)) throw new LedgerError(400, 'from, to and amount must be positive integers');
  if (from === to) throw new LedgerError(400, 'from and to must differ');
  const hash = createHash('sha256').update(JSON.stringify([from, to, amount])).digest('hex');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // If another request holds this key, this insert waits until it commits or rolls back.
    const claim = await client.query(
      'INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
      [key, hash],
    );
    if (claim.rowCount === 0) {
      const { rows } = await client.query(
        'SELECT request_hash, transfer_id FROM idempotency_keys WHERE key = $1', [key]);
      if (rows[0].request_hash !== hash) throw new LedgerError(422, 'key was already used for a different request');
      await client.query('COMMIT');
      return { id: Number(rows[0].transfer_id), from, to, amount, replayed: true };
    }

    // Lock both accounts in id order so opposite transfers cannot deadlock.
    const { rows: accounts } = await client.query(
      'SELECT id, balance, allow_negative FROM accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE',
      [[from, to]],
    );
    if (accounts.length !== 2) throw new LedgerError(404, 'account not found');
    const source = accounts.find((a) => Number(a.id) === from)!;
    if (!source.allow_negative && BigInt(source.balance) < BigInt(amount)) {
      throw new LedgerError(409, 'insufficient funds');
    }

    const { rows } = await client.query(
      'INSERT INTO transfers (from_account, to_account, amount) VALUES ($1, $2, $3) RETURNING id',
      [from, to, amount],
    );
    const id = Number(rows[0].id);
    await client.query(
      'INSERT INTO entries (transfer_id, account_id, amount) VALUES ($1, $2, $3), ($1, $4, $5)',
      [id, from, -amount, to, amount],
    );
    await client.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, from]);
    await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [amount, to]);
    await client.query('UPDATE idempotency_keys SET transfer_id = $1 WHERE key = $2', [id, key]);
    await client.query('COMMIT');
    return { id, from, to, amount, replayed: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
