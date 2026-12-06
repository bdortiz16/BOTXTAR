'use strict';

/**
 * Esquema de Coinland, igual para SQLite y Postgres.
 *
 * Lo unico que cambia entre motores es como se declara la clave primaria
 * autoincremental, asi que se pasa como parametro. Se usa INTEGER y no BIGINT
 * a proposito: Postgres devuelve bigint como texto y eso obligaria a convertir
 * identificadores en todo el codigo.
 *
 * El dinero se guarda como texto decimal, nunca como float: ver src/money.js.
 */
function ddl({ pk }) {
  return [
    // Categorias. `kind` separa las de inversion de las de gasto, para que el
    // selector de cada formulario ofrezca solo lo que corresponde.
    `CREATE TABLE IF NOT EXISTS categories (
      id         ${pk},
      slug       TEXT NOT NULL,
      name       TEXT NOT NULL,
      kind       TEXT NOT NULL,            -- INVERSION | GASTO
      color      TEXT NOT NULL DEFAULT '#16a34a',
      icon       TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 100,
      active     INTEGER NOT NULL DEFAULT 1,
      UNIQUE (slug, kind)
    )`,

    `CREATE TABLE IF NOT EXISTS investments (
      id           ${pk},
      name         TEXT NOT NULL,
      category_id  INTEGER REFERENCES categories(id),
      status       TEXT NOT NULL DEFAULT 'ACTIVA',   -- ACTIVA | PAUSADA | CERRADA
      counterparty TEXT NOT NULL DEFAULT '',          -- a quien, para prestamos
      started_on   TEXT NOT NULL,                     -- YYYY-MM-DD
      closed_on    TEXT,
      target_rate  TEXT NOT NULL DEFAULT '',          -- % anual esperado, informativo
      notes        TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_inv_status ON investments(status)',
    'CREATE INDEX IF NOT EXISTS idx_inv_category ON investments(category_id)',

    /*
     * Todo movimiento de dinero vive aqui, con o sin inversion asociada:
     *   APORTE      dinero que pongo en una inversion
     *   RETIRO      capital que recupero de una inversion
     *   RENDIMIENTO lo que esa inversion produjo (intereses, renta, utilidad)
     *   GASTO       un costo (de una inversion, o un gasto general)
     *   INGRESO     dinero que entra sin venir de una inversion
     *
     * Con una sola tabla el saldo nunca puede discrepar entre dos vistas.
     */
    `CREATE TABLE IF NOT EXISTS movements (
      id            ${pk},
      investment_id INTEGER REFERENCES investments(id) ON DELETE CASCADE,
      category_id   INTEGER REFERENCES categories(id),
      kind          TEXT NOT NULL,
      amount        TEXT NOT NULL,
      moved_on      TEXT NOT NULL,                    -- YYYY-MM-DD
      note          TEXT NOT NULL DEFAULT '',
      created_by    TEXT NOT NULL DEFAULT '',
      created_at    TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_mov_investment ON movements(investment_id)',
    'CREATE INDEX IF NOT EXISTS idx_mov_date ON movements(moved_on)',
    'CREATE INDEX IF NOT EXISTS idx_mov_kind ON movements(kind)',

    `CREATE TABLE IF NOT EXISTS users (
      id            ${pk},
      username      TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'OPERATOR',
      active        INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT NOT NULL,
      last_login_at TEXT
    )`,

    `CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS audit_log (
      id      ${pk},
      at      TEXT NOT NULL,
      actor   TEXT NOT NULL DEFAULT '',
      action  TEXT NOT NULL,
      detail  TEXT NOT NULL DEFAULT ''
    )`,
  ];
}

/** Categorias de inversion, tomadas de como se agrupan las cosas en la vida real. */
const SEED_CATEGORIES = [
  { slug: 'inmuebles', name: 'Inmuebles',  kind: 'INVERSION', color: '#15803d', icon: '🏠', sort_order: 10 },
  { slug: 'vehiculos', name: 'Vehículos',  kind: 'INVERSION', color: '#0f766e', icon: '🚗', sort_order: 20 },
  { slug: 'negocio',   name: 'Negocio',    kind: 'INVERSION', color: '#ca8a04', icon: '🏪', sort_order: 30 },
  { slug: 'prestamos', name: 'Préstamos',  kind: 'INVERSION', color: '#1d4ed8', icon: '🤝', sort_order: 40 },
  { slug: 'cripto',    name: 'Cripto',     kind: 'INVERSION', color: '#7c3aed', icon: '🪙', sort_order: 50 },
  { slug: 'otros',     name: 'Otros',      kind: 'INVERSION', color: '#64748b', icon: '📦', sort_order: 90 },

  { slug: 'hogar',      name: 'Hogar',       kind: 'GASTO', color: '#15803d', icon: '🏡', sort_order: 10 },
  { slug: 'transporte', name: 'Transporte',  kind: 'GASTO', color: '#0f766e', icon: '⛽', sort_order: 20 },
  { slug: 'comida',     name: 'Comida',      kind: 'GASTO', color: '#ca8a04', icon: '🍽', sort_order: 30 },
  { slug: 'servicios',  name: 'Servicios',   kind: 'GASTO', color: '#1d4ed8', icon: '💡', sort_order: 40 },
  { slug: 'salud',      name: 'Salud',       kind: 'GASTO', color: '#be123c', icon: '🩺', sort_order: 50 },
  { slug: 'impuestos',  name: 'Impuestos',   kind: 'GASTO', color: '#7c3aed', icon: '🧾', sort_order: 60 },
  { slug: 'personal',   name: 'Personal',    kind: 'GASTO', color: '#c2410c', icon: '👤', sort_order: 70 },
  { slug: 'otros',      name: 'Otros',       kind: 'GASTO', color: '#64748b', icon: '📦', sort_order: 90 },
];

module.exports = { ddl, SEED_CATEGORIES };
