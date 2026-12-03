const LEAVE_LABELS = {
  VACATION: 'Vacaciones',
  DAY_OFF: 'Home Office',
  COMPENSATORY: 'Compensatorio'
};

function toIcsDate(isoDate) {
  return String(isoDate || '').replace(/-/g, '');
}

function addOneDayIcs(isoDate) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const next = new Date(y, m - 1, d + 1);
  const ny = next.getFullYear();
  const nm = String(next.getMonth() + 1).padStart(2, '0');
  const nd = String(next.getDate()).padStart(2, '0');
  return `${ny}${nm}${nd}`;
}

function escapeIcsText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadIcsEvent(req, userName = '') {
  if (!req?.start_date) return;

  const endDate = req.end_date || req.start_date;
  const dtStart = toIcsDate(req.start_date);
  const dtEndExclusive = addOneDayIcs(endDate);
  const typeLabel = LEAVE_LABELS[req.leave_type] || req.leave_type || 'Ausencia';
  const summary = userName ? `${typeLabel} - ${userName}` : typeLabel;

  const descParts = [`Tipo: ${typeLabel}`];
  if (req.leave_type === 'VACATION' && req.charged_days != null) {
    descParts.push(`Días descontados: ${req.charged_days}`);
  }
  if (req.notes) {
    descParts.push(`Nota: ${req.notes}`);
  }

  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const uid = `vacascalendar-${req.id || Date.now()}-${dtStart}@vacaciones-ti`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VacasCalendar TI//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEndExclusive}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join(' | '))}`,
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR'
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const safeSlug = typeLabel.toLowerCase().replace(/\s+/g, '-');
  triggerDownload(blob, `${safeSlug}-${req.start_date}.ics`);
}

export function downloadCsvFile(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = val == null ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(','))
  ];

  const bom = '\uFEFF';
  const blob = new Blob([bom + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;'
  });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}