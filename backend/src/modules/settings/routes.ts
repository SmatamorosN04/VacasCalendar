import { FastifyInstance } from 'fastify';
import { db } from '../../db/connection.js';
import { runMonthlyAccrual } from '../../jobs/monthlyAccrual.js';
import { seedNicaraguaHolidays } from '../../utils/nicaraguaHolidays.js';

export async function settingsRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async () => {
    return db.prepare(`SELECT * FROM system_settings WHERE id = 1`).get();
  });

  fastify.put<{
    Body: { monthly_accrual_days: number; count_mode: 'BUSINESS_DAYS' | 'CALENDAR_DAYS'; allow_negative_balance: boolean };
  }>(
    '/',
    {
      preHandler: [fastify.requireAdmin],
      schema: {
        body: {
          type: 'object',
          required: ['monthly_accrual_days', 'count_mode', 'allow_negative_balance'],
          properties: {
            monthly_accrual_days: { type: 'number', minimum: 0, maximum: 30 },
            count_mode: { type: 'string', enum: ['BUSINESS_DAYS', 'CALENDAR_DAYS'] },
            allow_negative_balance: { type: 'boolean' }
          }
        }
      }
    },
    async (request) => {
      const { monthly_accrual_days, count_mode, allow_negative_balance } = request.body;
      db.prepare(`
        UPDATE system_settings
        SET monthly_accrual_days = ?, count_mode = ?, allow_negative_balance = ?, updated_at = datetime('now')
        WHERE id = 1
      `).run(monthly_accrual_days, count_mode, allow_negative_balance ? 1 : 0);

      return { ok: true };
    }
  );

  fastify.post<{ Body: { period?: string } }>(
    '/run-accrual',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const result = runMonthlyAccrual(request.body?.period);
      return { ok: true, ...result };
    }
  );

  fastify.get('/holidays', { preHandler: [fastify.authenticate] }, async () => {
    return db.prepare(`SELECT * FROM holidays ORDER BY date ASC`).all();
  });

  fastify.post<{ Body: { year?: number } }>(
    '/holidays/import-nicaragua',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const targetYear = request.body?.year || new Date().getFullYear();
      const inserted = seedNicaraguaHolidays([targetYear]);
      return { ok: true, year: targetYear, inserted };
    }
  );

  fastify.post<{ Body: { date: string; description: string } }>(
    '/holidays',
    {
      preHandler: [fastify.requireAdmin],
      schema: {
        body: {
          type: 'object',
          required: ['date', 'description'],
          properties: {
            date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            description: { type: 'string', minLength: 2 }
          }
        }
      }
    },
    async (request, reply) => {
      try {
        const res = db
          .prepare(`INSERT INTO holidays (date, description) VALUES (?, ?)`)
          .run(request.body.date, request.body.description.trim());
        return reply.status(201).send({ id: Number(res.lastInsertRowid), ...request.body });
      } catch {
        return reply.status(409).send({ message: 'Ya existe un feriado registrado en esa fecha.' });
      }
    }
  );

  fastify.delete<{ Params: { id: string } }>(
    '/holidays/:id',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      db.prepare(`DELETE FROM holidays WHERE id = ?`).run(Number(request.params.id));
      return { ok: true };
    }
  );
}