import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import { preHandlerHookHandler } from 'fastify';
import { env } from '../config/env.js';

export type UserRole = 'SUPERADMIN' | 'ADMIN' | 'EMPLOYEE';

export interface JwtUserPayload {
  id: number;
  username: string;
  role: UserRole;
  area_id: number | null;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtUserPayload;
    user: JwtUserPayload;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: preHandlerHookHandler;
    requireAdmin: preHandlerHookHandler;
    requireSuperAdmin: preHandlerHookHandler;
  }
}

export const authPlugin = fp(async (fastify) => {
  await fastify.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: '7d' }
  });

  fastify.decorate('authenticate', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.status(401).send({ message: 'No autorizado o sesión expirada.' });
    }
  });

  fastify.decorate('requireAdmin', async (request, reply) => {
    try {
      await request.jwtVerify();
      if (request.user.role !== 'ADMIN' && request.user.role !== 'SUPERADMIN') {
        return reply.status(403).send({ message: 'Acceso restringido a administradores.' });
      }
    } catch {
      return reply.status(401).send({ message: 'No autorizado.' });
    }
  });

  fastify.decorate('requireSuperAdmin', async (request, reply) => {
    try {
      await request.jwtVerify();
      if (request.user.role !== 'SUPERADMIN') {
        return reply.status(403).send({ message: 'Acceso exclusivo para Superadministrador.' });
      }
    } catch {
      return reply.status(401).send({ message: 'No autorizado.' });
    }
  });
});