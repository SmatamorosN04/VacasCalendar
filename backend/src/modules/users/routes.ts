import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db, runImmediateTransaction } from '../../db/connection.js';
import type { UserRole } from '../../plugins/auth.js';

const USER_COLOR_PALETTE = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#dc2626',
  '#4f46e5',
  '#65a30d',
  '#ea580c',
  '#0d9488',
  '#9333ea',
  '#0284c7',
  '#be123c',
  '#4338ca'
];

const USERNAME_CHANGE_MARKER = 'Cambio de usuario de acceso:';

function hasUserChangedUsername(userId: number): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS changed FROM balance_ledger WHERE user_id = ? AND description LIKE ? LIMIT 1`
    )
    .get(userId, `${USERNAME_CHANGE_MARKER}%`) as { changed: number } | undefined;
  return Boolean(row);
}

export async function userRoutes(fastify: FastifyInstance) {
  fastify.get<{ Querystring: { area_id?: string } }>(
    '/',
    { preHandler: [fastify.authenticate] },
    async (request) => {
      if (request.user.role === 'SUPERADMIN') {
        const requestedArea = Number(request.query.area_id);
        const hasAreaFilter = Number.isInteger(requestedArea) && requestedArea > 0;
        return db
          .prepare(`
            SELECT u.id, u.name, u.username, u.role, u.area_id,
                   a.name AS area_name, a.code AS area_code,
                   u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance, u.created_at
            FROM users u
            LEFT JOIN areas a ON a.id = u.area_id
            ${hasAreaFilter ? 'WHERE u.area_id = ?' : ''}
            ORDER BY u.name ASC
          `)
          .all(...(hasAreaFilter ? [requestedArea] : []));
      }

      if (!request.user.area_id) {
        return [];
      }

      if (request.user.role === 'ADMIN') {
        return db
          .prepare(`
            SELECT u.id, u.name, u.username, u.role, u.area_id,
                   a.name AS area_name, a.code AS area_code,
                   u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance, u.created_at
            FROM users u
            LEFT JOIN areas a ON a.id = u.area_id
            WHERE u.area_id = ?
            ORDER BY u.name ASC
          `)
          .all(request.user.area_id);
      }

      return db
        .prepare(`
          SELECT u.id, u.name, u.username, u.role, u.area_id,
                 a.name AS area_name, a.code AS area_code,
                 u.is_generalist, u.color, u.is_active
          FROM users u
          LEFT JOIN areas a ON a.id = u.area_id
          WHERE u.is_active = 1 AND u.area_id = ?
          ORDER BY u.name ASC
        `)
        .all(request.user.area_id);
    }
  );

  fastify.patch<{
    Body: {
      name?: string;
      username?: string;
      color?: string;
      current_password?: string;
      new_password?: string;
    };
  }>(
    '/me/profile',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 2, maxLength: 100 },
            username: { type: 'string', minLength: 3, maxLength: 30, pattern: '^[a-zA-Z0-9._-]+$' },
            color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            current_password: { type: 'string', minLength: 1, maxLength: 100 },
            new_password: { type: 'string', minLength: 4, maxLength: 100 }
          }
        }
      }
    },
    async (request, reply) => {
      const userId = request.user.id;
      const { name, username, color, current_password, new_password } = request.body;

      const user = db
        .prepare(`SELECT id, username, role, password_hash, current_balance FROM users WHERE id = ?`)
        .get(userId) as
        | { id: number; username: string; role: UserRole; password_hash: string; current_balance: number }
        | undefined;

      if (!user) {
        return reply.status(404).send({ message: 'Usuario no encontrado.' });
      }

      const updates: string[] = [];
      const params: (string | number)[] = [];
      let normalizedNewUsername: string | null = null;

      if (name && name.trim().length >= 2) {
        updates.push('name = ?');
        params.push(name.trim());
      }

      if (username !== undefined) {
        const cleanUsername = username.toLowerCase().trim();
        if (cleanUsername !== user.username.toLowerCase()) {
          if (hasUserChangedUsername(userId)) {
            return reply.status(403).send({
              message: 'Ya utilizaste tu único cambio permitido de nombre de usuario.'
            });
          }

          const existing = db
            .prepare(`SELECT id FROM users WHERE LOWER(username) = ? AND id != ?`)
            .get(cleanUsername, userId) as { id: number } | undefined;

          if (existing) {
            return reply.status(409).send({
              message: 'Ese nombre de usuario ya está en uso por otro colaborador.'
            });
          }

          normalizedNewUsername = cleanUsername;
          updates.push('username = ?');
          params.push(cleanUsername);
        }
      }

      if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
        updates.push('color = ?, color_confirmed = 1');
        params.push(color);
      }

      if (new_password) {
        if (!current_password) {
          return reply.status(400).send({
            message: 'Debes ingresar tu contraseña actual para cambiarla.'
          });
        }

        const isValid = bcrypt.compareSync(current_password, user.password_hash);
        if (!isValid) {
          return reply.status(401).send({
            message: 'La contraseña actual es incorrecta.'
          });
        }

        const hash = bcrypt.hashSync(new_password, 10);
        updates.push('password_hash = ?');
        params.push(hash);
      }

      try {
        runImmediateTransaction(() => {
          if (updates.length > 0) {
            db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params, userId);
          }

          if (normalizedNewUsername) {
            db.prepare(`
              INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, description)
              VALUES (?, 'MANUAL_ADJUSTMENT', 0, ?, ?)
            `).run(
              userId,
              user.current_balance,
              `${USERNAME_CHANGE_MARKER} @${user.username} -> @${normalizedNewUsername}`
            );
          }
        });
      } catch (err: any) {
        if (String(err.message).includes('UNIQUE constraint failed')) {
          return reply.status(409).send({ message: 'Ese nombre de usuario ya está en uso.' });
        }
        throw err;
      }

      const updatedUser = db
        .prepare(`
          SELECT u.id, u.name, u.username, u.role, u.area_id,
                 a.name AS area_name, a.code AS area_code,
                 u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance
          FROM users u
          LEFT JOIN areas a ON a.id = u.area_id
          WHERE u.id = ?
        `)
        .get(userId) as Record<string, any>;

      return {
        ...updatedUser,
        username_changed: hasUserChangedUsername(userId)
      };
    }
  );

  fastify.patch<{ Body: { color: string } }>(
    '/me/color',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['color'],
          properties: {
            color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
          }
        }
      }
    },
    async (request) => {
      const { color } = request.body;
      db.prepare(`UPDATE users SET color = ?, color_confirmed = 1 WHERE id = ?`).run(
        color,
        request.user.id
      );
      return { ok: true, color, color_confirmed: true };
    }
  );

  fastify.patch<{ Body: { new_password: string } }>(
    '/me/password',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['new_password'],
          properties: {
            new_password: { type: 'string', minLength: 4, maxLength: 100 }
          }
        }
      }
    },
    async (request, reply) => {
      const user = db
        .prepare(`SELECT color_confirmed FROM users WHERE id = ?`)
        .get(request.user.id) as { color_confirmed: number } | undefined;

      if (!user || user.color_confirmed === 1) {
        return reply.status(403).send({
          message: 'El cambio de contraseña propio solo está permitido durante el primer ingreso.'
        });
      }

      const hash = bcrypt.hashSync(request.body.new_password, 10);
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, request.user.id);
      return { ok: true };
    }
  );

  fastify.post<{
    Body: {
      name: string;
      username: string;
      password: string;
      role: UserRole;
      area_id?: number | null;
      is_generalist?: boolean;
      color?: string;
      initial_balance?: number;
    };
  }>(
    '/',
    {
      preHandler: [fastify.requireAdmin],
      schema: {
        body: {
          type: 'object',
          required: ['name', 'username', 'password', 'role'],
          properties: {
            name: { type: 'string', minLength: 2 },
            username: { type: 'string', minLength: 2, pattern: '^[a-zA-Z0-9._-]+$' },
            password: { type: 'string', minLength: 4 },
            role: { type: 'string', enum: ['SUPERADMIN', 'ADMIN', 'EMPLOYEE'] },
            area_id: { type: ['number', 'null'] },
            is_generalist: { type: 'boolean', default: false },
            color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            initial_balance: { type: 'number', default: 0 }
          }
        }
      }
    },
    async (request, reply) => {
      const { name, username, password, role, is_generalist = false, initial_balance = 0 } = request.body;

      // Un ADMIN de área no puede crear SUPERADMIN ni asignar otra área distinta a la suya
      if (request.user.role === 'ADMIN' && role === 'SUPERADMIN') {
        return reply.status(403).send({ message: 'Solo un Superadministrador puede crear cuentas SUPERADMIN.' });
      }

      let targetAreaId: number | null = null;
      if (request.user.role === 'SUPERADMIN') {
        targetAreaId = request.body.area_id ?? request.user.area_id ?? null;
      } else {
        if (!request.user.area_id) {
          return reply.status(403).send({ message: 'Tu usuario administrador no tiene un área asignada.' });
        }
        targetAreaId = request.user.area_id;
      }

      if (targetAreaId !== null) {
        const areaExists = db.prepare(`SELECT id FROM areas WHERE id = ?`).get(targetAreaId);
        if (!areaExists) {
          return reply.status(400).send({ message: 'El área seleccionada no existe.' });
        }
      } else if (role !== 'SUPERADMIN') {
        return reply.status(400).send({ message: 'Debes asignar un área al colaborador.' });
      }

      const normalizedUsername = username.toLowerCase().trim();
      const hash = bcrypt.hashSync(password, 10);

      const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get() as { cnt: number };
      const assignedColor = request.body.color || USER_COLOR_PALETTE[countRow.cnt % USER_COLOR_PALETTE.length];

      try {
        const id = runImmediateTransaction(() => {
          const res = db
            .prepare(`
              INSERT INTO users (name, username, password_hash, role, area_id, is_generalist, color, color_confirmed, is_active, current_balance)
              VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
            `)
            .run(
              name.trim(),
              normalizedUsername,
              hash,
              role,
              targetAreaId,
              is_generalist ? 1 : 0,
              assignedColor,
              initial_balance
            );

          const userId = Number(res.lastInsertRowid);

          if (initial_balance !== 0) {
            db.prepare(`
              INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, description)
              VALUES (?, 'MANUAL_ADJUSTMENT', ?, ?, 'Saldo acumulado inicial')
            `).run(userId, initial_balance, initial_balance);
          }

          return userId;
        });

        const created = db
          .prepare(`
            SELECT u.id, u.name, u.username, u.role, u.area_id,
                   a.name AS area_name, a.code AS area_code,
                   u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance
            FROM users u
            LEFT JOIN areas a ON a.id = u.area_id
            WHERE u.id = ?
          `)
          .get(id);

        return reply.status(201).send(created);
      } catch (err: any) {
        if (String(err.message).includes('UNIQUE constraint failed')) {
          return reply.status(409).send({ message: 'Ese nombre de usuario ya está en uso.' });
        }
        throw err;
      }
    }
  );

  fastify.patch<{
    Params: { id: string };
    Body: {
      is_active?: boolean;
      is_generalist?: boolean;
      color?: string;
      password?: string;
      role?: UserRole;
      area_id?: number | null;
    };
  }>(
    '/:id',
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const id = Number(request.params.id);
      const { is_active, is_generalist, color, password, role, area_id } = request.body;

      const target = db
        .prepare(`SELECT id, role, area_id FROM users WHERE id = ?`)
        .get(id) as { id: number; role: UserRole; area_id: number | null } | undefined;

      if (!target) {
        return reply.status(404).send({ message: 'Usuario no encontrado.' });
      }

      if (request.user.role === 'ADMIN') {
        if (target.area_id !== request.user.area_id || target.role === 'SUPERADMIN') {
          return reply.status(403).send({ message: 'No tienes permiso para modificar usuarios de otra área.' });
        }
        if (role === 'SUPERADMIN') {
          return reply.status(403).send({ message: 'Solo un Superadministrador puede asignar el rol SUPERADMIN.' });
        }
        if (area_id !== undefined && area_id !== request.user.area_id) {
          return reply.status(403).send({ message: 'No puedes trasladar colaboradores a otra área.' });
        }
      }

      if (typeof is_active === 'boolean') {
        db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(is_active ? 1 : 0, id);
      }
      if (typeof is_generalist === 'boolean') {
        db.prepare(`UPDATE users SET is_generalist = ? WHERE id = ?`).run(is_generalist ? 1 : 0, id);
      }
      if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
        db.prepare(`UPDATE users SET color = ? WHERE id = ?`).run(color, id);
      }
      if (role && ['SUPERADMIN', 'ADMIN', 'EMPLOYEE'].includes(role)) {
        db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(role, id);
      }
      if (area_id !== undefined && request.user.role === 'SUPERADMIN') {
        if (area_id !== null) {
          const areaExists = db.prepare(`SELECT id FROM areas WHERE id = ?`).get(area_id);
          if (!areaExists) {
            return reply.status(400).send({ message: 'El área seleccionada no existe.' });
          }
        }
        db.prepare(`UPDATE users SET area_id = ? WHERE id = ?`).run(area_id, id);
        // Sincronizar también el área de sus solicitudes futuras programadas
        db.prepare(`UPDATE vacation_requests SET area_id = ? WHERE user_id = ? AND status = 'SCHEDULED'`).run(
          area_id,
          id
        );
      }
      if (password && password.length >= 4) {
        const hash = bcrypt.hashSync(password, 10);
        db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, id);
      }
      return { ok: true };
    }
  );

  fastify.post<{ Params: { id: string }; Body: { days_delta: number; description: string } }>(
    '/:id/adjust-balance',
    {
      preHandler: [fastify.requireAdmin],
      schema: {
        body: {
          type: 'object',
          required: ['days_delta', 'description'],
          properties: {
            days_delta: { type: 'number' },
            description: { type: 'string', minLength: 3 }
          }
        }
      }
    },
    async (request, reply) => {
      const userId = Number(request.params.id);
      const { days_delta, description } = request.body;

      try {
        const current_balance = runImmediateTransaction(() => {
          const user = db
            .prepare(`SELECT current_balance, area_id, role FROM users WHERE id = ?`)
            .get(userId) as { current_balance: number; area_id: number | null; role: UserRole } | undefined;

          if (!user) {
            throw Object.assign(new Error('Usuario no encontrado.'), { statusCode: 404 });
          }

          if (
            request.user.role === 'ADMIN' &&
            (user.area_id !== request.user.area_id || user.role === 'SUPERADMIN')
          ) {
            throw Object.assign(new Error('No puedes ajustar el saldo de colaboradores de otra área.'), {
              statusCode: 403
            });
          }

          const newBalance = Number((user.current_balance + days_delta).toFixed(2));
          db.prepare(`UPDATE users SET current_balance = ? WHERE id = ?`).run(newBalance, userId);

          db.prepare(`
            INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, description)
            VALUES (?, 'MANUAL_ADJUSTMENT', ?, ?, ?)
          `).run(userId, days_delta, newBalance, description);

          return newBalance;
        });

        return { ok: true, current_balance };
      } catch (err: any) {
        if (err.statusCode) return reply.status(err.statusCode).send({ message: err.message });
        throw err;
      }
    }
  );
}