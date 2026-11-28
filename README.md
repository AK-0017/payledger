# PayLedger

A small payment API that moves money exactly once, even when a request is retried, and records every move as a double-entry ledger.

## Run it
Needs Node 20+ and PostgreSQL (Docker, or a local install with a `payledger` database).

```bash
docker compose up -d
npm install
npm test
npm start
```

Set `DATABASE_URL` to use another database. The default `postgres/postgres` login is for local development only.

## API
| Method | Path | Body |
| --- | --- | --- |
| POST | `/accounts` | `{"name":"asha"}` (`"allowNegative":true` for a funding account) |
| GET | `/accounts/:id` | |
| POST | `/transfers` | `{"from":1,"to":2,"amount":500}` plus an `Idempotency-Key` header |

Amounts are whole paise. A new transfer returns 201; a repeat returns 200 with `"replayed": true`.

This is a learning project with no authentication. Do not expose it to a network.
