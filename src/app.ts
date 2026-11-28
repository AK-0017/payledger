import { createServer, type IncomingMessage } from 'node:http';
import type pg from 'pg';
import { createAccount, getAccount, transfer, LedgerError } from './ledger.ts';

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new LedgerError(413, 'request body too large');
  }
  try {
    const value = JSON.parse(body);
    if (value && typeof value === 'object') return value;
  } catch { /* reported below */ }
  throw new LedgerError(400, 'body must be a JSON object');
}

export function createApp(pool: pg.Pool) {
  return createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      const path = (req.url ?? '/').split('?')[0];
      const account = /^\/accounts\/(\d{1,15})$/.exec(path);
      if (req.method === 'GET' && account) return send(200, await getAccount(pool, Number(account[1])));
      if (req.method === 'POST' && path === '/accounts') {
        const body = await readJson(req);
        return send(201, await createAccount(pool, body.name, body.allowNegative === true));
      }
      if (req.method === 'POST' && path === '/transfers') {
        const body = await readJson(req);
        const key = String(req.headers['idempotency-key'] ?? '');
        const result = await transfer(pool, key, body as never);
        return send(result.replayed ? 200 : 201, result);
      }
      send(404, { error: 'not found' });
    } catch (error) {
      if (error instanceof LedgerError) return send(error.status, { error: error.message });
      console.error(error);
      send(500, { error: 'internal error' });
    }
  });
}
