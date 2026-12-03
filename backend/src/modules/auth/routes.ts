import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from '../../db/connection.js';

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
          SELECT id, name, username, password_hash, role, is_generalist, color, color_confirmed, is_active, current_balance
          FROM users WHERE username = ?
        `)
        .get(normalized) as
        | {
            id: number;
            name: string;
            username: string;
            password_hash: string;
            role: 'ADMIN' | 'EMPLOYEE';
            is_generalist: number;
            color: string;
            color_confirmed: number;
            is_active: number;
            current_balance: number;
          }
        | undefined;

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
        role: user.role
      });

      return {
        token,
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          role: user.role,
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
        SELECT id, name, username, role, is_generalist, color, color_confirmed, is_active, current_balance
        FROM users WHERE id = ?
      `)
      .get(request.user.id) as
      | {
          id: number;
          name: string;
          username: string;
          role: 'ADMIN' | 'EMPLOYEE';
          is_generalist: number;
          color: string;
          color_confirmed: number;
          is_active: number;
          current_balance: number;
        }
      | undefined;

    if (!user || !user.is_active) {
      return reply.status(401).send({ message: 'Usuario inactivo o no encontrado.' });
    }

    return {
      ...user,
      is_generalist: Boolean(user.is_generalist),
      color_confirmed: Boolean(user.color_confirmed)
    };
  });
}