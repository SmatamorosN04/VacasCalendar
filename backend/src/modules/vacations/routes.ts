import { FastifyInstance } from 'fastify';
import { db, runImmediateTransaction } from '../../db/connection.js';
import { calculateVacationPreview, getEffectiveHolidays, LeaveType } from '../../utils/dateCalculator.js';

const dateRegex = '^\\d{4}-\\d{2}-\\d{2}$';

const leaveTypeLabels: Record<LeaveType, string> = {
  VACATION: 'Vacaciones',
  DAY_OFF: 'Día Off',
  COMPENSATORY: 'Compensatorio'
};

function resolveAreaScope(
  user: { role: 'SUPERADMIN' | 'ADMIN' | 'EMPLOYEE'; area_id: number | null },
  requestedAreaId?: string
): { areaId: number | null; empty: boolean } {
  if (user.role === 'SUPERADMIN') {
    const parsed = Number(requestedAreaId);
    return { areaId: Number.isInteger(parsed) && parsed > 0 ? parsed : null, empty: false };
  }
  if (!user.area_id) {
    return { areaId: null, empty: true };
  }
  return { areaId: user.area_id, empty: false };
}

function isStandardBusinessDay(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const holidays = getEffectiveHolidays();
  return !holidays.has(dateStr);
}

