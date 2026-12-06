'use strict';

const config = require('../config');
const { createSqlite } = require('./sqlite');
const { createPostgres } = require('./postgres');
const { SEED_CATEGORIES } = require('./schema');

/**
 * Elige el motor segun el entorno:
 *
 *  - Con POSTGRES_URL o DATABASE_URL definido, usa Postgres. Es lo que hace
 *    falta en Vercel, donde el disco del contenedor se borra en cada
 *    despliegue y un archivo SQLite se perderia con todos los datos.
 *  - Sin esas variables, usa el SQLite que trae Node. Asi el entorno local y
 *    las pruebas no necesitan instalar ni levantar nada.
 */
const db = config.databaseUrl
  ? createPostgres(config.databaseUrl)
  : createSqlite(config.dbFile);

async function seed() {
  for (const c of SEED_CATEGORIES) {
    await db.run(
      `INSERT INTO categories (slug, name, kind, color, icon, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (slug, kind) DO NOTHING`,
      [c.slug, c.name, c.kind, c.color, c.icon, c.sort_order]
    );
  }
}

let initPromise = null;

/**
 * Crea el esquema y los datos iniciales. Es idempotente y se ejecuta una sola
 * vez por instancia: en Vercel cada arranque en frio la llama de nuevo.
 */
function init() {
  initPromise ||= (async () => {
    await db.createSchema();
    await seed();
    return db;
  })().catch((err) => {
    initPromise = null; // permite reintentar en la proxima peticion
    throw err;
  });
  return initPromise;
}

module.exports = { db, init, seed, SEED_CATEGORIES };
