'use strict';

const { db } = require('./db');
const money = require('./money');
const config = require('./config');
const { ValidationError } = money;

/* Tipos de movimiento. Cada uno dice que le hace al dinero. */
const KINDS = {
  APORTE:      { label: 'Aporte',      sign: +1, capital: +1, result: 0,  needsInvestment: true },
  RETIRO:      { label: 'Retiro',      sign: -1, capital: -1, result: 0,  needsInvestment: true },
  RENDIMIENTO: { label: 'Rendimiento', sign: +1, capital: 0,  result: +1, needsInvestment: true },
  GASTO:       { label: 'Gasto',       sign: -1, capital: 0,  result: -1, needsInvestment: false },
  INGRESO:     { label: 'Ingreso',     sign: +1, capital: 0,  result: +1, needsInvestment: false },
};

const STATUSES = ['ACTIVA', 'PAUSADA', 'CERRADA'];

/** Decimales de la moneda en uso. El peso colombiano no lleva centavos. */
const DECIMALS = config.currencyDecimals;

function today(tz = config.timezone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function firstOfMonth(date = today()) { return `${date.slice(0, 8)}01`; }

function str(v, max = 200) { return String(v ?? '').trim().slice(0, max); }

function isDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')); }

/** Texto escrito por una persona -> entero escalado, validado y positivo. */
function requirePositiveAmount(input, campo) {
  const v = money.requireAmount(input, campo);
  if (!money.isPositive(v)) throw new ValidationError(`El ${campo} debe ser mayor a 0`);
  return money.roundScaled(v, DECIMALS);
}

function fmt(decimalString) {
  return money.formatAmount(money.parseAmount(decimalString) ?? 0n, DECIMALS);
}

function toOut(scaled) {
  return {
    amount: money.toDecimalString(scaled, DECIMALS),
    display: money.formatAmount(scaled, DECIMALS),
  };
}

/**
 * Resume una lista de movimientos.
 *
 *   capital   = aportes - retiros      (lo que sigue metido ahi)
 *   producido = rendimientos - gastos  (lo que dio, neto de costos)
 *   aportado  = suma de aportes        (base para calcular la rentabilidad)
 *
 * La rentabilidad se mide sobre lo aportado y no sobre el capital actual: en
 * un prestamo ya devuelto el capital vuelve a cero, y dividir por cero no
 * diria nada util. Sobre lo aportado si: preste 10 y gane 2, 20%.
 */
function summarize(movements) {
  let aportado = 0n;
  let retirado = 0n;
  let rendimientos = 0n;
  let gastos = 0n;

  for (const m of movements) {
    const v = money.parseAmount(m.amount) ?? 0n;
    if (m.kind === 'APORTE') aportado += v;
    else if (m.kind === 'RETIRO') retirado += v;
    else if (m.kind === 'RENDIMIENTO' || m.kind === 'INGRESO') rendimientos += v;
    else if (m.kind === 'GASTO') gastos += v;
  }

  const capital = aportado - retirado;
  const producido = rendimientos - gastos;

  return {
    aportado, retirado, rendimientos, gastos, capital, producido,
    // Rentabilidad en puntos porcentuales, con dos decimales.
    rentabilidad: aportado === 0n ? null : money.divide(producido * 10000n, aportado),
  };
}

function summaryToOut(s) {
  return {
    aportado: toOut(s.aportado),
    retirado: toOut(s.retirado),
    rendimientos: toOut(s.rendimientos),
    gastos: toOut(s.gastos),
    capital: toOut(s.capital),
    producido: toOut(s.producido),
    rentabilidad: s.rentabilidad === null
      ? null
      : Number(money.toDecimalString(s.rentabilidad, 2)) / 100,
  };
}

/* ----------------------------- inversiones ------------------------------ */

function normalizeInvestment(input) {
  const name = str(input.name, 120);
  if (!name) throw new ValidationError('La inversión necesita un nombre');

  const status = STATUSES.includes(input.status) ? input.status : 'ACTIVA';
  const startedOn = isDate(input.started_on) ? input.started_on : today();
  const closedOn = isDate(input.closed_on) ? input.closed_on : null;
  if (closedOn && closedOn < startedOn) {
    throw new ValidationError('La fecha de cierre no puede ser anterior a la de inicio');
  }

  let targetRate = '';
  if (str(input.target_rate, 20)) {
    const r = money.parseAmount(input.target_rate);
    if (r === null) throw new ValidationError('El rendimiento esperado no es un número válido');
    targetRate = money.toDecimalString(r, 2);
  }

  return {
    name,
    category_id: input.category_id ? Number(input.category_id) : null,
    status,
    counterparty: str(input.counterparty, 120),
    started_on: startedOn,
    closed_on: closedOn,
    target_rate: targetRate,
    notes: str(input.notes, 1000),
  };
}

async function createInvestment(input, actor) {
  const inv = normalizeInvestment(input);
  const ahora = new Date().toISOString();

  return db.tx(async (conn) => {
    const row = await conn.get(
      `INSERT INTO investments (name, category_id, status, counterparty, started_on,
         closed_on, target_rate, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [inv.name, inv.category_id, inv.status, inv.counterparty, inv.started_on,
       inv.closed_on, inv.target_rate, inv.notes, ahora, ahora]
    );
    const id = Number(row.id);

    // El monto inicial es un aporte como cualquier otro: asi el historial
    // cuadra sin tener un campo "monto" que despues se desincronice.
    if (input.initial_amount !== undefined && str(input.initial_amount, 40) !== '') {
      const monto = requirePositiveAmount(input.initial_amount, 'MONTO');
      await conn.run(
        `INSERT INTO movements (investment_id, kind, amount, moved_on, note, created_by, created_at)
         VALUES (?, 'APORTE', ?, ?, ?, ?, ?)`,
        [id, money.toDecimalString(monto, DECIMALS), inv.started_on,
         'Aporte inicial', str(actor, 60), ahora]
      );
    }
    await audit(actor, 'INVERSION_CREAR', inv.name, conn);
    return id;
  });
}

async function updateInvestment(id, input, actor) {
  const inv = normalizeInvestment(input);
  const existe = await db.get('SELECT id FROM investments WHERE id = ?', [Number(id)]);
  if (!existe) throw new ValidationError('Inversión no encontrada');

  await db.run(
    `UPDATE investments SET name=?, category_id=?, status=?, counterparty=?,
       started_on=?, closed_on=?, target_rate=?, notes=?, updated_at=?
     WHERE id=?`,
    [inv.name, inv.category_id, inv.status, inv.counterparty, inv.started_on,
     inv.closed_on, inv.target_rate, inv.notes, new Date().toISOString(), Number(id)]
  );
  await audit(actor, 'INVERSION_EDITAR', inv.name);
  return Number(id);
}

async function deleteInvestment(id, actor) {
  const inv = await db.get('SELECT name FROM investments WHERE id = ?', [Number(id)]);
  if (!inv) throw new ValidationError('Inversión no encontrada');
  await db.run('DELETE FROM investments WHERE id = ?', [Number(id)]);
  await audit(actor, 'INVERSION_BORRAR', inv.name);
}

/** Lista las inversiones con su resumen, en una sola pasada por movimientos. */
async function listInvestments({ status } = {}) {
  const where = [];
  const params = [];
  if (status) { where.push('i.status = ?'); params.push(status); }

  const rows = await db.all(
    `SELECT i.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon
     FROM investments i
     LEFT JOIN categories c ON c.id = i.category_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY i.status, i.started_on DESC, i.id DESC`,
    params
  );
  if (!rows.length) return [];

  const marcas = rows.map(() => '?').join(',');
  const movs = await db.all(
    `SELECT investment_id, kind, amount FROM movements WHERE investment_id IN (${marcas})`,
    rows.map((r) => r.id)
  );

  const porInversion = new Map(rows.map((r) => [Number(r.id), []]));
  for (const m of movs) porInversion.get(Number(m.investment_id))?.push(m);

  return rows.map((r) => ({
    ...r,
    ...summaryToOut(summarize(porInversion.get(Number(r.id)) || [])),
  }));
}

async function getInvestment(id) {
  const inv = await db.get(
    `SELECT i.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon
     FROM investments i LEFT JOIN categories c ON c.id = i.category_id
     WHERE i.id = ?`, [Number(id)]
  );
  if (!inv) return null;
  const movimientos = await db.all(
    'SELECT * FROM movements WHERE investment_id = ? ORDER BY moved_on DESC, id DESC',
    [Number(id)]
  );
  return { ...inv, ...summaryToOut(summarize(movimientos)), movements: movimientos };
}

/* ----------------------------- movimientos ------------------------------ */

async function createMovement(input, actor) {
  const kind = String(input.kind || '').toUpperCase();
  const def = KINDS[kind];
  if (!def) throw new ValidationError(`Tipo de movimiento inválido: ${input.kind}`);

  const investmentId = input.investment_id ? Number(input.investment_id) : null;
  if (def.needsInvestment && !investmentId) {
    throw new ValidationError(`Un ${def.label.toLowerCase()} tiene que ir en una inversión`);
  }
  if (investmentId) {
    const existe = await db.get('SELECT id FROM investments WHERE id = ?', [investmentId]);
    if (!existe) throw new ValidationError('Inversión no encontrada');
  }

  const monto = requirePositiveAmount(input.amount, 'MONTO');
  const fecha = isDate(input.moved_on) ? input.moved_on : today();

  const row = await db.get(
    `INSERT INTO movements (investment_id, category_id, kind, amount, moved_on, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [investmentId, input.category_id ? Number(input.category_id) : null, kind,
     money.toDecimalString(monto, DECIMALS), fecha, str(input.note, 300),
     str(actor, 60), new Date().toISOString()]
  );
  await audit(actor, `MOV_${kind}`, `${fmt(money.toDecimalString(monto, DECIMALS))}`);
  return Number(row.id);
}

async function deleteMovement(id, actor) {
  const m = await db.get('SELECT kind, amount FROM movements WHERE id = ?', [Number(id)]);
  if (!m) throw new ValidationError('Movimiento no encontrado');
  await db.run('DELETE FROM movements WHERE id = ?', [Number(id)]);
  await audit(actor, 'MOV_BORRAR', `${m.kind} ${m.amount}`);
}

async function listMovements({ from, to, kind, investmentId, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (from) { where.push('m.moved_on >= ?'); params.push(from); }
  if (to) { where.push('m.moved_on <= ?'); params.push(to); }
  if (kind) { where.push('m.kind = ?'); params.push(kind); }
  if (investmentId) { where.push('m.investment_id = ?'); params.push(Number(investmentId)); }
  params.push(Number(limit));

  return db.all(
    `SELECT m.*, i.name AS investment_name, c.name AS category_name,
            c.color AS category_color, c.icon AS category_icon
     FROM movements m
     LEFT JOIN investments i ON i.id = m.investment_id
     LEFT JOIN categories c ON c.id = m.category_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY m.moved_on DESC, m.id DESC
     LIMIT ?`,
    params
  );
}

async function audit(actor, action, detail, conn = db) {
  await conn.run('INSERT INTO audit_log (at, actor, action, detail) VALUES (?,?,?,?)',
    [new Date().toISOString(), str(actor, 60), action, str(detail, 300)]);
}

module.exports = {
  KINDS, STATUSES, DECIMALS,
  today, firstOfMonth, summarize, summaryToOut, toOut, fmt,
  createInvestment, updateInvestment, deleteInvestment, listInvestments, getInvestment,
  createMovement, deleteMovement, listMovements, audit,
};