export async function vacationRoutes(fastify: FastifyInstance) {
  fastify.get<{ Querystring: { year: string; month: string; area_id?: string } }>(
    '/calendar',
    { preHandler: [fastify.authenticate] },
    async (request) => {
      const year = Number(request.query.year) || new Date().getFullYear();
      const monthNum = Number(request.query.month) || new Date().getMonth() + 1;
      const month = String(monthNum).padStart(2, '0');
      const monthStart = `${year}-${month}-01`;
      const monthEnd = `${year}-${month}-31`;

      const scope = resolveAreaScope(request.user, request.query.area_id);
      const effectiveMap = getEffectiveHolidays(year);
      const holidays = Array.from(effectiveMap.values()).filter((h) => h.date.startsWith(`${year}-${month}`));

      if (scope.empty) {
        return { year, month: monthNum, requests: [], locks: [], holidays };
      }

      const areaFilterReq = scope.areaId !== null ? 'AND COALESCE(r.area_id, u.area_id) = ?' : '';
      const areaFilterLock = scope.areaId !== null ? 'AND u.area_id = ?' : '';
      const areaParams = scope.areaId !== null ? [scope.areaId] : [];

      const requests = db
        .prepare(`
          SELECT r.id, r.user_id, COALESCE(r.area_id, u.area_id) AS area_id,
                 a.name AS area_name, a.code AS area_code,
                 u.name AS user_name, u.color AS user_color, u.is_generalist,
                 r.leave_type, r.start_date, r.end_date, r.charged_days, r.notes
          FROM vacation_requests r
          JOIN users u ON u.id = r.user_id
          LEFT JOIN areas a ON a.id = COALESCE(r.area_id, u.area_id)
          WHERE r.status = 'SCHEDULED'
            AND r.start_date <= ?
            AND r.end_date >= ?
            ${areaFilterReq}
          ORDER BY r.start_date ASC, r.id ASC
        `)
        .all(monthEnd, monthStart, ...areaParams);

      const locks = db
        .prepare(`
          SELECT l.locked_date AS date, l.request_id, l.user_id, l.leave_type,
                 u.area_id, u.name AS user_name, u.color AS user_color
          FROM vacation_days_lock l
          JOIN users u ON u.id = l.user_id
          WHERE l.locked_date BETWEEN ? AND ?
            ${areaFilterLock}
          ORDER BY l.locked_date ASC
        `)
        .all(monthStart, monthEnd, ...areaParams);

      return { year, month: monthNum, requests, locks, holidays };
    }
  );

  fastify.post<{
    Body: {
      start_date: string;
      end_date: string;
      leave_type?: LeaveType;
      target_user_id?: number;
      exclude_request_id?: number;
    };
  }>(
    '/preview',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['start_date', 'end_date'],
          properties: {
            start_date: { type: 'string', pattern: dateRegex },
            end_date: { type: 'string', pattern: dateRegex },
            leave_type: { type: 'string', enum: ['VACATION', 'DAY_OFF', 'COMPENSATORY'], default: 'VACATION' },
            target_user_id: { type: 'number' },
            exclude_request_id: { type: 'number' }
          }
        }
      }
    },
    async (request, reply) => {
      const { start_date, end_date, leave_type = 'VACATION', target_user_id, exclude_request_id } = request.body;
      const isManager = request.user.role === 'ADMIN' || request.user.role === 'SUPERADMIN';
      const effectiveUserId = isManager && target_user_id ? target_user_id : request.user.id;

      if (effectiveUserId !== request.user.id) {
        const targetUser = db
          .prepare(`SELECT area_id FROM users WHERE id = ?`)
          .get(effectiveUserId) as { area_id: number | null } | undefined;

        if (!targetUser) {
          return reply.status(404).send({ message: 'Colaborador no encontrado.' });
        }
        if (request.user.role === 'ADMIN' && targetUser.area_id !== request.user.area_id) {
          return reply.status(403).send({ message: 'No tienes permiso sobre colaboradores de otra área.' });
        }
      }

      const preview = calculateVacationPreview(start_date, end_date, effectiveUserId, leave_type, exclude_request_id);
      if (!preview.valid) {
        return reply.status(400).send({ message: preview.error });
      }
      return preview;
    }
  );

  fastify.post<{
    Body: {
      start_date: string;
      end_date: string;
      leave_type?: LeaveType;
      charged_days?: number;
      target_user_id?: number;
      notes?: string;
      replacement_dates?: string[];
    };
  }>(
    '/',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['start_date', 'end_date'],
          properties: {
            start_date: { type: 'string', pattern: dateRegex },
            end_date: { type: 'string', pattern: dateRegex },
            leave_type: { type: 'string', enum: ['VACATION', 'DAY_OFF', 'COMPENSATORY'], default: 'VACATION' },
            charged_days: { type: 'number', minimum: 0 },
            target_user_id: { type: 'number' },
            notes: { type: 'string', maxLength: 300 },
            replacement_dates: {
              type: 'array',
              items: { type: 'string', pattern: dateRegex }
            }
          }
        }
      }
    },
    async (request, reply) => {
      const {
        start_date,
        end_date,
        leave_type = 'VACATION',
        target_user_id,
        notes,
        replacement_dates = []
      } = request.body;
      const isManager = request.user.role === 'ADMIN' || request.user.role === 'SUPERADMIN';
      const effectiveUserId = isManager && target_user_id ? target_user_id : request.user.id;

      try {
        const result = runImmediateTransaction(() => {
          const user = db
            .prepare(`SELECT current_balance, is_active, area_id FROM users WHERE id = ?`)
            .get(effectiveUserId) as { current_balance: number; is_active: number; area_id: number | null } | undefined;

          if (!user || !user.is_active) {
            throw Object.assign(new Error('Usuario inactivo o no encontrado.'), { statusCode: 403 });
          }

          if (
            effectiveUserId !== request.user.id &&
            request.user.role === 'ADMIN' &&
            user.area_id !== request.user.area_id
          ) {
            throw Object.assign(new Error('No puedes agendar vacaciones para colaboradores de otra área.'), {
              statusCode: 403
            });
          }

          const preview = calculateVacationPreview(start_date, end_date, effectiveUserId, leave_type);
          if (!preview.valid || !preview.dates) {
            throw Object.assign(new Error(preview.error || 'Rango inválido.'), { statusCode: 400 });
          }
          if (!preview.available) {
            throw Object.assign(new Error(preview.conflicts![0].reason), { statusCode: 409 });
          }

          // Validar regla de reposición obligatoria si se agendaron sábados o feriados
          const specialDays = preview.worked_special_days || [];
          if (specialDays.length > 0) {
            if (!Array.isArray(replacement_dates) || replacement_dates.length < specialDays.length) {
              throw Object.assign(
                new Error(
                  `Seleccionaste ${specialDays.length} día(s) no laborable(s) (sábado o feriado). Debes indicar ${specialDays.length} día(s) hábil(es) de reposición.`
                ),
                { statusCode: 400 }
              );
            }

            const uniqueReps = new Set(replacement_dates);
            if (uniqueReps.size !== replacement_dates.length) {
              throw Object.assign(new Error('No puedes repetir la misma fecha de reposición.'), { statusCode: 400 });
            }

            for (const repDate of replacement_dates) {
              if (!isStandardBusinessDay(repDate)) {
                throw Object.assign(
                  new Error(`La fecha de reposición (${repDate}) debe ser un día hábil (Lunes a Viernes no feriado).`),
                  { statusCode: 400 }
                );
              }
            }
          }

          const effectiveChargedDays =
            leave_type === 'VACATION' ? (request.body.charged_days ?? preview.calculated_days!) : 0;

          const settings = db
            .prepare(`SELECT allow_negative_balance FROM system_settings WHERE id = 1`)
            .get() as { allow_negative_balance: number };

          if (leave_type === 'VACATION' && !settings.allow_negative_balance && user.current_balance < effectiveChargedDays) {
            throw Object.assign(
              new Error(`Saldo insuficiente. Disponible: ${user.current_balance} días, solicitado: ${effectiveChargedDays} días.`),
              { statusCode: 400 }
            );
          }

          const reqRes = db
            .prepare(`
              INSERT INTO vacation_requests (user_id, area_id, leave_type, start_date, end_date, calculated_days, charged_days, status, notes)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?)
            `)
            .run(
              effectiveUserId,
              user.area_id ?? null,
              leave_type,
              start_date,
              end_date,
              preview.calculated_days,
              effectiveChargedDays,
              notes || null
            );

          const requestId = Number(reqRes.lastInsertRowid);

          const insertLock = db.prepare(`
            INSERT INTO vacation_days_lock (locked_date, user_id, request_id, leave_type) VALUES (?, ?, ?, ?)
          `);

          for (const d of preview.dates) {
            insertLock.run(d, effectiveUserId, requestId, leave_type);
          }

          let newBalance = user.current_balance;
          if (leave_type === 'VACATION' && effectiveChargedDays > 0) {
            newBalance = Number((user.current_balance - effectiveChargedDays).toFixed(2));
            db.prepare(`UPDATE users SET current_balance = ? WHERE id = ?`).run(newBalance, effectiveUserId);
          }

          const label = leaveTypeLabels[leave_type] || leave_type;
          db.prepare(`
            INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, request_id, description)
            VALUES (?, 'VACATION_USED', ?, ?, ?, ?)
          `).run(
            effectiveUserId,
            effectiveChargedDays > 0 ? -effectiveChargedDays : 0,
            newBalance,
            requestId,
            `${label} agendado (${start_date} al ${end_date})`
          );

          // Crear automáticamente cada día de reposición obligatorio
          const replacementRequestIds: number[] = [];
          for (let i = 0; i < specialDays.length; i++) {
            const special = specialDays[i];
            const repDate = replacement_dates[i];

            const repPreview = calculateVacationPreview(repDate, repDate, effectiveUserId, 'COMPENSATORY');
            if (!repPreview.valid || !repPreview.available) {
              const reason = repPreview.conflicts?.[0]?.reason || repPreview.error || 'Fecha de reposición no disponible.';
              throw Object.assign(new Error(`Día de reposición ${repDate}: ${reason}`), { statusCode: 409 });
            }

            const repNote = `Día de reposición por ${special.reason} (${special.date})${notes ? ` · ${notes}` : ''}`;
            const repInsert = db
              .prepare(`
                INSERT INTO vacation_requests (user_id, area_id, leave_type, start_date, end_date, calculated_days, charged_days, status, notes)
                VALUES (?, ?, 'COMPENSATORY', ?, ?, 0, 0, 'SCHEDULED', ?)
              `)
              .run(effectiveUserId, user.area_id ?? null, repDate, repDate, repNote);

            const repReqId = Number(repInsert.lastInsertRowid);
            replacementRequestIds.push(repReqId);
            insertLock.run(repDate, effectiveUserId, repReqId, 'COMPENSATORY');

            db.prepare(`
              INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, request_id, description)
              VALUES (?, 'VACATION_USED', 0, ?, ?, ?)
            `).run(effectiveUserId, newBalance, repReqId, `Reposición agendada (${repDate} por ${special.date})`);
          }

          return { requestId, replacementRequestIds, newBalance, userId: effectiveUserId };
        });

        return reply.status(201).send({
          message: 'Registro agendado en el calendario.',
          request_id: result.requestId,
          replacement_request_ids: result.replacementRequestIds,
          user_id: result.userId,
          current_balance: result.newBalance
        });
      } catch (err: any) {
        if (err.statusCode) return reply.status(err.statusCode).send({ message: err.message });
        throw err;
      }
    }
  );

  fastify.put<{
    Params: { id: string };
    Body: { start_date: string; end_date: string; leave_type: LeaveType; charged_days?: number; notes?: string };
  }>(
    '/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['start_date', 'end_date', 'leave_type'],
          properties: {
            start_date: { type: 'string', pattern: dateRegex },
            end_date: { type: 'string', pattern: dateRegex },
            leave_type: { type: 'string', enum: ['VACATION', 'DAY_OFF', 'COMPENSATORY'] },
            charged_days: { type: 'number', minimum: 0 },
            notes: { type: 'string', maxLength: 300 }
          }
        }
      }
    },
    async (request, reply) => {
      const reqId = Number(request.params.id);
      const { start_date, end_date, leave_type, notes } = request.body;

      try {
        const result = runImmediateTransaction(() => {
          const existing = db
            .prepare(`
              SELECT r.*, u.area_id AS user_area_id
              FROM vacation_requests r
              JOIN users u ON u.id = r.user_id
              WHERE r.id = ?
            `)
            .get(reqId) as any;

          if (!existing || existing.status === 'CANCELLED') {
            throw Object.assign(new Error('Registro no disponible para edición.'), { statusCode: 404 });
          }

          const recordAreaId = existing.area_id ?? existing.user_area_id;
          const canEdit =
            request.user.role === 'SUPERADMIN' ||
            (request.user.role === 'ADMIN' && recordAreaId === request.user.area_id) ||
            existing.user_id === request.user.id;

          if (!canEdit) {
            throw Object.assign(new Error('No tienes permiso para editar este registro.'), { statusCode: 403 });
          }

          const targetUserId = existing.user_id;
          const preview = calculateVacationPreview(start_date, end_date, targetUserId, leave_type, reqId);
          if (!preview.valid || !preview.dates) {
            throw Object.assign(new Error(preview.error || 'Rango inválido.'), { statusCode: 400 });
          }
          if (!preview.available) {
            throw Object.assign(new Error(preview.conflicts![0].reason), { statusCode: 409 });
          }

          const newCharged =
            leave_type === 'VACATION' ? (request.body.charged_days ?? preview.calculated_days!) : 0;
          const oldCharged = Number(existing.charged_days || 0);
          const diff = Number((newCharged - oldCharged).toFixed(2));

          const user = db.prepare(`SELECT current_balance FROM users WHERE id = ?`).get(targetUserId) as { current_balance: number };
          const settings = db
            .prepare(`SELECT allow_negative_balance FROM system_settings WHERE id = 1`)
            .get() as { allow_negative_balance: number };

          if (diff > 0 && !settings.allow_negative_balance && user.current_balance < diff) {
            throw Object.assign(
              new Error(`Saldo insuficiente para ampliar los días. Necesitas ${diff} días adicionales.`),
              { statusCode: 400 }
            );
          }

          db.prepare(`DELETE FROM vacation_days_lock WHERE request_id = ?`).run(reqId);
          const insertLock = db.prepare(`
            INSERT INTO vacation_days_lock (locked_date, user_id, request_id, leave_type) VALUES (?, ?, ?, ?)
          `);
          for (const d of preview.dates) {
            insertLock.run(d, targetUserId, reqId, leave_type);
          }

          db.prepare(`
            UPDATE vacation_requests
            SET leave_type = ?, start_date = ?, end_date = ?, calculated_days = ?, charged_days = ?, notes = ?
            WHERE id = ?
          `).run(leave_type, start_date, end_date, preview.calculated_days, newCharged, notes || null, reqId);

          let newBalance = user.current_balance;
          if (diff !== 0) {
            newBalance = Number((user.current_balance - diff).toFixed(2));
            db.prepare(`UPDATE users SET current_balance = ? WHERE id = ?`).run(newBalance, targetUserId);
          }

          const label = leaveTypeLabels[leave_type] || leave_type;
          db.prepare(`
            INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, request_id, description)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            targetUserId,
            diff > 0 ? 'VACATION_USED' : 'VACATION_REFUND',
            diff !== 0 ? -diff : 0,
            newBalance,
            reqId,
            `Modificación de ${label} (${start_date} al ${end_date})`
          );

          return { newBalance, userId: targetUserId };
        });

        return { message: 'Fechas actualizadas correctamente.', user_id: result.userId, current_balance: result.newBalance };
      } catch (err: any) {
        if (err.statusCode) return reply.status(err.statusCode).send({ message: err.message });
        throw err;
      }
    }
  );

  fastify.get<{ Querystring: { area_id?: string } }>(
    '/all',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const scope = resolveAreaScope(request.user, request.query.area_id);
      if (scope.empty) {
        return [];
      }

      const areaClause = scope.areaId !== null ? 'AND COALESCE(r.area_id, u.area_id) = ?' : '';
      const areaParams = scope.areaId !== null ? [scope.areaId] : [];

      return db
        .prepare(`
          SELECT r.*, COALESCE(r.area_id, u.area_id) AS area_id,
                 a.name AS area_name, a.code AS area_code,
                 u.name AS user_name, u.color AS user_color
          FROM vacation_requests r
          JOIN users u ON u.id = r.user_id
          LEFT JOIN areas a ON a.id = COALESCE(r.area_id, u.area_id)
          WHERE r.status = 'SCHEDULED'
            ${areaClause}
          ORDER BY r.start_date DESC, r.id DESC
        `)
        .all(...areaParams);
    }
  );

  fastify.patch<{ Params: { id: string } }>(
    '/:id/cancel',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const reqId = Number(request.params.id);

      try {
        const result = runImmediateTransaction(() => {
          const vacReq = db
            .prepare(`
              SELECT r.*, u.area_id AS user_area_id
              FROM vacation_requests r
              JOIN users u ON u.id = r.user_id
              WHERE r.id = ?
            `)
            .get(reqId) as any;

          if (!vacReq) {
            throw Object.assign(new Error('Registro no encontrado.'), { statusCode: 404 });
          }
          if (vacReq.status === 'CANCELLED') {
            throw Object.assign(new Error('Este registro ya fue cancelado.'), { statusCode: 400 });
          }

          const recordAreaId = vacReq.area_id ?? vacReq.user_area_id;
          const canCancel =
            request.user.role === 'SUPERADMIN' ||
            (request.user.role === 'ADMIN' && recordAreaId === request.user.area_id) ||
            vacReq.user_id === request.user.id;

          if (!canCancel) {
            throw Object.assign(new Error('No tienes permiso para cancelar este registro.'), { statusCode: 403 });
          }

          db.prepare(`UPDATE vacation_requests SET status = 'CANCELLED' WHERE id = ?`).run(reqId);
          db.prepare(`DELETE FROM vacation_days_lock WHERE request_id = ?`).run(reqId);

          const user = db.prepare(`SELECT current_balance FROM users WHERE id = ?`).get(vacReq.user_id) as { current_balance: number };
          let refundedBalance = user.current_balance;
          const refundedDays = vacReq.leave_type === 'VACATION' ? Number(vacReq.charged_days || 0) : 0;

          if (refundedDays > 0) {
            refundedBalance = Number((user.current_balance + refundedDays).toFixed(2));
            db.prepare(`UPDATE users SET current_balance = ? WHERE id = ?`).run(refundedBalance, vacReq.user_id);
          }

          const label = leaveTypeLabels[vacReq.leave_type as LeaveType] || vacReq.leave_type;
          db.prepare(`
            INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, request_id, description)
            VALUES (?, 'VACATION_REFUND', ?, ?, ?, ?)
          `).run(
            vacReq.user_id,
            refundedDays,
            refundedBalance,
            reqId,
            `Cancelación de ${label} (${vacReq.start_date} al ${vacReq.end_date})`
          );

          return { refundedBalance, userId: vacReq.user_id };
        });

        return {
          message: 'Registro cancelado y guardado en historial.',
          user_id: result.userId,
          current_balance: result.refundedBalance
        };
      } catch (err: any) {
        if (err.statusCode) return reply.status(err.statusCode).send({ message: err.message });
        throw err;
      }
    }
  );
}