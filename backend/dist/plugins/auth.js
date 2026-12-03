import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import { env } from '../config/env.js';
export const authPlugin = fp(async (fastify) => {
    await fastify.register(fastifyJwt, {
        secret: env.JWT_SECRET,
        sign: { expiresIn: '7d' }
    });
    fastify.decorate('authenticate', async (request, reply) => {
        try {
            await request.jwtVerify();
        }
        catch {
            return reply.status(401).send({ message: 'No autorizado o sesión expirada.' });
        }
    });
    fastify.decorate('requireAdmin', async (request, reply) => {
        try {
            await request.jwtVerify();
            if (request.user.role !== 'ADMIN') {
                return reply.status(403).send({ message: 'Acceso restringido a administradores.' });
            }
        }
        catch {
            return reply.status(401).send({ message: 'No autorizado.' });
        }
    });
});
