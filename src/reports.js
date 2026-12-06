'use strict';

const { db } = require('./db');
const money = require('./money');
const fin = require('./finance');

/**
 * Informes y series para los graficos.
 *
 * Todo sale de la tabla de movimientos, asi que ninguna cifra puede discrepar
 * entre el panel, el detalle de una inversion y el informe.
 */

function mesDe(fecha) { return String(fecha).slice(0, 7); }   // YYYY-MM

function mesesEntre(desde, hasta) {
  const out = [];
  let [a, m] = desde.split('-').map(Number);
  const [ha, hm] = hasta.split('-').map(Number);
  while (a < ha || (a === ha && m <= hm)) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return out;
}

const NOMBRE_MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun',
                    'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function etiquetaMes(ym) {
  const [a, m] = ym.split('-').map(Number);
  return `${NOMBRE_MES[m - 1]} ${String(a).slice(2)}`;
}

/**
 * Panel de inicio.
 *
 * Responde las tres preguntas con las que se abre la app: cuanto tengo
 * invertido, cuanto ha producido, y como va este mes.
 */
async function dashboard() {
  const hoy = fin.today();
  const inicioMes = fin.firstOfMonth(hoy);

  const [inversiones, todos, delMes] = await Promise.all([
    fin.listInvestments(),
    db.all('SELECT investment_id, category_id, kind, amount, moved_on FROM movements'),
    db.all('SELECT category_id, kind, amount FROM movements WHERE moved_on >= ? AND moved_on <= ?',
      [inicioMes, hoy]),
  ]);

  const global = fin.summarize(todos);
  const mes = fin.summarize(delMes);

  // Distribucion del capital por categoria de inversion.
  const porCategoria = new Map();
  for (const inv of inversiones) {
    const capital = money.parseAmount(inv.capital.amount) ?? 0n;
    if (capital <= 0n) continue;
    const clave = inv.category_name || 'Sin categoría';
    const actual = porCategoria.get(clave) || {
      name: clave, color: inv.category_color || '#64748b',
      icon: inv.category_icon || '', total: 0n, count: 0,
    };
    actual.total += capital;
    actual.count += 1;
    porCategoria.set(clave, actual);
  }
  const capitalTotal = [...porCategoria.values()].reduce((a, c) => a + c.total, 0n);
  const distribucion = [...porCategoria.values()]
    .sort((a, b) => (b.total > a.total ? 1 : b.total < a.total ? -1 : 0))
    .map((c) => ({
      name: c.name, color: c.color, icon: c.icon, count: c.count,
      ...fin.toOut(c.total),
      share: capitalTotal === 0n
        ? 0
        : Number(money.toDecimalString(money.divide(c.total * 10000n, capitalTotal), 0)) / 100,
    }));

  // Serie mensual de los ultimos 12 meses: capital acumulado y lo producido.
  const primerMovimiento = todos.length
    ? todos.reduce((min, m) => (m.moved_on < min ? m.moved_on : min), todos[0].moved_on)
    : hoy;
  const desde = mesesEntre(mesDe(primerMovimiento), mesDe(hoy)).slice(-12);

  const porMes = new Map(desde.map((m) => [m, { aporte: 0n, retiro: 0n, producido: 0n, gasto: 0n }]));
  let capitalAntes = 0n;
  for (const m of todos) {
    const ym = mesDe(m.moved_on);
    const v = money.parseAmount(m.amount) ?? 0n;
    const celda = porMes.get(ym);
    if (!celda) {
      // Movimientos anteriores a la ventana: solo arrastran el capital.
      if (ym < desde[0]) {
        if (m.kind === 'APORTE') capitalAntes += v;
        else if (m.kind === 'RETIRO') capitalAntes -= v;
      }
      continue;
    }
    if (m.kind === 'APORTE') celda.aporte += v;
    else if (m.kind === 'RETIRO') celda.retiro += v;
    else if (m.kind === 'RENDIMIENTO' || m.kind === 'INGRESO') celda.producido += v;
    else if (m.kind === 'GASTO') celda.gasto += v;
  }

  let capitalAcum = capitalAntes;
  const serie = desde.map((ym) => {
    const c = porMes.get(ym);
    capitalAcum += c.aporte - c.retiro;
    return {
      month: ym,
      label: etiquetaMes(ym),
      capital: fin.toOut(capitalAcum),
      capital_raw: Number(money.toDecimalString(capitalAcum, 0)),
      producido: fin.toOut(c.producido - c.gasto),
      producido_raw: Number(money.toDecimalString(c.producido - c.gasto, 0)),
      aporte_raw: Number(money.toDecimalString(c.aporte, 0)),
    };
  });

  // Las que mas producen, para saber donde esta el motor.
  const ranking = inversiones
    .filter((i) => Number(money.parseAmount(i.producido.amount) ?? 0n) !== 0)
    .sort((a, b) => {
      const x = money.parseAmount(a.producido.amount) ?? 0n;
      const y = money.parseAmount(b.producido.amount) ?? 0n;
      return y > x ? 1 : y < x ? -1 : 0;
    })
    .slice(0, 6)
    .map((i) => ({
      id: i.id, name: i.name, color: i.category_color || '#16a34a',
      producido: i.producido, rentabilidad: i.rentabilidad,
      producido_raw: Number(money.toDecimalString(money.parseAmount(i.producido.amount) ?? 0n, 0)),
    }));

  // Gastos del mes por categoria.
  const gastosMes = new Map();
  for (const m of delMes) {
    if (m.kind !== 'GASTO') continue;
    const clave = m.category_id ?? 0;
    gastosMes.set(clave, (gastosMes.get(clave) || 0n) + (money.parseAmount(m.amount) ?? 0n));
  }
  const categorias = await db.all('SELECT id, name, color, icon FROM categories');
  const porCat = new Map(categorias.map((c) => [Number(c.id), c]));
  const gastos = [...gastosMes.entries()]
    .map(([id, total]) => ({
      name: porCat.get(Number(id))?.name || 'Sin categoría',
      color: porCat.get(Number(id))?.color || '#64748b',
      icon: porCat.get(Number(id))?.icon || '',
      ...fin.toOut(total),
      raw: Number(money.toDecimalString(total, 0)),
    }))
    .sort((a, b) => b.raw - a.raw);

  return {
    today: hoy,
    month_from: inicioMes,
    totals: fin.summaryToOut(global),
    month: fin.summaryToOut(mes),
    investments: {
      total: inversiones.length,
      active: inversiones.filter((i) => i.status === 'ACTIVA').length,
    },
    distribution: distribucion,
    series: serie,
    ranking,
    expenses: gastos,
    recent: await fin.listMovements({ limit: 8 }),
  };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exporta los movimientos de un rango, una fila por movimiento. */
async function toCsv({ from, to } = {}) {
  const movs = await fin.listMovements({ from, to, limit: 100000 });
  const cabecera = ['fecha', 'tipo', 'inversion', 'categoria', 'monto', 'nota', 'registrado_por'];
  const filas = [cabecera.join(',')];
  for (const m of movs) {
    filas.push([
      m.moved_on, fin.KINDS[m.kind]?.label || m.kind, m.investment_name || '',
      m.category_name || '', m.amount, m.note, m.created_by,
    ].map(csvCell).join(','));
  }
  return filas.join('\n');
}

module.exports = { dashboard, toCsv, mesesEntre, etiquetaMes };
