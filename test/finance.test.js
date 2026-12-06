'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coinland-fin-'));
process.env.DB_FILE = path.join(tmp, 'fin.db');

const { db, init } = require('../src/db');
const fin = require('../src/finance');
const money = require('../src/money');

test.before(async () => { await init(); });

async function categoria(slug) {
  const c = await db.get("SELECT id FROM categories WHERE slug = ? AND kind = 'INVERSION'", [slug]);
  return c.id;
}

test('una inversión nueva guarda su monto inicial como aporte', async () => {
  const id = await fin.createInvestment({
    name: 'Lote Pradera',
    category_id: await categoria('inmuebles'),
    started_on: '2026-01-15',
    initial_amount: '83.000.000',
  }, 'bryan');

  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.capital.amount, '83000000');
  assert.strictEqual(inv.capital.display, '83.000.000');
  assert.strictEqual(inv.movements.length, 1,
    'el monto inicial es un movimiento, no un campo aparte que luego se desincroniza');
  assert.strictEqual(inv.movements[0].kind, 'APORTE');
});

test('los aportes suman capital y los retiros lo bajan', async () => {
  const id = await fin.createInvestment({
    name: 'Joyería', started_on: '2026-01-01', initial_amount: '42.000.000',
  }, 'bryan');

  await fin.createMovement({ investment_id: id, kind: 'APORTE', amount: '22.000.000',
    moved_on: '2026-02-10', note: 'Esmeraldas' }, 'bryan');
  await fin.createMovement({ investment_id: id, kind: 'RETIRO', amount: '5.000.000',
    moved_on: '2026-03-01' }, 'bryan');

  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.aportado.display, '64.000.000');
  assert.strictEqual(inv.capital.display, '59.000.000');
});

test('un préstamo devuelto calcula bien la rentabilidad aunque el capital vuelva a cero', async () => {
  const id = await fin.createInvestment({
    name: 'Préstamo Kevin',
    category_id: await categoria('prestamos'),
    counterparty: 'Kevin',
    started_on: '2026-01-10',
    initial_amount: '10.000.000',
  }, 'bryan');

  await fin.createMovement({ investment_id: id, kind: 'RENDIMIENTO', amount: '2.000.000',
    moved_on: '2026-06-10', note: 'Intereses' }, 'bryan');
  await fin.createMovement({ investment_id: id, kind: 'RETIRO', amount: '10.000.000',
    moved_on: '2026-06-10', note: 'Devolución del capital' }, 'bryan');

  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.capital.display, '0', 'ya no queda plata ahí');
  assert.strictEqual(inv.producido.display, '2.000.000');
  assert.strictEqual(inv.rentabilidad, 20,
    'la rentabilidad se mide sobre lo aportado, no sobre el capital actual');
});

test('los gastos de una inversión restan de lo que produjo', async () => {
  const id = await fin.createInvestment({
    name: 'Chevrolet Sail',
    category_id: await categoria('vehiculos'),
    started_on: '2026-02-01', initial_amount: '29.000.000',
  }, 'bryan');

  await fin.createMovement({ investment_id: id, kind: 'RENDIMIENTO', amount: '3.000.000',
    moved_on: '2026-05-01', note: 'Alquiler' }, 'bryan');
  await fin.createMovement({ investment_id: id, kind: 'GASTO', amount: '800.000',
    moved_on: '2026-05-15', note: 'Mantenimiento' }, 'bryan');

  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.rendimientos.display, '3.000.000');
  assert.strictEqual(inv.gastos.display, '800.000');
  assert.strictEqual(inv.producido.display, '2.200.000', 'lo que produjo es neto de costos');
});

test('sin aportes no se inventa una rentabilidad', async () => {
  const id = await fin.createInvestment({ name: 'Sin plata todavía', started_on: '2026-03-01' }, 'bryan');
  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.rentabilidad, null, 'dividir por cero no diría nada útil');
  assert.strictEqual(inv.capital.display, '0');
});

test('rechaza montos que no son números o no son positivos', async () => {
  const id = await fin.createInvestment({ name: 'Prueba', started_on: '2026-01-01' }, 'bryan');
  for (const malo of ['', 'abc', '0', '-5000']) {
    await assert.rejects(
      () => fin.createMovement({ investment_id: id, kind: 'APORTE', amount: malo }, 'bryan'),
      /MONTO/,
      `debería rechazar ${JSON.stringify(malo)}`
    );
  }
});

test('un aporte sin inversión no pasa', async () => {
  await assert.rejects(
    () => fin.createMovement({ kind: 'APORTE', amount: '1.000.000' }, 'bryan'),
    /inversión/i
  );
});

test('un gasto general sí puede ir sin inversión', async () => {
  const cat = await db.get("SELECT id FROM categories WHERE slug = 'comida' AND kind = 'GASTO'");
  const id = await fin.createMovement({
    kind: 'GASTO', amount: '250.000', category_id: cat.id, moved_on: '2026-06-01',
    note: 'Mercado',
  }, 'bryan');
  const mov = await db.get('SELECT * FROM movements WHERE id = ?', [id]);
  assert.strictEqual(mov.investment_id, null);
  assert.strictEqual(mov.amount, '250000');
});

test('un tipo de movimiento inventado no pasa', async () => {
  await assert.rejects(
    () => fin.createMovement({ kind: 'REGALO', amount: '1.000' }, 'bryan'),
    /inválido/i
  );
});

test('borrar una inversión se lleva sus movimientos', async () => {
  const id = await fin.createInvestment({
    name: 'Temporal', started_on: '2026-01-01', initial_amount: '1.000.000',
  }, 'bryan');
  assert.strictEqual((await db.all('SELECT id FROM movements WHERE investment_id = ?', [id])).length, 1);

  await fin.deleteInvestment(id, 'bryan');
  assert.strictEqual(await fin.getInvestment(id), null);
  assert.strictEqual((await db.all('SELECT id FROM movements WHERE investment_id = ?', [id])).length, 0,
    'no pueden quedar movimientos huérfanos apuntando a algo que ya no existe');
});

test('la fecha de cierre no puede ser anterior a la de inicio', async () => {
  await assert.rejects(
    () => fin.createInvestment({ name: 'X', started_on: '2026-05-01', closed_on: '2026-01-01' }, 'bryan'),
    /cierre/i
  );
});

test('las cifras grandes no pierden un solo peso', async () => {
  const id = await fin.createInvestment({
    name: 'Lote y casa Medellín',
    started_on: '2026-01-01',
    initial_amount: '500.000.000',
  }, 'bryan');
  await fin.createMovement({ investment_id: id, kind: 'RENDIMIENTO', amount: '1',
    moved_on: '2026-02-01' }, 'bryan');

  const inv = await fin.getInvestment(id);
  assert.strictEqual(inv.capital.display, '500.000.000');
  assert.strictEqual(inv.producido.display, '1', 'un peso suelto sigue siendo un peso');
});

test('el resumen de la lista coincide con el del detalle', async () => {
  const lista = await fin.listInvestments();
  for (const item of lista) {
    const detalle = await fin.getInvestment(item.id);
    assert.strictEqual(item.capital.amount, detalle.capital.amount,
      `${item.name}: el capital difiere entre la lista y el detalle`);
    assert.strictEqual(item.producido.amount, detalle.producido.amount,
      `${item.name}: lo producido difiere entre la lista y el detalle`);
  }
  assert.ok(lista.length >= 5);
});
