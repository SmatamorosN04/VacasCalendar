import { FastifyInstance } from 'fastify';
import { db } from '../../db/connection.js';

export async function areaRoutes(fastify: FastifyInstance) {
  // Listar áreas: SUPERADMIN ve todas; ADMIN/EMPLOYEE ven solo su propia área
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request) => {
    if (request.user.role === 'SUPERADMIN') {
      return db
        .prepare(`
          SELECT
            a.id, a.name, a.code, a.description, a.is_active, a.created_at,
            COUNT(u.id) AS users_count
          FROM areas a
          LEFT JOIN users u ON u.area_id = a.id AND u.is_active = 1
          GROUP BY a.id
          ORDER BY a.name ASC
        `)
        .all();
    }

    if (!request.user.area_id) {
      return [];
    }

    return db
      .prepare(`
        SELECT id, name, code, description, is_active, created_at
        FROM areas
        WHERE id = ?
      `)
      .all(request.user.area_id);
  });

  // Crear nueva área (solo SUPERADMIN)
  fastify.post<{
    Body: { name: string; code: string; description?: string };
  }>(
    '/',
    { preHandler: [fastify.requireSuperAdmin] },
    async (request, reply) => {
      const name = String(request.body?.name || '').trim();
      const code = String(request.body?.code || '').trim().toUpperCase();
      const description = request.body?.description ? String(request.body.description).trim() : null;

      if (name.length < 2 || code.length < 2) {
        return reply.status(400).send({ message: 'Nombre y código del área son obligatorios (mínimo 2 caracteres).' });
      }

      const duplicate = db
        .prepare(`SELECT id FROM areas WHERE LOWER(name) = LOWER(?) OR UPPER(code) = ?`)
        .get(name, code);
      if (duplicate) {
        return reply.status(409).send({ message: 'Ya existe un área con ese nombre o código.' });
      }

      const info = db
        .prepare(`INSERT INTO areas (name, code, description, is_active) VALUES (?, ?, ?, 1)`)
        .run(name, code, description);

      return db.prepare(`SELECT * FROM areas WHERE id = ?`).get(Number(info.lastInsertRowid));
    }
  );

  // Actualizar área (solo SUPERADMIN)
  fastify.patch<{
    Params: { id: string };
    Body: { name?: string; code?: string; description?: string; is_active?: boolean };
  }>(
    '/:id',
    { preHandler: [fastify.requireSuperAdmin] },
    async (request, reply) => {
      const areaId = Number(request.params.id);
      const current = db.prepare(`SELECT * FROM areas WHERE id = ?`).get(areaId) as
        | { id: number; name: string; code: string; description: string | null; is_active: number }
        | undefined;

      if (!current) {
        return reply.status(404).send({ message: 'Área no encontrada.' });
      }

      const nextName = request.body?.name !== undefined ? String(request.body.name).trim() : current.name;
      const nextCode = request.body?.code !== undefined ? String(request.body.code).trim().toUpperCase() : current.code;
      const nextDesc =
        request.body?.description !== undefined
          ? String(request.body.description).trim() || null
          : current.description;
      const nextActive =
        request.body?.is_active !== undefined ? (request.body.is_active ? 1 : 0) : current.is_active;

      if (nextName.length < 2 || nextCode.length < 2) {
        return reply.status(400).send({ message: 'Nombre y código inválidos.' });
      }

      const conflict = db
        .prepare(`SELECT id FROM areas WHERE id != ? AND (LOWER(name) = LOWER(?) OR UPPER(code) = ?)`)
        .get(areaId, nextName, nextCode);
      if (conflict) {
        return reply.status(409).send({ message: 'Otro departamento ya usa ese nombre o código.' });
      }

      db.prepare(`
        UPDATE areas
        SET name = ?, code = ?, description = ?, is_active = ?
        WHERE id = ?
      `).run(nextName, nextCode, nextDesc, nextActive, areaId);

      return db.prepare(`SELECT * FROM areas WHERE id = ?`).get(areaId);
    }
  );
}