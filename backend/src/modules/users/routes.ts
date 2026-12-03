import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db, runImmediateTransaction } from '../../db/connection.js';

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
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request) => {
    if (request.user.role === 'ADMIN') {
      return db
        .prepare(`
          SELECT id, name, username, role, is_generalist, color, color_confirmed, is_active, current_balance, created_at
          FROM users ORDER BY name ASC
        `)
        .all();
    }
    return db
      .prepare(`
        SELECT id, name, username, role, is_generalist, color, is_active
        FROM users WHERE is_active = 1 ORDER BY name ASC
      `)
      .all();
  });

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
        | { id: number; username: string; role: 'ADMIN' | 'EMPLOYEE'; password_hash: string; current_balance: number }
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
          SELECT id, name, username, role, is_generalist, color, color_confirmed, is_active, current_balance
          FROM users WHERE id = ?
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
      role: 'ADMIN' | 'EMPLOYEE';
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
            role: { type: 'string', enum: ['ADMIN', 'EMPLOYEE'] },
            is_generalist: { type: 'boolean', default: false },
            color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            initial_balance: { type: 'number', default: 0 }
          }
        }
      }
    },
    async (request, reply) => {
      const { name, username, password, role, is_generalist = false, initial_balance = 0 } = request.body;
      const normalizedUsername = username.toLowerCase().trim();
      const hash = bcrypt.hashSync(password, 10);

      const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get() as { cnt: number };
      const assignedColor = request.body.color || USER_COLOR_PALETTE[countRow.cnt % USER_COLOR_PALETTE.length];

      try {
        const id = runImmediateTransaction(() => {
          const res = db
            .prepare(`
              INSERT INTO users (name, username, password_hash, role, is_generalist, color, color_confirmed, is_active, current_balance)
              VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)
            `)
            .run(name.trim(), normalizedUsername, hash, role, is_generalist ? 1 : 0, assignedColor, initial_balance);

          const userId = Number(res.lastInsertRowid);

          if (initial_balance !== 0) {
            db.prepare(`
              INSERT INTO balance_ledger (user_id, movement_type, days_delta, balance_after, description)
              VALUES (?, 'MANUAL_ADJUSTMENT', ?, ?, 'Saldo acumulado inicial')
            `).run(userId, initial_balance, initial_balance);
          }

          return userId;
        });

        return reply.status(201).send({
          id,
          name: name.trim(),
          username: normalizedUsername,
          role,
          is_generalist: is_generalist ? 1 : 0,
          color: assignedColor,
          color_confirmed: 0,
          is_active: 1,
          current_balance: initial_balance
        });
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
    Body: { is_active?: boolean; is_generalist?: boolean; color?: string; password?: string; role?: 'ADMIN' | 'EMPLOYEE' };
  }>(
    '/:id',
    { preHandler: [fastify.requireAdmin] },
    async (request) => {
      const id = Number(request.params.id);
      const { is_active, is_generalist, color, password, role } = request.body;

      if (typeof is_active === 'boolean') {
        db.prepare(`UPDATE users SET is_active = ? WHERE id = ?`).run(is_active ? 1 : 0, id);
      }
      if (typeof is_generalist === 'boolean') {
        db.prepare(`UPDATE users SET is_generalist = ? WHERE id = ?`).run(is_generalist ? 1 : 0, id);
      }
      if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
        db.prepare(`UPDATE users SET color = ? WHERE id = ?`).run(color, id);
      }
      if (role) {
        db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(role, id);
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
            .prepare(`SELECT current_balance FROM users WHERE id = ?`)
            .get(userId) as { current_balance: number } | undefined;

          if (!user) {
            throw Object.assign(new Error('Usuario no encontrado.'), { statusCode: 404 });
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