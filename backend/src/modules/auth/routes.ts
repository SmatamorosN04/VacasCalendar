import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from '../../db/connection.js';
import type { UserRole } from '../../plugins/auth.js';

interface AuthUserRow {
  id: number;
  name: string;
  username: string;
  password_hash: string;
  role: UserRole;
  area_id: number | null;
  area_name: string | null;
  area_code: string | null;
  is_generalist: number;
  color: string;
  color_confirmed: number;
  is_active: number;
  current_balance: number;
}

export async function authRoutes(fastify: FastifyInstance) {
  fastify.post<{ Body: { username: string; password: string } }>(
    '/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string', minLength: 2 },
            password: { type: 'string', minLength: 4 }
          }
        }
      }
    },
    async (request, reply) => {
      const { username, password } = request.body;
      const normalized = username.toLowerCase().trim();

      const user = db
        .prepare(`
          SELECT
            u.id, u.name, u.username, u.password_hash, u.role, u.area_id,
            a.name AS area_name, a.code AS area_code,
            u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance
          FROM users u
          LEFT JOIN areas a ON a.id = u.area_id
          WHERE u.username = ?
        `)
        .get(normalized) as AuthUserRow | undefined;

      if (!user || !user.is_active) {
        return reply.status(401).send({ message: 'Usuario o contraseña incorrectos.' });
      }

      const validPassword = bcrypt.compareSync(password, user.password_hash);
      if (!validPassword) {
        return reply.status(401).send({ message: 'Usuario o contraseña incorrectos.' });
      }

      const token = fastify.jwt.sign({
        id: user.id,
        username: user.username,
        role: user.role,
        area_id: user.area_id ?? null
      });

      return {
        token,
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          role: user.role,
          area_id: user.area_id ?? null,
          area_name: user.area_name ?? null,
          area_code: user.area_code ?? null,
          is_generalist: Boolean(user.is_generalist),
          color: user.color,
          color_confirmed: Boolean(user.color_confirmed),
          current_balance: user.current_balance
        }
      };
    }
  );

  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const user = db
      .prepare(`
        SELECT
          u.id, u.name, u.username, u.role, u.area_id,
          a.name AS area_name, a.code AS area_code,
          u.is_generalist, u.color, u.color_confirmed, u.is_active, u.current_balance
        FROM users u
        LEFT JOIN areas a ON a.id = u.area_id
        WHERE u.id = ?
      `)
      .get(request.user.id) as Omit<AuthUserRow, 'password_hash'> | undefined;

    if (!user || !user.is_active) {
      return reply.status(401).send({ message: 'Usuario inactivo o no encontrado.' });
    }

    return {
      ...user,
      area_id: user.area_id ?? null,
      area_name: user.area_name ?? null,
      area_code: user.area_code ?? null,
      is_generalist: Boolean(user.is_generalist),
      color_confirmed: Boolean(user.color_confirmed)
    };
  });
}