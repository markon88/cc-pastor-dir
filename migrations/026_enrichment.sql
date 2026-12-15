-- Professional Enrichment: each person's enrichment-fund balance, read from
-- Treasury's Google Sheet ("For App" tab). Treasury owns the data; the app
-- only reads it and never writes back. See functions/_lib/enrichment.js.

-- Treasury users see every row. Owners (ENRICHMENT_OWNER_EMAILS env var, i.e.
-- the treasurer) manage this list; app admins (ADMIN_EMAILS) can't grant it
-- and get no access from being admins.
CREATE TABLE IF NOT EXISTS enrichment_treasury_users (
  email      TEXT PRIMARY KEY,      -- lowercased
  granted_by TEXT,
  granted_at TEXT DEFAULT (datetime('now')),
  revoked_at TEXT
);

-- The latest copy of the For App tab, one row per sheet row. Each sync
-- replaces the whole table in one batch.
CREATE TABLE IF NOT EXISTS enrichment_rows (
  row_number         INTEGER PRIMARY KEY,  -- sheet row (header = 1)
  sheet_name         TEXT NOT NULL,
  name_key           TEXT NOT NULL,        -- normalized name, for manual links
  sheet_email        TEXT,                 -- EMAIL column, if the tab has one
  sheet_eadventist_id TEXT,                -- eAdventist ID column, if any
  match_email        TEXT,                 -- lowercased login/directory email this row belongs to
  pastor_id          TEXT,                 -- pastors.id when the person is in the directory
  match_method       TEXT,                 -- 'eadventist_id' | 'email' | 'manual' | 'name'
  match_problem      TEXT,                 -- why it didn't match, when match_email is null
  max_balance_cents  INTEGER,
  year_ceu_completed TEXT,                 -- raw; meaning unconfirmed, no logic built on it
  years_json         TEXT NOT NULL,        -- {"2027":{"balance":65000,"ceu":false}, …} in cents
  extra_json         TEXT,                 -- any columns the app doesn't know yet
  synced_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_enrichment_rows_email ON enrichment_rows(match_email);

-- Treasury's hand-made links from a sheet name to a person's email, for rows
-- the automatic matching can't place (staff who aren't in the directory,
-- two pastors with the same name, spelling differences). Survives syncs.
CREATE TABLE IF NOT EXISTS enrichment_links (
  name_key  TEXT PRIMARY KEY,
  email     TEXT NOT NULL,
  linked_by TEXT,
  linked_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS enrichment_sync_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at    TEXT DEFAULT (datetime('now')),
  source        TEXT,                 -- 'sheet' | 'sample'
  trigger_type  TEXT,                 -- 'cron' | 'manual'
  status        TEXT NOT NULL,        -- 'ok' | 'error'
  row_count     INTEGER,
  matched_count INTEGER,
  error         TEXT,
  run_by        TEXT
);
