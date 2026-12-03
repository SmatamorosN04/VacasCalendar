import { db } from './connection.js';

export function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('SUPERADMIN', 'ADMIN', 'EMPLOYEE')) DEFAULT 'EMPLOYEE',
      area_id INTEGER REFERENCES areas(id),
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
      area_id INTEGER REFERENCES areas(id),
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

  // 1. Asegurar área inicial por defecto ("Tecnología de la Información")
  db.prepare(`
    INSERT OR IGNORE INTO areas (id, name, code, description, is_active)
    VALUES (1, 'Tecnología de la Información', 'TI', 'Área principal inicial del sistema', 1)
  `).run();

  const defaultArea = db.prepare(`SELECT id FROM areas ORDER BY id ASC LIMIT 1`).get() as { id: number };
  const defaultAreaId = defaultArea?.id || 1;

  // 2. Verificar columnas y CHECK constraint de `users`
  const usersTableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { sql: string } | undefined;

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
  if (!colNames.has('area_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN area_id INTEGER REFERENCES areas(id);`);
  }

  // Reconstruir `users` si el CHECK antiguo aún no permite 'SUPERADMIN'
  if (usersTableMeta?.sql && !usersTableMeta.sql.includes('SUPERADMIN')) {
    db.exec(`PRAGMA foreign_keys = OFF;`);
    try {
      db.exec(`
        BEGIN TRANSACTION;

        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('SUPERADMIN', 'ADMIN', 'EMPLOYEE')) DEFAULT 'EMPLOYEE',
          area_id INTEGER REFERENCES areas(id),
          is_generalist INTEGER NOT NULL DEFAULT 0,
          color TEXT NOT NULL DEFAULT '#2563eb',
          color_confirmed INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          current_balance REAL NOT NULL DEFAULT 0.0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO users_new (
          id, name, username, password_hash, role, area_id,
          is_generalist, color, color_confirmed, is_active, current_balance, created_at
        )
        SELECT
          id, name, username, password_hash, role, COALESCE(area_id, ${defaultAreaId}),
          is_generalist, color, color_confirmed, is_active, current_balance, created_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;

        COMMIT;
      `);
    } catch (err) {
      db.exec(`ROLLBACK;`);
      throw err;
    } finally {
      db.exec(`PRAGMA foreign_keys = ON;`);
    }
  }

  // Asignar área por defecto a usuarios que aún tengan area_id NULL
  db.prepare(`UPDATE users SET area_id = ? WHERE area_id IS NULL`).run(defaultAreaId);

  // Promover la cuenta `admin` existente a SUPERADMIN si aún no existe ningún SUPERADMIN
  const hasSuperAdmin = db
    .prepare(`SELECT 1 FROM users WHERE role = 'SUPERADMIN' LIMIT 1`)
    .get();
  if (!hasSuperAdmin) {
    db.prepare(`UPDATE users SET role = 'SUPERADMIN' WHERE LOWER(username) = 'admin'`).run();
  }

  // 3. Verificar columna `area_id` e índices en `vacation_requests`
  const reqColumns = db.prepare(`PRAGMA table_info(vacation_requests)`).all() as { name: string }[];
  const reqColNames = new Set(reqColumns.map((c) => c.name));

  if (!reqColNames.has('area_id')) {
    db.exec(`ALTER TABLE vacation_requests ADD COLUMN area_id INTEGER REFERENCES areas(id);`);
  }

  // Poblar area_id en solicitudes existentes según el área de su usuario
  db.exec(`
    UPDATE vacation_requests
    SET area_id = COALESCE(
      (SELECT u.area_id FROM users u WHERE u.id = vacation_requests.user_id),
      ${defaultAreaId}
    )
    WHERE area_id IS NULL;
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_area ON users(area_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_requests_area ON vacation_requests(area_id, start_date DESC);
  `);
}