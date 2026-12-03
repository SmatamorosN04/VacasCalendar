import { FastifyInstance } from 'fastify';
import { db } from '../../db/connection.js';

export async function ledgerRoutes(fastify: FastifyInstance) {
  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request) => {
    const user = db
      .prepare(`SELECT id, name, username, role, color, current_balance FROM users WHERE id = ?`)
      .get(request.user.id);

    const requests = db
      .prepare(`
        SELECT id, user_id, leave_type, start_date, end_date, calculated_days, charged_days, status, notes, created_at
        FROM vacation_requests
        WHERE user_id = ?
        ORDER BY id DESC
      `)
      .all(request.user.id);

    const ledger = db
      .prepare(`
        SELECT id, user_id, movement_type, days_delta, balance_after, reference_period, request_id, description, created_at
        FROM balance_ledger
        WHERE user_id = ?
        ORDER BY id DESC
      `)
      .all(request.user.id);

    return { user, requests, ledger };
  });
}