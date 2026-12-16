-- Professional Enrichment: the app is the record (decided December 2026; there
-- is no Treasury Sheet behind it any more). Replaces the trial editor's
-- enrichment_trial_* tables, which nothing reads now. enrichment_rows is only
-- the last uploaded CSV, used once to load starting balances.
-- See functions/_lib/enrichment-record.js for the fund math.

CREATE TABLE IF NOT EXISTS enrichment_people (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT,                        -- lowercased sign-in/directory email
  opening_cents INTEGER NOT NULL DEFAULT 0,  -- 2026 starting balance; can be negative
  created_at    TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_enrichment_people_email ON enrichment_people(email) WHERE email IS NOT NULL;

-- Who needs CEUs, from a year on. No row = required (pastors). Office workers
-- get required = 0. Dated so a change of job never rewrites earlier years.
CREATE TABLE IF NOT EXISTS enrichment_ceu_rules (
  person_id INTEGER NOT NULL,
  from_year INTEGER NOT NULL,
  required  INTEGER NOT NULL,
  PRIMARY KEY (person_id, from_year)
);

-- A row = Treasury confirmed that year's CEUs. No partials, no banking.
CREATE TABLE IF NOT EXISTS enrichment_ceus (
  person_id INTEGER NOT NULL,
  year      INTEGER NOT NULL,
  marked_by TEXT,
  marked_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (person_id, year)
);

-- Spending is never deleted, only voided, so the history stays whole.
CREATE TABLE IF NOT EXISTS enrichment_spending (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id    INTEGER NOT NULL,
  spent_on     TEXT NOT NULL,                -- YYYY-MM-DD; its year is the fund year
  amount_cents INTEGER NOT NULL,
  note         TEXT NOT NULL,
  entered_by   TEXT,
  entered_at   TEXT DEFAULT (datetime('now')),
  voided_by    TEXT,
  voided_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_enrichment_spending_person ON enrichment_spending(person_id, spent_on);

-- The yearly accrual, by the year it takes effect.
CREATE TABLE IF NOT EXISTS enrichment_accruals (
  from_year    INTEGER PRIMARY KEY,
  amount_cents INTEGER NOT NULL,
  set_by       TEXT,
  set_at       TEXT DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO enrichment_accruals (from_year, amount_cents) VALUES (0, 50000), (2027, 65000);

CREATE TABLE IF NOT EXISTS enrichment_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER,                         -- null = everyone (load, accruals)
  action    TEXT NOT NULL,
  by_email  TEXT,
  at        TEXT DEFAULT (datetime('now'))
);

-- month is set only for the scheduled monthly backup, so each goes out once.
CREATE TABLE IF NOT EXISTS enrichment_backups (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  month    TEXT UNIQUE,                      -- YYYY-MM
  sent_to  TEXT,
  status   TEXT NOT NULL,                    -- 'sending' | 'sent' | 'failed'
  error    TEXT,
  by_email TEXT,
  at       TEXT DEFAULT (datetime('now'))
);

-- From the uploaded CSV: 1 = office worker, 0 = pastor, null = not marked.
ALTER TABLE enrichment_rows ADD COLUMN office_worker INTEGER;
