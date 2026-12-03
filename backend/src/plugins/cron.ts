import cron from 'node-cron';
import { db, runImmediateTransaction } from '../db/connection.js';

export function runMonthlyAccrual(period: string) {
  const settings = db
    .prepare(`SELECT monthly_accrual_days FROM system_settings WHERE id = 1`)
    .get() as { monthly_accrual_days: number };

  const activeUsers = db
    .prepare(`SELECT id, current_balance FROM users WHERE is_active = 1 AND role != 'SUPERADMIN'`)
    .all() as { id: number; current_balance: number }[];

  const insertLedger = db.prepare(`
    INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, reference_period, description)
    VALUES (?, 'MONTHLY_ACCRUAL', ?, ?, ?, ?)
  `);

  const updateBalance = db.prepare(`
    UPDATE users SET current_balance = ? WHERE id = ?
  `);

  let processed = 0;

  runImmediateTransaction(() => {
    for (const user of activeUsers) {
      const newBalance = Number((user.current_balance + settings.monthly_accrual_days).toFixed(2));
      try {
        insertLedger.run(
          user.id,
          settings.monthly_accrual_days,
          newBalance,
          period,
          `Acumulación mensual automática (${period})`
        );
        updateBalance.run(newBalance, user.id);
        processed++;
      } catch (err: any) {
        // Si ya existe el registro para (user_id, period), se omite sin fallar (idempotente)
        if (!String(err.message).includes('UNIQUE constraint failed')) {
          throw err;
        }
      }
    }
  });

  return { period, added_days: settings.monthly_accrual_days, processed, total_active_users: activeUsers.length };
}

export function startAccrualCron() {
  // Corre cada día a las 23:55 hora local (TZ=America/Managua)
  cron.schedule('55 23 * * *', () => {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);

    // Si mañana es día 1, hoy es el último día del mes (28, 29, 30 o 31)
    if (tomorrow.getDate() === 1) {
      const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const result = runMonthlyAccrual(period);
      console.log('[CRON] Cierre mensual ejecutado:', result);
    }
  });
}