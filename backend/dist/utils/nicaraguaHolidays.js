import { db } from '../db/connection.js';
function getEasterSunday(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
}
function formatUTC(d) {
    return d.toISOString().slice(0, 10);
}
export function getNicaraguaHolidaysForYear(year) {
    const easter = getEasterSunday(year);
    const holyThursday = new Date(easter);
    holyThursday.setUTCDate(easter.getUTCDate() - 3);
    const goodFriday = new Date(easter);
    goodFriday.setUTCDate(easter.getUTCDate() - 2);
    return [
        { date: `${year}-01-01`, description: 'Año Nuevo' },
        { date: formatUTC(holyThursday), description: 'Jueves Santo' },
        { date: formatUTC(goodFriday), description: 'Viernes Santo' },
        { date: `${year}-05-01`, description: 'Día Internacional de los Trabajadores' },
        { date: `${year}-05-30`, description: 'Día de la Madre Nicaragüense' },
        { date: `${year}-07-19`, description: 'Día de la Revolución' },
        { date: `${year}-09-14`, description: 'Batalla de San Jacinto' },
        { date: `${year}-09-15`, description: 'Día de la Independencia' },
        { date: `${year}-12-08`, description: 'Día de la Inmaculada Concepción' },
        { date: `${year}-12-25`, description: 'Navidad' }
    ];
}
export function seedNicaraguaHolidays(years) {
    const insert = db.prepare(`INSERT OR IGNORE INTO holidays (date, description) VALUES (?, ?)`);
    let inserted = 0;
    for (const y of years) {
        for (const h of getNicaraguaHolidaysForYear(y)) {
            const res = insert.run(h.date, h.description);
            if (Number(res.changes) > 0)
                inserted++;
        }
    }
    return inserted;
}
