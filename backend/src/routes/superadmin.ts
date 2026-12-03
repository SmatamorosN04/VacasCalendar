import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/connection.js';

interface HttpError extends Error {
  statusCode?: number;
}

interface ColumnDefinitionInput {
  name: string;
  type: string;
  primaryKey?: boolean;
  autoIncrement?: boolean;
  notNull?: boolean;
  unique?: boolean;
  defaultValue?: string | number | boolean | null;
}

function createHttpError(message: string, statusCode = 400): HttpError {
  const err = new Error(message) as HttpError;
  err.statusCode = statusCode;
  return err;
}

function assertValidIdentifier(name: unknown, label = 'Identificador'): string {
  if (!name || typeof name !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(name)) {
    throw createHttpError(
      `${label} inválido: "${String(name ?? '')}". Usa solo letras, números y guion bajo.`,
      400
    );
  }
  return name;
}

const ALLOWED_SQLITE_TYPES = new Set([
  'INTEGER',
  'TEXT',
  'REAL',
  'BLOB',
  'NUMERIC',
  'BOOLEAN',
  'DATE',
  'DATETIME'
]);

function normalizeColumnType(rawType: unknown): string {
  const upper = String(rawType || 'TEXT').trim().toUpperCase();
  if (!ALLOWED_SQLITE_TYPES.has(upper)) {
    throw createHttpError(`Tipo de dato no soportado: ${String(rawType)}`, 400);
  }
  return upper;
}

function getAllUserTables() {
  const rows = db
    .prepare(
      `SELECT name, sql
       FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`
    )
    .all() as Array<{ name: string; sql: string }>;

  return rows.map((t) => {
    const countRow = db.prepare(`SELECT COUNT(*) as total FROM "${t.name}"`).get() as { total: number };
    const columns = db.prepare(`PRAGMA table_info("${t.name}")`).all();
    return {
      name: t.name,
      sql: t.sql,
      rowCount: Number(countRow?.total || 0),
      columnsCount: columns.length
    };
  });
}

