import { db } from '../db/connection.js';

export type LeaveType = 'VACATION' | 'DAY_OFF' | 'COMPENSATORY';

function parseUTCDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUTCDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getMondayKeyUTC(date: Date): string {
  const d = new Date(date);
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return formatUTCDate(d);
}

export function expandDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = parseUTCDate(startDate);
  const end = parseUTCDate(endDate);

  if (current > end) return [];

  while (current <= end) {
    dates.push(formatUTCDate(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

/**
 * Traslada al lunes siguiente ÚNICAMENTE los feriados que caen en Domingo.
 */
export function getEffectiveHolidays(year?: number) {
  const rows = (year
    ? db
        .prepare(`SELECT id, date, description FROM holidays WHERE date LIKE ? OR date LIKE ?`)
        .all(`${year - 1}-12%`, `${year}%`)
    : db.prepare(`SELECT id, date, description FROM holidays ORDER BY date ASC`).all()) as {
    id: number;
    date: string;
    description: string;
  }[];

  const effectiveMap = new Map<string, { id: number; date: string; description: string; is_shifted: boolean }>();

  for (const h of rows) {
    effectiveMap.set(h.date, { ...h, is_shifted: false });
  }

  for (const h of rows) {
    const dt = parseUTCDate(h.date);
    const dow = dt.getUTCDay();
    if (dow === 0) {
      const shifted = new Date(dt);
      shifted.setUTCDate(shifted.getUTCDate() + 1);
      while (effectiveMap.has(formatUTCDate(shifted)) || shifted.getUTCDay() === 0 || shifted.getUTCDay() === 6) {
        shifted.setUTCDate(shifted.getUTCDate() + 1);
      }
      const shiftedStr = formatUTCDate(shifted);
      effectiveMap.set(shiftedStr, {
        id: h.id,
        date: shiftedStr,
        description: `${h.description} (trasladado del domingo ${h.date})`,
        is_shifted: true
      });
    }
  }

  return effectiveMap;
}

export function calculateVacationPreview(
  startDate: string,
  endDate: string,
  targetUserId: number,
  leaveType: LeaveType = 'VACATION',
  excludeRequestId?: number
) {
  const rawDates = expandDateRange(startDate, endDate);
  if (rawDates.length === 0) {
    return { valid: false, error: 'La fecha de fin no puede ser menor a la de inicio.' };
  }

  const effectiveHolidays = getEffectiveHolidays();

  const startDt = parseUTCDate(startDate);
  const endDt = parseUTCDate(endDate);

  if (startDt.getUTCDay() === 0 || endDt.getUTCDay() === 0) {
    return { valid: false, error: 'No se pueden seleccionar domingos como fecha de inicio o fin.' };
  }

  const settings = db
    .prepare(`SELECT count_mode FROM system_settings WHERE id = 1`)
    .get() as { count_mode: 'BUSINESS_DAYS' | 'CALENDAR_DAYS' };

  const workingDates: string[] = [];
  const workedSpecialDays: { date: string; reason: string }[] = [];
  const daysPerWeek = new Map<string, number>();

  for (const dateStr of rawDates) {
    const dt = parseUTCDate(dateStr);
    const dow = dt.getUTCDay();
    const isSunday = dow === 0;
    const isSaturday = dow === 6;
    const holiday = effectiveHolidays.get(dateStr);

    if (!isSunday && !isSaturday && !holiday) {
      workingDates.push(dateStr);
      const weekKey = getMondayKeyUTC(dt);
      daysPerWeek.set(weekKey, (daysPerWeek.get(weekKey) || 0) + 1);
    } else if (isSaturday || holiday) {
      // Solo se consideran trabajados si el rango empieza/termina en ese día especial
      // o si el rango completo no contiene días hábiles
      if (dateStr === startDate || dateStr === endDate || rawDates.length === 1) {
        workedSpecialDays.push({
          date: dateStr,
          reason: holiday ? `Feriado (${holiday.description})` : 'Sábado laborado'
        });
      }
    }
  }

  // Si todo el rango son sábados/feriados consecutivos (ej. Sáb + Lun feriado), incluir todos
  if (workingDates.length === 0) {
    workedSpecialDays.length = 0;
    for (const dateStr of rawDates) {
      const dt = parseUTCDate(dateStr);
      const dow = dt.getUTCDay();
      const holiday = effectiveHolidays.get(dateStr);
      if (dow === 6 || holiday) {
        workedSpecialDays.push({
          date: dateStr,
          reason: holiday ? `Feriado (${holiday.description})` : 'Sábado laborado'
        });
      }
    }
  }

  const datesToLock = Array.from(
    new Set([...workingDates, ...workedSpecialDays.map((s) => s.date)])
  ).sort();

  if (datesToLock.length === 0) {
    return { valid: false, error: 'El rango seleccionado no contiene fechas válidas.' };
  }

  if (leaveType === 'VACATION' && workingDates.length === 0) {
    return {
      valid: false,
      error: 'Los sábados o feriados trabajados deben agendarse como Compensatorio con su día de reposición.'
    };
  }

  // Cada semana individual con 3 o más días hábiles suma +2 días de fin de semana
  let weekendBonusDays = 0;
  for (const count of daysPerWeek.values()) {
    if (count >= 3) {
      weekendBonusDays += 2;
    }
  }
  const weekendsCounted = weekendBonusDays > 0;

  let calculatedDays = 0;
  if (leaveType === 'VACATION') {
    if (settings.count_mode === 'CALENDAR_DAYS') {
      calculatedDays = rawDates.filter((d) => !effectiveHolidays.has(d)).length;
    } else {
      calculatedDays = workingDates.length + weekendBonusDays;
    }
  }

  const targetUser = db
    .prepare(`SELECT id, name, is_generalist, area_id FROM users WHERE id = ?`)
    .get(targetUserId) as { id: number; name: string; is_generalist: number; area_id: number | null } | undefined;

  if (!targetUser) {
    return { valid: false, error: 'Usuario destino no encontrado.' };
  }

  const areaCondition = targetUser.area_id !== null ? 'area_id = ?' : 'area_id IS NULL';
  const areaParam = targetUser.area_id !== null ? [targetUser.area_id] : [];

  const totalActiveGeneralistsRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1 AND is_generalist = 1 AND ${areaCondition}`)
    .get(...areaParam) as { cnt: number };
  const totalActiveGeneralists = totalActiveGeneralistsRow.cnt;

  const conflicts: { date: string; reason: string; users: string[] }[] = [];

  const getLocksStmt = excludeRequestId
    ? db.prepare(`
        SELECT l.user_id, u.name AS user_name, u.is_generalist
        FROM vacation_days_lock l
        JOIN users u ON u.id = l.user_id
        WHERE l.locked_date = ? AND l.request_id != ? AND u.${areaCondition}
      `)
    : db.prepare(`
        SELECT l.user_id, u.name AS user_name, u.is_generalist
        FROM vacation_days_lock l
        JOIN users u ON u.id = l.user_id
        WHERE l.locked_date = ? AND u.${areaCondition}
      `);

  for (const dateStr of datesToLock) {
    const dt = parseUTCDate(dateStr);
    const isSpecialNonWorking = dt.getUTCDay() === 6 || effectiveHolidays.has(dateStr);

    const dayLocks = (excludeRequestId
      ? getLocksStmt.all(dateStr, excludeRequestId, ...areaParam)
      : getLocksStmt.all(dateStr, ...areaParam)) as { user_id: number; user_name: string; is_generalist: number }[];

    const names = dayLocks.map((l) => l.user_name);

    if (dayLocks.some((l) => l.user_id === targetUserId)) {
      conflicts.push({
        date: dateStr,
        reason: `${targetUser.name} ya tiene un registro agendado en esta fecha.`,
        users: names
      });
      continue;
    }

    // La regla de cobertura mínima de generalistas aplica únicamente en días hábiles estándar
    if (!isSpecialNonWorking && targetUser.is_generalist === 1) {
      if (totalActiveGeneralists <= 1) {
        conflicts.push({
          date: dateStr,
          reason: 'Es el único generalista activo de su área; debe permanecer mínimo 1 generalista disponible.',
          users: names
        });
        continue;
      }

      const absentGeneralists = dayLocks.filter((l) => l.is_generalist === 1).length;
      const remainingGeneralists = totalActiveGeneralists - absentGeneralists - 1;
      if (remainingGeneralists < 1) {
        const absentGenNames = dayLocks.filter((l) => l.is_generalist === 1).map((l) => l.user_name);
        conflicts.push({
          date: dateStr,
          reason: `Debe permanecer al menos 1 generalista activo en el área (ya está fuera ${absentGenNames.join(', ')}).`,
          users: names
        });
      }
    }
  }

  return {
    valid: true,
    available: conflicts.length === 0,
    conflicts,
    dates: datesToLock,
    worked_special_days: workedSpecialDays,
    requires_replacement: workedSpecialDays.length > 0,
    calculated_days: calculatedDays,
    count_mode: settings.count_mode,
    weekends_counted: weekendsCounted
  };
}