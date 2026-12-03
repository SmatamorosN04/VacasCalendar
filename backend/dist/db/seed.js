import bcrypt from 'bcryptjs';
import { db } from './connection.js';
import { env } from '../config/env.js';
import { seedNicaraguaHolidays } from '../utils/nicaraguaHolidays.js';
export function runSeed() {
    db.prepare(`
    INSERT OR IGNORE INTO system_settings (id, monthly_accrual_days, count_mode, allow_negative_balance)
    VALUES (1, 2.5, 'BUSINESS_DAYS', 0)
  `).run();
    const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1`).get();
    if (!existingAdmin) {
        const hash = bcrypt.hashSync(env.ADMIN_PASSWORD, 10);
        db.prepare(`
      INSERT INTO users (name, username, password_hash, role, is_generalist, color, color_confirmed, is_active, current_balance)
      VALUES (?, ?, ?, 'ADMIN', 0, '#1e293b', 0, 1, 0)
    `).run('Administrador', env.ADMIN_USERNAME.toLowerCase(), hash);
    }
    const currentYear = new Date().getFullYear();
    seedNicaraguaHolidays([currentYear, currentYear + 1]);
}
