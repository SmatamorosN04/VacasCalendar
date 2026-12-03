import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from './config/env.js';
import { db } from './db/connection.js';
import { runMigrations } from './db/migrations.js';
import { runSeed } from './db/seed.js';
import { authPlugin } from './plugins/auth.js';
import { startAccrualCron } from './plugins/cron.js';
import { authRoutes } from './modules/auth/routes.js';
import { vacationRoutes } from './modules/vacations/routes.js';
import { ledgerRoutes } from './modules/ledger/routes.js';
import { settingsRoutes } from './modules/settings/routes.js';
import { userRoutes } from './modules/users/routes.js';
import { areaRoutes } from './modules/areas/routes.js';
import superadminRoutes from './routes/superadmin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../../frontend/dist');

async function bootstrap() {
  runMigrations();
  runSeed();

  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(authPlugin);

  app.get('/api/health', async () => {
    const settings = db.prepare(`SELECT * FROM system_settings WHERE id = 1`).get();
    return { status: 'ok', settings };
  });

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(vacationRoutes, { prefix: '/api/vacations' });
  await app.register(ledgerRoutes, { prefix: '/api/ledger' });
  await app.register(settingsRoutes, { prefix: '/api/settings' });
  await app.register(userRoutes, { prefix: '/api/users' });
  await app.register(areaRoutes, { prefix: '/api/areas' });
  await app.register(superadminRoutes, { prefix: '/api/superadmin' });

  if (fs.existsSync(publicDir)) {
    await app.register(fastifyStatic, {
      root: publicDir,
      prefix: '/'
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.status(404).send({ message: 'Endpoint no encontrado.' });
      }
      return reply.sendFile('index.html');
    });
  }

  startAccrualCron();

  await app.listen({ port: env.PORT, host: env.HOST });
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});