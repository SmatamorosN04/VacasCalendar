import { FastifyInstance } from 'fastify';
import { db, runImmediateTransaction } from '../../db/connection.js';
import { calculateVacationPreview, getEffectiveHolidays, LeaveType } from '../../utils/dateCalculator.js';

const dateRegex = '^\\d{4}-\\d{2}-\\d{2}$';

const leaveTypeLabels: Record<LeaveType, string> = {
  VACATION: 'Vacaciones',
  DAY_OFF: 'Día Off',
  COMPENSATORY: 'Compensatorio'
};

export async function vacationRoutes(fastify: FastifyInstance) {
  fastify.get<{ Querystring: { year: string; month: string } }>(
    '/calendar',
    { preHandler: [fastify.authenticate] },
    async (request) => {
      const year = Number(request.query.year) || new Date().getFullYear();
      const monthNum = Number(request.query.month) || new Date().getMonth() + 1;
      const month = String(monthNum).padStart(2, '0');
      const monthStart = `${year}-${month}-01`;
      const monthEnd = `${year}-${month}-31`;

      const requests = db
        .prepare(`
          SELECT r.id, r.user_id, u.name AS user_name, u.color AS user_color, u.is_generalist,
                 r.leave_type, r.start_date, r.end_date, r.charged_days, r.notes
          FROM vacation_requests r
          JOIN users u ON u.id = r.user_id
          WHERE r.status = 'SCHEDULED'
            AND r.start_date <= ?
            AND r.end_date >= ?
          ORDER BY r.start_date ASC, r.id ASC
        `)
        .all(monthEnd, monthStart);

      const locks = db
        .prepare(`
          SELECT l.locked_date AS date, l.request_id, l.user_id, l.leave_type, u.name AS user_name, u.color AS user_color
          FROM vacation_days_lock l
          JOIN users u ON u.id = l.user_id
          WHERE l.locked_date BETWEEN ? AND ?
          ORDER BY l.locked_date ASC
        `)
        .all(monthStart, monthEnd);

      const effectiveMap = getEffectiveHolidays(year);
      const holidays = Array.from(effectiveMap.values()).filter((h) => h.date.startsWith(`${year}-${month}`));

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
      const effectiveUserId =
        request.user.role === 'ADMIN' && target_user_id ? target_user_id : request.user.id;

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
            notes: { type: 'string', maxLength: 300 }
          }
        }
      }
    },
    async (request, reply) => {
      const { start_date, end_date, leave_type = 'VACATION', target_user_id, notes } = request.body;
      const effectiveUserId =
        request.user.role === 'ADMIN' && target_user_id ? target_user_id : request.user.id;

      try {
        const result = runImmediateTransaction(() => {
          const preview = calculateVacationPreview(start_date, end_date, effectiveUserId, leave_type);
          if (!preview.valid || !preview.dates) {
            throw Object.assign(new Error(preview.error || 'Rango inválido.'), { statusCode: 400 });
          }
          if (!preview.available) {
            throw Object.assign(new Error(preview.conflicts![0].reason), { statusCode: 409 });
          }

          const effectiveChargedDays =
            leave_type === 'VACATION' ? (request.body.charged_days ?? preview.calculated_days!) : 0;

          const user = db
            .prepare(`SELECT current_balance, is_active FROM users WHERE id = ?`)
            .get(effectiveUserId) as { current_balance: number; is_active: number };

          const settings = db
            .prepare(`SELECT allow_negative_balance FROM system_settings WHERE id = 1`)
            .get() as { allow_negative_balance: number };

          if (!user || !user.is_active) {
            throw Object.assign(new Error('Usuario inactivo.'), { statusCode: 403 });
          }

          if (leave_type === 'VACATION' && !settings.allow_negative_balance && user.current_balance < effectiveChargedDays) {
            throw Object.assign(
              new Error(`Saldo insuficiente. Disponible: ${user.current_balance} días, solicitado: ${effectiveChargedDays} días.`),
              { statusCode: 400 }
            );
          }

          const reqRes = db
            .prepare(`
              INSERT INTO vacation_requests (user_id, leave_type, start_date, end_date, calculated_days, charged_days, status, notes)
              VALUES (?, ?, ?, ?, ?, ?, 'SCHEDULED', ?)
            `)
            .run(effectiveUserId, leave_type, start_date, end_date, preview.calculated_days, effectiveChargedDays, notes || null);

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

          return { requestId, newBalance, userId: effectiveUserId };
        });

        return reply.status(201).send({
          message: 'Registro agendado en el calendario.',
          request_id: result.requestId,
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
          const existing = db.prepare(`SELECT * FROM vacation_requests WHERE id = ?`).get(reqId) as any;
          if (!existing || existing.status === 'CANCELLED') {
            throw Object.assign(new Error('Registro no disponible para edición.'), { statusCode: 404 });
          }
          if (request.user.role !== 'ADMIN' && existing.user_id !== request.user.id) {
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

  fastify.get('/all', { preHandler: [fastify.requireAdmin] }, async () => {
    return db
      .prepare(`
        SELECT r.*, u.name AS user_name, u.color AS user_color
        FROM vacation_requests r
        JOIN users u ON u.id = r.user_id
        WHERE r.status = 'SCHEDULED'
        ORDER BY r.start_date DESC, r.id DESC
      `)
      .all();
  });

  fastify.patch<{ Params: { id: string } }>(
    '/:id/cancel',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      const reqId = Number(request.params.id);

      try {
        const result = runImmediateTransaction(() => {
          const vacReq = db.prepare(`SELECT * FROM vacation_requests WHERE id = ?`).get(reqId) as any;

          if (!vacReq) {
            throw Object.assign(new Error('Registro no encontrado.'), { statusCode: 404 });
          }
          if (vacReq.status === 'CANCELLED') {
            throw Object.assign(new Error('Este registro ya fue cancelado.'), { statusCode: 400 });
          }
          if (request.user.role !== 'ADMIN' && vacReq.user_id !== request.user.id) {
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