# How it works

1. **One transaction per request.** The key, transfer, ledger rows and balances commit together or not at all.
2. **Idempotency.** The key is a primary key. A second request with the same key waits for the first, then gets the stored transfer.
3. **Request hash.** Stops one key being reused for a different payment.
4. **Row locks.** `FOR UPDATE` makes concurrent spends queue, so balances cannot be overdrawn.
5. **Lock order.** Accounts are always locked by id, which prevents deadlocks.
6. **Double entry.** All ledger rows add up to zero.

## Try changing
- Add `GET /accounts/:id/entries` for a statement.
- Remove `ORDER BY id` and see what the tests do.
- Add expiry for old idempotency keys.
