'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coinland-api-'));
process.env.DB_FILE = path.join(tmp, 'api.db');
process.env.APP_USERS = 'bryan:clave1234';
process.env.SESSION_SECRET = 'secreto-de-prueba';

let base;
let server;
let cookie = '';

test.before(async () => {
  const app = require('../src/server');
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => { await new Promise((r) => server.close(r)); });

async function call(ruta, options = {}) {
  const res = await fetch(base + ruta, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const texto = await res.text();
  try { return { status: res.status, data: JSON.parse(texto) }; }
  catch { return { status: res.status, data: texto }; }
}

test('sin sesión no se ve nada', async () => {
  for (const ruta of ['/api/catalog', '/api/investments', '/api/dashboard', '/api/movements']) {
    assert.strictEqual((await call(ruta)).status, 401, `${ruta} debería exigir sesión`);
  }
});

test('se entra con las credenciales correctas', async () => {
  assert.strictEqual((await call('/api/auth/login', {
    method: 'POST', body: { user: 'bryan', password: 'mala' },
  })).status, 401);

  const r = await call('/api/auth/login', {
    method: 'POST', body: { user: 'bryan', password: 'clave1234' },
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.user, 'bryan');
});

test('el catálogo trae categorías de inversión y de gasto', async () => {
  const r = await call('/api/catalog');
  assert.strictEqual(r.status, 200);
  const inv = r.data.categories.filter((c) => c.kind === 'INVERSION');
  const gas = r.data.categories.filter((c) => c.kind === 'GASTO');
  assert.ok(inv.length >= 5, 'faltan categorías de inversión');
  assert.ok(gas.length >= 6, 'faltan categorías de gasto');
  assert.ok(inv.some((c) => c.slug === 'prestamos'));
  assert.strictEqual(r.data.kinds.length, 5);
  assert.strictEqual(r.data.currency, 'COP');
});

let inversionId;

test('se crea una inversión con su monto inicial', async () => {
  const r = await call('/api/investments', {
    method: 'POST',
    body: {
      name: 'Lote Pradera', started_on: '2026-03-01',
      initial_amount: '83.000.000', notes: 'Lote en La Pradera',
    },
  });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.capital.display, '83.000.000');
  assert.strictEqual(r.data.movements.length, 1);
  inversionId = r.data.id;
});

test('los movimientos actualizan capital y rendimiento', async () => {
  await call('/api/movements', {
    method: 'POST',
    body: { investment_id: inversionId, kind: 'RENDIMIENTO', amount: '4.000.000',
            moved_on: '2026-06-01', note: 'Arriendo' },
  });
  await call('/api/movements', {
    method: 'POST',
    body: { investment_id: inversionId, kind: 'GASTO', amount: '1.000.000',
            moved_on: '2026-06-15', note: 'Predial' },
  });

  const r = await call(`/api/investments/${inversionId}`);
  assert.strictEqual(r.data.capital.display, '83.000.000', 'un rendimiento no cambia el capital');
  assert.strictEqual(r.data.producido.display, '3.000.000', 'produjo 4 y costó 1');
  assert.ok(Math.abs(r.data.rentabilidad - 3.61) < 0.02, `rentabilidad inesperada: ${r.data.rentabilidad}`);
});

test('un monto inválido se rechaza con un mensaje claro', async () => {
  const r = await call('/api/movements', {
    method: 'POST',
    body: { investment_id: inversionId, kind: 'APORTE', amount: 'mucha plata' },
  });
  assert.strictEqual(r.status, 400);
  assert.match(r.data.error, /MONTO/);
});

test('el panel cuadra con el detalle de la inversión', async () => {
  const panel = (await call('/api/dashboard')).data;
  const detalle = (await call(`/api/investments/${inversionId}`)).data;

  assert.strictEqual(panel.totals.capital.amount, detalle.capital.amount,
    'el capital del panel tiene que ser el mismo que el de la inversión');
  assert.strictEqual(panel.totals.producido.amount, detalle.producido.amount);
  assert.ok(panel.distribution.length >= 1);
  assert.ok(Array.isArray(panel.series));
  assert.ok(['Buenos días', 'Buenas tardes', 'Buenas noches'].includes(panel.greeting));
});

test('un gasto general va sin inversión y suma en los gastos del mes', async () => {
  const hoy = require('../src/finance').today();
  const cat = (await call('/api/catalog')).data.categories.find((c) => c.kind === 'GASTO');

  const antes = (await call('/api/dashboard')).data.month.gastos.amount;
  const r = await call('/api/movements', {
    method: 'POST',
    body: { kind: 'GASTO', category_id: cat.id, amount: '250.000', moved_on: hoy, note: 'Mercado' },
  });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.investment_id, null);

  const despues = (await call('/api/dashboard')).data;
  assert.strictEqual(Number(despues.month.gastos.amount) - Number(antes), 250000);
  assert.ok(despues.expenses.some((e) => e.name === cat.name), 'aparece en el gráfico de gastos');
});

test('se puede crear una categoría nueva', async () => {
  const r = await call('/api/categories', {
    method: 'POST', body: { name: 'Maquinaria', kind: 'INVERSION', icon: '🚜' },
  });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.slug, 'maquinaria');

  const repetida = await call('/api/categories', {
    method: 'POST', body: { name: 'Maquinaria', kind: 'INVERSION' },
  });
  assert.strictEqual(repetida.status, 201, 'repetir no es un error, simplemente no duplica');
  const todas = (await call('/api/catalog')).data.categories.filter((c) => c.slug === 'maquinaria');
  assert.strictEqual(todas.length, 1);
});

test('borrar una inversión se lleva sus movimientos', async () => {
  const crear = await call('/api/investments', {
    method: 'POST', body: { name: 'Temporal', started_on: '2026-01-01', initial_amount: '1.000.000' },
  });
  const id = crear.data.id;
  assert.strictEqual((await call(`/api/investments/${id}`)).data.movements.length, 1);

  assert.strictEqual((await call(`/api/investments/${id}`, { method: 'DELETE' })).status, 200);
  assert.strictEqual((await call(`/api/investments/${id}`)).status, 404);

  const movs = (await call('/api/movements?limit=500')).data.movements;
  assert.ok(!movs.some((m) => m.investment_id === id), 'no quedan movimientos huérfanos');
});

test('el CSV sale con una fila por movimiento', async () => {
  const res = await fetch(base + '/api/export.csv', { headers: { cookie } });
  assert.strictEqual(res.status, 200);
  const csv = await res.text();
  assert.match(csv, /fecha,tipo,inversion,categoria,monto/);
  assert.match(csv, /Lote Pradera/);
  assert.match(csv, /Arriendo/);
});

test('la página pública se sirve en la raíz y la app en /app', async () => {
  const home = await fetch(base + '/');
  assert.strictEqual(home.status, 200);
  const html = await home.text();
  assert.match(html, /Coinland/);
  assert.match(html, /Crear cuenta/);

  const appRes = await fetch(base + '/app');
  assert.match(await appRes.text(), /app\.js/);
});
