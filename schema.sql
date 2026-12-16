CREATE TABLE IF NOT EXISTS allowed_emails (
  email           TEXT PRIMARY KEY,
  added_by        TEXT,
  created_at      TEXT DEFAULT (datetime('now')),
  directory_email TEXT  -- maps login email to a pastor record email when they differ
);

CREATE TABLE IF NOT EXISTS user_activity (
  email       TEXT PRIMARY KEY,
  name        TEXT,
  picture     TEXT,
  first_login TEXT DEFAULT (datetime('now')),
  last_login  TEXT DEFAULT (datetime('now')),
  last_seen   TEXT DEFAULT (datetime('now')),
  login_count INTEGER DEFAULT 0,
  open_count  INTEGER DEFAULT 0,
  app_version TEXT,
  platform    TEXT
);

CREATE TABLE IF NOT EXISTS seen_announcements (
  email           TEXT NOT NULL,
  announcement_id TEXT NOT NULL,
  seen_at         TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (email, announcement_id)
);

CREATE TABLE IF NOT EXISTS pastors (
  id             TEXT PRIMARY KEY,
  eadventist_id  TEXT,
  last_name      TEXT NOT NULL,
  first_name     TEXT NOT NULL,
  display_name   TEXT NOT NULL,
  email          TEXT,
  birthday       TEXT,
  street         TEXT,
  city           TEXT,
  state          TEXT,
  zip            TEXT,
  primary_phone  TEXT,
  active         INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS pastor_phones (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  pastor_id    TEXT NOT NULL,
  number       TEXT NOT NULL,
  mobile       INTEGER DEFAULT 0,
  confidential INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS churches (
  name       TEXT PRIMARY KEY,
  org_id     TEXT,
  org_code   TEXT,
  region     TEXT,
  street     TEXT,
  city       TEXT,
  state      TEXT,
  zip        TEXT,
  membership INTEGER
);

CREATE TABLE IF NOT EXISTS ama_groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  leader_id  TEXT,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pastor_churches (
  pastor_id        TEXT NOT NULL,
  church_org_code  TEXT NOT NULL,
  PRIMARY KEY (pastor_id, church_org_code)
);

-- Church-based AMA assignment (see migrations/016_church_ama_groups.sql) —
-- survives a pastor moving, retiring, or being replaced. Replaced the old
-- pastor-based pastor_ama_groups table (dropped in 018).
CREATE TABLE IF NOT EXISTS church_ama_groups (
  church_org_code TEXT PRIMARY KEY,
  group_id        TEXT NOT NULL
);

-- A pastor's personal AMA choice (see migrations/021_pastor_ama_preferences.sql)
-- — overrides the church-derived AMA for that pastor only, never their successor.
CREATE TABLE IF NOT EXISTS pastor_ama_preferences (
  pastor_id  TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now')),
  note       TEXT
);

-- Volunteer Lay Pastors (eAdventist office 84) and Volunteer Lay/Church Leaders
-- (office 122) — unpaid volunteer roles, kept separate from the pastors table
-- so they never appear in pastor search/listings, only on a dedicated Volunteers
-- tab and on the church detail page.
CREATE TABLE IF NOT EXISTS volunteers (
  eadventist_id   TEXT PRIMARY KEY,
  office_id       TEXT NOT NULL,
  office_name     TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  first_name      TEXT NOT NULL,
  display_name    TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  church_org_code TEXT NOT NULL
);

-- Stores data version for cache invalidation
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS sync_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_type   TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_name TEXT,
  details     TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sync_log_created ON sync_log (created_at DESC);

CREATE TABLE IF NOT EXISTS ama_meetings (
  id         TEXT PRIMARY KEY,
  group_name TEXT NOT NULL,
  date       TEXT NOT NULL,
  type       TEXT NOT NULL
);

-- Conference offering plan, one row per Sabbath — printed on the per-church
-- Sundown Calendar PDF (see migrations/019_offering_schedule.sql).
CREATE TABLE IF NOT EXISTS offering_schedule (
  sabbath_date TEXT PRIMARY KEY,  -- YYYY-MM-DD, always a Saturday
  offering     TEXT NOT NULL,
  updated_by   TEXT,
  updated_at   TEXT DEFAULT (datetime('now'))
);

-- Messages module (see migrations/023_messages.sql)
-- Who can use the Messages tab. can_send = 0 → can manage lists and write
-- drafts; can_send = 1 → can also send. ADMIN_EMAILS admins always can.
CREATE TABLE IF NOT EXISTS message_role_users (
  email      TEXT PRIMARY KEY,
  can_send   INTEGER NOT NULL DEFAULT 0,
  granted_by TEXT,
  granted_at TEXT DEFAULT (datetime('now')),
  revoked_at TEXT
);

-- Uploaded/maintained recipient lists. "All active pastors" is not stored
-- here — it's built live from the pastors table at send time.
CREATE TABLE IF NOT EXISTS message_lists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  created_by  TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS message_contacts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id      INTEGER NOT NULL,
  email        TEXT NOT NULL,
  first_name   TEXT,
  last_name    TEXT,
  organization TEXT,   -- church or school; merge field {{{organization}}}
  added_by     TEXT,
  added_at     TEXT DEFAULT (datetime('now')),
  UNIQUE (list_id, email)
);
CREATE INDEX IF NOT EXISTS idx_message_contacts_list ON message_contacts(list_id);

-- One row per message. audience is JSON: ["pastors", 3, 7] (list ids).
-- status: draft → importing (contacts uploading to Resend) → sending → sent,
-- or failed (see error).
CREATE TABLE IF NOT EXISTS message_campaigns (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  subject             TEXT NOT NULL DEFAULT '',
  body                TEXT NOT NULL DEFAULT '',
  from_name           TEXT,
  header              TEXT,  -- banner text; blank = sender name (migrations/024)
  reply_to            TEXT,
  audience            TEXT NOT NULL DEFAULT '[]',
  status              TEXT NOT NULL DEFAULT 'draft',
  recipient_count     INTEGER,
  resend_segment_id   TEXT,
  resend_import_id    TEXT,
  resend_broadcast_id TEXT,
  error               TEXT,
  created_by          TEXT,
  created_at          TEXT DEFAULT (datetime('now')),
  updated_by          TEXT,
  updated_at          TEXT DEFAULT (datetime('now')),
  sent_by             TEXT,
  sent_at             TEXT,
  parent_campaign_id  INTEGER,  -- set on a follow-up; see message_recipients
  followup_number     INTEGER,
  remind_after_days   INTEGER NOT NULL DEFAULT 0,  -- nudge the sender after N days; 0 = none
  reminded_at         TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_message_campaigns_followup
  ON message_campaigns(parent_campaign_id, followup_number) WHERE parent_campaign_id IS NOT NULL;

-- Who each message went to and who has responded. A follow-up has no rows of
-- its own: its links record against the parent message.
CREATE TABLE IF NOT EXISTS message_recipients (
  campaign_id   INTEGER NOT NULL,
  email         TEXT NOT NULL,      -- lowercased
  first_name    TEXT,
  last_name     TEXT,
  organization  TEXT,
  token         TEXT NOT NULL UNIQUE,
  responded_at  TEXT,
  responded_via TEXT,               -- 'button' | 'manual'
  marked_by     TEXT,               -- who ticked them off, for 'manual'
  PRIMARY KEY (campaign_id, email)
);

-- Professional Enrichment (see migrations/026_enrichment.sql)
CREATE TABLE IF NOT EXISTS enrichment_treasury_users (
  email      TEXT PRIMARY KEY,
  granted_by TEXT,
  granted_at TEXT DEFAULT (datetime('now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS enrichment_rows (
  row_number         INTEGER PRIMARY KEY,
  sheet_name         TEXT NOT NULL,
  name_key           TEXT NOT NULL,
  sheet_email        TEXT,
  sheet_eadventist_id TEXT,
  match_email        TEXT,
  pastor_id          TEXT,
  match_method       TEXT,
  match_problem      TEXT,
  max_balance_cents  INTEGER,
  year_ceu_completed TEXT,
  years_json         TEXT NOT NULL,
  extra_json         TEXT,
  synced_at          TEXT NOT NULL,
  office_worker      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_enrichment_rows_email ON enrichment_rows(match_email);

CREATE TABLE IF NOT EXISTS enrichment_links (
  name_key  TEXT PRIMARY KEY,
  email     TEXT NOT NULL,
  linked_by TEXT,
  linked_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS enrichment_sync_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at    TEXT DEFAULT (datetime('now')),
  source        TEXT,
  trigger_type  TEXT,
  status        TEXT NOT NULL,
  row_count     INTEGER,
  matched_count INTEGER,
  error         TEXT,
  run_by        TEXT
);

-- Professional Enrichment record (see migrations/028_enrichment_record.sql)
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
