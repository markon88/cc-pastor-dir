-- Professional Enrichment trial editor: a sandbox showing how the fund could
-- work if the app, not the Sheet, were the record. Treasury-only. Nothing here
-- feeds enrichment_rows, My Enrichment or the Sheet. "Start over" empties it.
-- See functions/_lib/enrichment-trial.js.

CREATE TABLE IF NOT EXISTS enrichment_trial_people (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT,
  opening_cents INTEGER NOT NULL DEFAULT 0   -- balance at the end of 2026; can be negative
);

CREATE TABLE IF NOT EXISTS enrichment_trial_ceus (
  person_id INTEGER NOT NULL,
  year      INTEGER NOT NULL,
  ceus      INTEGER NOT NULL,
  PRIMARY KEY (person_id, year)
);

-- Spending is never deleted, only voided, so the history stays whole.
CREATE TABLE IF NOT EXISTS enrichment_trial_spending (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id    INTEGER NOT NULL,
  spent_on     TEXT NOT NULL,                -- YYYY-MM-DD; its year is the fund year
  amount_cents INTEGER NOT NULL,
  note         TEXT,
  entered_by   TEXT,
  voided_by    TEXT,
  voided_at    TEXT
);

CREATE TABLE IF NOT EXISTS enrichment_trial_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER,                         -- null = the whole trial (start, rules)
  action    TEXT NOT NULL,
  by_email  TEXT,
  at        TEXT DEFAULT (datetime('now'))
);
