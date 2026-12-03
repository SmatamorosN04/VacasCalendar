import { db } from './connection.js';

export function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'EMPLOYEE')) DEFAULT 'EMPLOYEE',
      is_generalist INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT '#2563eb',
      color_confirmed INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      current_balance REAL NOT NULL DEFAULT 0.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      monthly_accrual_days REAL NOT NULL DEFAULT 2.5,
      count_mode TEXT NOT NULL CHECK (count_mode IN ('BUSINESS_DAYS', 'CALENDAR_DAYS')) DEFAULT 'BUSINESS_DAYS',
      allow_negative_balance INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vacation_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      leave_type TEXT NOT NULL CHECK (leave_type IN ('VACATION', 'DAY_OFF', 'COMPENSATORY')) DEFAULT 'VACATION',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      calculated_days REAL NOT NULL,
      charged_days REAL NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('SCHEDULED', 'CANCELLED')) DEFAULT 'SCHEDULED',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vacation_days_lock (
      locked_date TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      request_id INTEGER NOT NULL REFERENCES vacation_requests(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL CHECK (leave_type IN ('VACATION', 'DAY_OFF', 'COMPENSATORY')) DEFAULT 'VACATION',
      PRIMARY KEY (locked_date, user_id)
    );

    CREATE TABLE IF NOT EXISTS balance_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      movement_type TEXT NOT NULL CHECK (
        movement_type IN ('MONTHLY_ACCRUAL', 'VACATION_USED', 'VACATION_REFUND', 'MANUAL_ADJUSTMENT')
      ),
      days_delta REAL NOT NULL,
      balance_after REAL NOT NULL,
      reference_period TEXT,
      request_id INTEGER REFERENCES vacation_requests(id),
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_monthly_accrual
      ON balance_ledger(user_id, reference_period)
      WHERE movement_type = 'MONTHLY_ACCRUAL';

    CREATE INDEX IF NOT EXISTS idx_ledger_user ON balance_ledger(user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_requests_user ON vacation_requests(user_id, start_date DESC);
  `);

  const userColumns = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  const colNames = new Set(userColumns.map((c) => c.name));

  if (!colNames.has('is_generalist')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_generalist INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!colNames.has('color')) {
    db.exec(`ALTER TABLE users ADD COLUMN color TEXT NOT NULL DEFAULT '#2563eb';`);
  }
  if (!colNames.has('color_confirmed')) {
    db.exec(`ALTER TABLE users ADD COLUMN color_confirmed INTEGER NOT NULL DEFAULT 0;`);
  }
}