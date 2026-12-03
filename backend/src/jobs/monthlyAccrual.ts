import { db, runImmediateTransaction } from '../db/connection.js';

export function runMonthlyAccrual(period?: string) {
  const targetPeriod = period || new Date().toISOString().slice(0, 7);

  return runImmediateTransaction(() => {
    const settings = db
      .prepare(`SELECT monthly_accrual_days FROM system_settings WHERE id = 1`)
      .get() as { monthly_accrual_days: number } | undefined;

    const accrualDays = settings?.monthly_accrual_days ?? 2.5;

    const activeUsers = db
      .prepare(`SELECT id, current_balance FROM users WHERE is_active = 1`)
      .all() as { id: number; current_balance: number }[];

    const checkAlreadyAccrued = db.prepare(`
      SELECT id FROM balance_ledger
      WHERE user_id = ? AND movement_type = 'MONTHLY_ACCRUAL' AND reference_period = ?
      LIMIT 1
    `);

    const updateBalance = db.prepare(`UPDATE users SET current_balance = ? WHERE id = ?`);

    const insertLedger = db.prepare(`
      INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, reference_period, description)
      VALUES (?, 'MONTHLY_ACCRUAL', ?, ?, ?, ?)
    `);

    let processed = 0;

    for (const user of activeUsers) {
      const existing = checkAlreadyAccrued.get(user.id, targetPeriod);
      if (existing) continue;

      const newBalance = Number((user.current_balance + accrualDays).toFixed(2));
      updateBalance.run(newBalance, user.id);
      insertLedger.run(
        user.id,
        accrualDays,
        newBalance,
        targetPeriod,
        `Acumulación mensual correspondiente al periodo ${targetPeriod}`
      );
      processed++;
    }

    return {
      period: targetPeriod,
      accrual_days: accrualDays,
      processed,
      total_active_users: activeUsers.length
    };
  });
}