export default async function superadminRoutes(fastify: FastifyInstance) {
  // Protección estricta: ÚNICAMENTE el usuario con username === 'admin' (ignora rol ADMIN de otros usuarios)
  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const appAny = fastify as unknown as {
      authenticate?: (req: FastifyRequest, rep: FastifyReply) => Promise<void>;
    };

    if (typeof appAny.authenticate === 'function') {
      await appAny.authenticate(request, reply);
      if (reply.sent) return;
    }

    const user = (request as unknown as { user?: { username?: string } }).user;
    if (!user || user.username?.trim().toLowerCase() !== 'admin') {
      return reply
        .status(403)
        .send({ message: 'Acceso restringido exclusivamente al usuario "admin".' });
    }
  });

  // 1. Resumen general de la BD y lista de tablas
  fastify.get('/overview', async () => {
    const tables = getAllUserTables();
    const pageCount = (db.prepare('PRAGMA page_count').get() as { page_count?: number })?.page_count || 0;
    const pageSize = (db.prepare('PRAGMA page_size').get() as { page_size?: number })?.page_size || 4096;
    const journalMode = (db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string })?.journal_mode || 'wal';
    const foreignKeys = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number })?.foreign_keys || 0;

    return {
      engine: 'SQLite (node:sqlite)',
      sizeBytes: pageCount * pageSize,
      journalMode,
      foreignKeys: Boolean(foreignKeys),
      tables
    };
  });

  // 2. Esquema detallado + registros paginados de una tabla
  fastify.get<{
    Params: { table: string };
    Querystring: { limit?: string; offset?: string; search?: string };
  }>('/tables/:table', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const limit = Math.min(Math.max(Number(request.query.limit) || 50, 1), 500);
    const offset = Math.max(Number(request.query.offset) || 0, 0);
    const search = String(request.query.search || '').trim();

    const exists = db
      .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(table) as { name: string; sql: string } | undefined;

    if (!exists) {
      throw createHttpError(`La tabla "${table}" no existe.`, 404);
    }

    const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
      cid: number;
      name: string;
      type: string;
      notnull: number;
      dflt_value: unknown;
      pk: number;
    }>;
    const foreignKeys = db.prepare(`PRAGMA foreign_key_list("${table}")`).all();
    const indexes = db.prepare(`PRAGMA index_list("${table}")`).all();

    let whereClause = '';
    const params: string[] = [];

    if (search && columns.length > 0) {
      const conditions = columns.map((c) => `CAST("${c.name}" AS TEXT) LIKE ?`);
      whereClause = `WHERE ${conditions.join(' OR ')}`;
      for (let i = 0; i < columns.length; i++) {
        params.push(`%${search}%`);
      }
    }

    const totalRow = db
      .prepare(`SELECT COUNT(*) as total FROM "${table}" ${whereClause}`)
      .get(...params) as { total: number };

    const rows = db
      .prepare(
        `SELECT rowid AS _rowid_, * FROM "${table}" ${whereClause} ORDER BY rowid DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    return {
      table,
      createSql: exists.sql,
      columns,
      foreignKeys,
      indexes,
      total: Number(totalRow?.total || 0),
      limit,
      offset,
      rows
    };
  });

  // 3. Crear nueva tabla
  fastify.post<{
    Body: { name?: string; columns?: ColumnDefinitionInput[] };
  }>('/tables', async (request) => {
    const table = assertValidIdentifier(request.body?.name, 'Nombre de tabla');
    const columns = request.body?.columns;

    if (!Array.isArray(columns) || columns.length === 0) {
      throw createHttpError('Debes definir al menos una columna.', 400);
    }

    const colDefs = columns.map((col) => {
      const colName = assertValidIdentifier(col.name, 'Columna');
      const colType = normalizeColumnType(col.type);
      const parts = [`"${colName}" ${colType}`];

      if (col.primaryKey) {
        parts.push('PRIMARY KEY');
        if (col.autoIncrement && colType === 'INTEGER') {
          parts.push('AUTOINCREMENT');
        }
      }
      if (col.notNull && !col.primaryKey) {
        parts.push('NOT NULL');
      }
      if (col.unique && !col.primaryKey) {
        parts.push('UNIQUE');
      }
      if (col.defaultValue !== undefined && col.defaultValue !== null && String(col.defaultValue).trim() !== '') {
        const rawDef = String(col.defaultValue).trim();
        if (/^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|NULL|TRUE|FALSE|-?\d+(\.\d+)?)$/i.test(rawDef)) {
          parts.push(`DEFAULT ${rawDef}`);
        } else {
          parts.push(`DEFAULT '${rawDef.replace(/'/g, "''")}'`);
        }
      }

      return parts.join(' ');
    });

    const ddl = `CREATE TABLE "${table}" (\n  ${colDefs.join(',\n  ')}\n);`;
    db.exec(ddl);

    return { ok: true, table, ddl };
  });

  // 4. Eliminar una tabla
  fastify.delete<{ Params: { table: string } }>('/tables/:table', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    db.exec(`DROP TABLE IF EXISTS "${table}";`);
    return { ok: true, dropped: table };
  });

  // 5. Agregar columna a una tabla existente
  fastify.post<{
    Params: { table: string };
    Body: { name?: string; type?: string; notNull?: boolean; defaultValue?: string | number | null };
  }>('/tables/:table/columns', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const colName = assertValidIdentifier(request.body?.name, 'Columna');
    const colType = normalizeColumnType(request.body?.type);
    const notNull = Boolean(request.body?.notNull);
    const defaultValue = request.body?.defaultValue;

    const parts = [`ALTER TABLE "${table}" ADD COLUMN "${colName}" ${colType}`];

    if (notNull) {
      parts.push('NOT NULL');
    }

    if (defaultValue !== undefined && defaultValue !== null && String(defaultValue).trim() !== '') {
      const rawDef = String(defaultValue).trim();
      if (/^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|NULL|TRUE|FALSE|-?\d+(\.\d+)?)$/i.test(rawDef)) {
        parts.push(`DEFAULT ${rawDef}`);
      } else {
        parts.push(`DEFAULT '${rawDef.replace(/'/g, "''")}'`);
      }
    } else if (notNull) {
      const fallback = colType === 'INTEGER' || colType === 'REAL' || colType === 'NUMERIC' ? '0' : "''";
      parts.push(`DEFAULT ${fallback}`);
    }

    const ddl = `${parts.join(' ')};`;
    db.exec(ddl);

    return { ok: true, ddl };
  });

  // 6. Renombrar columna
  fastify.patch<{
    Params: { table: string; column: string };
    Body: { newName?: string };
  }>('/tables/:table/columns/:column/rename', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const oldCol = assertValidIdentifier(request.params.column, 'Columna actual');
    const newCol = assertValidIdentifier(request.body?.newName, 'Nuevo nombre de columna');

    const ddl = `ALTER TABLE "${table}" RENAME COLUMN "${oldCol}" TO "${newCol}";`;
    db.exec(ddl);
    return { ok: true, ddl };
  });

  // 7. Eliminar columna
  fastify.delete<{
    Params: { table: string; column: string };
  }>('/tables/:table/columns/:column', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const column = assertValidIdentifier(request.params.column, 'Columna');

    const ddl = `ALTER TABLE "${table}" DROP COLUMN "${column}";`;
    db.exec(ddl);
    return { ok: true, ddl };
  });

  // 8. Insertar fila en una tabla
  fastify.post<{
    Params: { table: string };
    Body: { data?: Record<string, unknown> };
  }>('/tables/:table/rows', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const data = request.body?.data || {};
    const keys = Object.keys(data).filter((k) => k !== '_rowid_');

    if (keys.length === 0) {
      const info = db.prepare(`INSERT INTO "${table}" DEFAULT VALUES`).run();
      return { ok: true, lastInsertRowid: Number(info.lastInsertRowid) };
    }

    const safeCols = keys.map((k) => assertValidIdentifier(k, 'Columna'));
    const placeholders = safeCols.map(() => '?').join(', ');
    const values = safeCols.map((k) => (data[k] === '' ? null : (data[k] as string | number | null)));

    const sql = `INSERT INTO "${table}" (${safeCols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`;
    const info = db.prepare(sql).run(...values);

    return { ok: true, lastInsertRowid: Number(info.lastInsertRowid) };
  });

  // 9. Actualizar fila por _rowid_
  fastify.patch<{
    Params: { table: string; rowid: string };
    Body: { data?: Record<string, unknown> };
  }>('/tables/:table/rows/:rowid', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const rowid = Number(request.params.rowid);
    if (!Number.isInteger(rowid)) {
      throw createHttpError('rowid inválido', 400);
    }

    const data = request.body?.data || {};
    const keys = Object.keys(data).filter((k) => k !== '_rowid_');
    if (keys.length === 0) {
      return { ok: true, changes: 0 };
    }

    const safeCols = keys.map((k) => assertValidIdentifier(k, 'Columna'));
    const setClause = safeCols.map((c) => `"${c}" = ?`).join(', ');
    const values = safeCols.map((k) => data[k] as string | number | null);

    const sql = `UPDATE "${table}" SET ${setClause} WHERE rowid = ?`;
    const info = db.prepare(sql).run(...values, rowid);

    return { ok: true, changes: Number(info.changes) };
  });

  // 10. Eliminar fila por _rowid_
  fastify.delete<{
    Params: { table: string; rowid: string };
  }>('/tables/:table/rows/:rowid', async (request) => {
    const table = assertValidIdentifier(request.params.table, 'Tabla');
    const rowid = Number(request.params.rowid);
    if (!Number.isInteger(rowid)) {
      throw createHttpError('rowid inválido', 400);
    }

    const info = db.prepare(`DELETE FROM "${table}" WHERE rowid = ?`).run(rowid);
    return { ok: true, changes: Number(info.changes) };
  });

  // 11. Consola SQL directa (SELECT / PRAGMA / DML / DDL)
  fastify.post<{
    Body: { sql?: string };
  }>('/sql', async (request) => {
    const rawSql = String(request.body?.sql || '').trim();
    if (!rawSql) {
      throw createHttpError('La consulta SQL no puede estar vacía.', 400);
    }

    const start = performance.now();
    const firstWord = rawSql
      .replace(/^(--.*$|\/\*[\s\S]*?\*\/|\s)+/gm, '')
      .split(/\s+/)[0]
      ?.toUpperCase();

    const isReadQuery = ['SELECT', 'PRAGMA', 'WITH', 'EXPLAIN'].includes(firstWord || '');

    if (isReadQuery) {
      const rows = db.prepare(rawSql).all() as Array<Record<string, unknown>>;
      const durationMs = Number((performance.now() - start).toFixed(2));
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      return {
        type: 'QUERY',
        columns,
        rows,
        rowCount: rows.length,
        durationMs
      };
    }

    db.exec(rawSql);
    const durationMs = Number((performance.now() - start).toFixed(2));
    return {
      type: 'EXEC',
      message: 'Sentencia ejecutada correctamente.',
      durationMs
    };
  });

  // 12. Descargar respaldo binario .sqlite
  fastify.get('/backup', async (_request, reply) => {
    const dbAny = db as unknown as { location?: () => string | null };
    const dbLocation = typeof dbAny.location === 'function' ? dbAny.location() : null;

    if (!dbLocation || dbLocation === ':memory:' || !fs.existsSync(dbLocation)) {
      return reply.status(400).send({ message: 'La base de datos está en memoria o no tiene ruta física.' });
    }

    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignorar si no está en modo WAL
    }

    const filename = `vacascalendar_backup_${new Date().toISOString().slice(0, 10)}.sqlite`;
    reply.header('Content-Type', 'application/x-sqlite3');
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    return reply.send(fs.createReadStream(path.resolve(dbLocation)));
  });
}