import { db } from '../db/connection.js';
function parseUTCDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
}
function formatUTCDate(date) {
    return date.toISOString().slice(0, 10);
}
function getMondayKeyUTC(date) {
    const d = new Date(date);
    const diff = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - diff);
    return formatUTCDate(d);
}
export function expandDateRange(startDate, endDate) {
    const dates = [];
    const current = parseUTCDate(startDate);
    const end = parseUTCDate(endDate);
    if (current > end)
        return [];
    while (current <= end) {
        dates.push(formatUTCDate(current));
        current.setUTCDate(current.getUTCDate() + 1);
    }
    return dates;
}
/**
 * Traslada al lunes siguiente ÚNICAMENTE los feriados que caen en Domingo.
 */
export function getEffectiveHolidays(year) {
    const rows = (year
        ? db
            .prepare(`SELECT id, date, description FROM holidays WHERE date LIKE ? OR date LIKE ?`)
            .all(`${year - 1}-12%`, `${year}%`)
        : db.prepare(`SELECT id, date, description FROM holidays ORDER BY date ASC`).all());
    const effectiveMap = new Map();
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
export function calculateVacationPreview(startDate, endDate, targetUserId, leaveType = 'VACATION', excludeRequestId) {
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
    const startHoliday = effectiveHolidays.get(startDate);
    if (startHoliday) {
        return { valid: false, error: `La fecha de inicio (${startDate}) es feriado: ${startHoliday.description}.` };
    }
    const endHoliday = effectiveHolidays.get(endDate);
    if (endHoliday) {
        return { valid: false, error: `La fecha de fin (${endDate}) es feriado: ${endHoliday.description}.` };
    }
    const settings = db
        .prepare(`SELECT count_mode FROM system_settings WHERE id = 1`)
        .get();
    // Agrupar días laborables efectivos (Lun-Vie sin feriados) por cada semana (lunes)
    const workingDates = [];
    const daysPerWeek = new Map();
    for (const dateStr of rawDates) {
        const dt = parseUTCDate(dateStr);
        const dow = dt.getUTCDay();
        const isWeekend = dow === 0 || dow === 6;
        const isHoliday = effectiveHolidays.has(dateStr);
        if (!isWeekend && !isHoliday) {
            workingDates.push(dateStr);
            const weekKey = getMondayKeyUTC(dt);
            daysPerWeek.set(weekKey, (daysPerWeek.get(weekKey) || 0) + 1);
        }
    }
    if (workingDates.length === 0) {
        return { valid: false, error: 'El rango seleccionado no contiene días laborables.' };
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
        }
        else {
            calculatedDays = workingDates.length + weekendBonusDays;
        }
    }
    const targetUser = db
        .prepare(`SELECT id, name, is_generalist FROM users WHERE id = ?`)
        .get(targetUserId);
    if (!targetUser) {
        return { valid: false, error: 'Usuario destino no encontrado.' };
    }
    const totalActiveGeneralistsRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1 AND is_generalist = 1`)
        .get();
    const totalActiveGeneralists = totalActiveGeneralistsRow.cnt;
    const conflicts = [];
    const getLocksStmt = excludeRequestId
        ? db.prepare(`
        SELECT l.user_id, u.name AS user_name, u.is_generalist
        FROM vacation_days_lock l
        JOIN users u ON u.id = l.user_id
        WHERE l.locked_date = ? AND l.request_id != ?
      `)
        : db.prepare(`
        SELECT l.user_id, u.name AS user_name, u.is_generalist
        FROM vacation_days_lock l
        JOIN users u ON u.id = l.user_id
        WHERE l.locked_date = ?
      `);
    for (const dateStr of workingDates) {
        const dayLocks = (excludeRequestId
            ? getLocksStmt.all(dateStr, excludeRequestId)
            : getLocksStmt.all(dateStr));
        const names = dayLocks.map((l) => l.user_name);
        if (dayLocks.some((l) => l.user_id === targetUserId)) {
            conflicts.push({
                date: dateStr,
                reason: `${targetUser.name} ya tiene una ausencia agendada en esta fecha.`,
                users: names
            });
            continue;
        }
        if (targetUser.is_generalist === 1) {
            if (totalActiveGeneralists <= 1) {
                conflicts.push({
                    date: dateStr,
                    reason: 'Es el único generalista activo; debe permanecer mínimo 1 generalista disponible.',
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
                    reason: `Debe permanecer al menos 1 generalista activo (ya está fuera ${absentGenNames.join(', ')}).`,
                    users: names
                });
            }
        }
    }
    return {
        valid: true,
        available: conflicts.length === 0,
        conflicts,
        dates: workingDates,
        calculated_days: calculatedDays,
        count_mode: settings.count_mode,
        weekends_counted: weekendsCounted
    };
}
