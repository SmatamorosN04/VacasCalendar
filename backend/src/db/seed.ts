import bcrypt from 'bcryptjs';
import { db } from './connection.js';
import { env } from '../config/env.js';
import { seedNicaraguaHolidays } from '../utils/nicaraguaHolidays.js';

export function runSeed() {
  db.prepare(`
    INSERT OR IGNORE INTO system_settings (id, monthly_accrual_days, count_mode, allow_negative_balance)
    VALUES (1, 2.5, 'BUSINESS_DAYS', 0)
  `).run();

  // Asegurar área principal inicial
  db.prepare(`
    INSERT OR IGNORE INTO areas (id, name, code, description, is_active)
    VALUES (1, 'Tecnología de la Información', 'TI', 'Área principal inicial del sistema', 1)
  `).run();

  const defaultArea = db.prepare(`SELECT id FROM areas ORDER BY id ASC LIMIT 1`).get() as { id: number };
  const defaultAreaId = defaultArea?.id || 1;

  const adminUsername = env.ADMIN_USERNAME.trim().toLowerCase();
  const existingSuperAdmin = db
    .prepare(`SELECT id FROM users WHERE role = 'SUPERADMIN' OR LOWER(username) = ? LIMIT 1`)
    .get(adminUsername);

  if (!existingSuperAdmin) {
    const hash = bcrypt.hashSync(env.ADMIN_PASSWORD, 10);
    db.prepare(`
      INSERT INTO users (
        name, username, password_hash, role, area_id,
        is_generalist, color, color_confirmed, is_active, current_balance
      )
      VALUES (?, ?, ?, 'SUPERADMIN', ?, 0, '#1e293b', 0, 1, 0)
    `).run('Superadministrador', adminUsername, hash, defaultAreaId);
  }

  const currentYear = new Date().getFullYear();
  seedNicaraguaHolidays([currentYear, currentYear + 1]);
}