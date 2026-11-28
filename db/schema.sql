CREATE TABLE IF NOT EXISTS accounts (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name           TEXT    NOT NULL,
  balance        BIGINT  NOT NULL DEFAULT 0,        -- in paise
  allow_negative BOOLEAN NOT NULL DEFAULT FALSE,    -- true only for funding accounts
  CHECK (allow_negative OR balance >= 0)
);

CREATE TABLE IF NOT EXISTS transfers (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_account BIGINT NOT NULL REFERENCES accounts(id),
  to_account   BIGINT NOT NULL REFERENCES accounts(id),
  amount       BIGINT NOT NULL CHECK (amount > 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_account <> to_account)
);

-- Double entry: every transfer writes one negative and one positive row.
CREATE TABLE IF NOT EXISTS entries (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES transfers(id),
  account_id  BIGINT NOT NULL REFERENCES accounts(id),
  amount      BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key          TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  transfer_id  BIGINT REFERENCES transfers(id)
);
