'use strict';

/* ==========================================================================
   Coinland — control de gastos e inversiones
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheet = $('#sheet');

const state = { user: null, catalog: null, screen: 'home', data: null };

/* ----------------------------- utilidades ------------------------------- */

function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
function toast(msg, kind = '') {
  clearTimeout(toastTimer);
  document.querySelector('.toast')?.remove();
  const el = h(`<div class="toast ${kind}" role="status">${esc(msg)}</div>`).firstElementChild;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => el.remove(), kind === 'bad' ? 6000 : 3000);
}

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.href = '/?login=1';
    throw new Error(data.error || 'Sesión expirada');
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

/* ---------------- dinero en el navegador (espejo de money.js) ----------- */

const SCALE = 8n;
const FACTOR = 10n ** SCALE;

function parseAmount(input) {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/[\s  '’]/g, '').replace(/[^\d.,\-]/g, '');
  if (!s) return null;
  let sign = 1n;
  if (s.startsWith('-')) { sign = -1n; s = s.slice(1); }
  if (s.includes('-')) return null;

  const dots = (s.match(/\./g) || []).length;
  const commas = (s.match(/,/g) || []).length;
  let sep = null;
  if (dots && commas) sep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
  else if (dots || commas) {
    const ch = dots ? '.' : ',';
    const count = dots || commas;
    const tail = s.slice(s.lastIndexOf(ch) + 1);
    const head = s.slice(0, s.indexOf(ch));
    sep = (count === 1 && tail.length === 3 && head.length > 0) || count > 1 ? null : ch;
  }
  let int = s;
  let frac = '';
  if (sep) {
    const i = s.lastIndexOf(sep);
    int = s.slice(0, i);
    frac = s.slice(i + 1);
  }
  int = int.replace(/[.,]/g, '');
  frac = frac.replace(/[.,]/g, '');
  if (!int && !frac) return null;
  frac = frac.slice(0, 8).padEnd(8, '0');
  return sign * (BigInt(int || '0') * FACTOR + BigInt(frac));
}

function decimals() { return state.catalog?.decimals ?? 0; }

function fmt(v) {
  if (v === null || v === undefined) return '—';
  const d = decimals();
  const step = 10n ** (SCALE - BigInt(d));
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const rem = abs % step;
  let r = abs - rem;
  if (rem * 2n >= step) r += step;
  const int = r / FACTOR;
  const frac = (r % FACTOR).toString().padStart(8, '0').slice(0, d);
  const g = int.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + (frac ? `${g},${frac}` : g);
}

/**
 * Agrupa los miles mientras se escribe, conservando el cursor.
 * Así escribir 10000000 o 10.000.000 da lo mismo, y se ve lo que se registra.
 */
function attachAmountInput(el) {
  const d = decimals();
  const format = () => {
    const before = el.value;
    const caret = el.selectionStart ?? before.length;
    const digitsBefore = before.slice(0, caret).replace(/\D/g, '').length;

    let raw = before.replace(/[^\d.,]/g, '');
    const decSep = d > 0 && raw.includes(',') ? ',' : null;
    let intPart = raw;
    let fracPart = '';
    if (decSep) {
      const i = raw.indexOf(decSep);
      intPart = raw.slice(0, i);
      fracPart = raw.slice(i + 1).replace(/\D/g, '').slice(0, d);
    }
    intPart = intPart.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const out = decSep ? `${grouped},${fracPart}` : grouped;
    if (out === before) return;
    el.value = out;

    let seen = 0;
    let pos = out.length;
    for (let i = 0; i < out.length; i++) {
      if (/\d/.test(out[i])) seen++;
      if (seen === digitsBefore) { pos = i + 1; break; }
    }
    if (digitsBefore === 0) pos = 0;
    try { el.setSelectionRange(pos, pos); } catch { /* campo sin selección */ }
  };
  el.addEventListener('input', format);
  el.setAttribute('inputmode', d > 0 ? 'decimal' : 'numeric');
  el.setAttribute('autocomplete', 'off');
  format();
  return el;
}

/* ------------------------------ navegación ------------------------------ */

function setHeader(title, subtitle, showBack) {
  $('#title').firstChild.nodeValue = title;
  $('#subtitle').textContent = subtitle || '';
  $('#btn-back').classList.toggle('hidden', !showBack);
}

const SCREENS = {};

async function go(screen, params) {
  state.screen = screen;
  for (const t of document.querySelectorAll('.tabbar .tab')) {
    if (t.dataset.screen === screen) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  }
  view.innerHTML = '<p class="empty">Cargando…</p>';
  try {
    await SCREENS[screen](params);
  } catch (err) {
    view.innerHTML = '';
    view.append(h(`<div class="notice bad"><div class="notice-body"><p>${esc(err.message)}</p></div></div>`));
  }
  window.scrollTo({ top: 0 });
}

function initials(name, username) {
  const fuente = (name || username || '?').trim();
  const partes = fuente.split(/[\s._@-]+/).filter(Boolean);
  return (partes.length >= 2 ? partes[0][0] + partes[1][0] : fuente.slice(0, 2)).toUpperCase();
}

/* ------------------------------- inicio --------------------------------- */

SCREENS.home = async function home() {
  const d = await api('/dashboard');
  state.data = d;
  const nombre = d.user.name || d.user.username;
  setHeader('Inicio', d.today, false);

  const avisos = state.catalog.warnings || [];
  const rent = d.totals.rentabilidad;

  view.innerHTML = '';
  view.append(h(`
    <section class="greeting">
      <span class="avatar" aria-hidden="true">${esc(initials(d.user.name, d.user.username))}</span>
      <span class="greeting-text">
        <span class="hi">${esc(d.greeting)},</span>
        <strong>${esc(nombre)}</strong>
      </span>
    </section>

    <div id="avisos"></div>

    <section class="hero">
      <div class="k">Capital invertido</div>
      <div class="v">${esc(d.totals.capital.display)}</div>
      <div class="row">
        <div>
          <div class="k">Ha producido</div>
          <div class="n">${esc(d.totals.producido.display)}</div>
        </div>
        <div>
          <div class="k">Rentabilidad</div>
          <div class="n">${rent === null ? '—' : esc(rent.toFixed(1)) + ' %'}</div>
        </div>
        <div>
          <div class="k">Inversiones</div>
          <div class="n">${d.investments.active} activas</div>
        </div>
      </div>
    </section>

    <div class="stats">
      <div class="stat">
        <div class="k">Produjo este mes</div>
        <div class="v pos">${esc(d.month.rendimientos.display)}</div>
      </div>
      <div class="stat">
        <div class="k">Gastos del mes</div>
        <div class="v neg">${esc(d.month.gastos.display)}</div>
      </div>
      <div class="stat">
        <div class="k">Aportado este mes</div>
        <div class="v">${esc(d.month.aportado.display)}</div>
      </div>
    </div>

    <div class="panel">
      <div class="head"><h2>En qué está repartido</h2></div>
      <div id="g-dona"></div>
    </div>

    <div class="panel">
      <div class="head"><h2>Cómo ha crecido</h2></div>
      <div id="g-area"></div>
    </div>

    <div class="panel">
      <div class="head"><h2>Lo que más produce</h2></div>
      <div id="g-ranking"></div>
    </div>

    <div class="panel">
      <div class="head">
        <h2>Últimos movimientos</h2>
        <button class="btn ghost sm" id="ver-movs" type="button">Ver todos</button>
      </div>
      <div class="list" id="recientes"></div>
    </div>
  `));

  // Avisos plegados: informan sin quedarse con la pantalla.
  if (avisos.length) {
    const grave = avisos.some((w) => w.level === 'bad');
    $('#avisos').append(h(`
      <details class="notice ${grave ? 'bad' : ''}">
        <summary>
          ${avisos.length === 1 ? 'Hay 1 aviso de configuración' : `Hay ${avisos.length} avisos de configuración`}
        </summary>
        <div class="notice-body">${avisos.map((w) => `<p>${esc(w.text)}</p>`).join('')}</div>
      </details>`));
  }

  $('#g-dona').innerHTML = d.distribution.length
    ? Charts.donut(d.distribution, { total: d.totals.capital.display, titulo: 'Capital por categoría' })
      + Charts.legend(d.distribution)
    : '<p class="empty">Registra tu primera inversión y aquí verás en qué está repartido tu capital.</p>';

  $('#g-area').innerHTML = Charts.area(d.series, { titulo: 'Capital invertido por mes' });

  $('#g-ranking').innerHTML = d.ranking.length
    ? Charts.bars(d.ranking.map((r) => ({
        name: r.name, color: r.color, raw: r.producido_raw, display: r.producido.display,
      })), { titulo: 'Lo que más produce' })
    : '<p class="empty">Cuando registres rendimientos, aquí verás cuáles rinden más.</p>';

  const lista = $('#recientes');
  if (!d.recent.length) {
    lista.append(h('<p class="empty">Todavía no hay movimientos.</p>'));
  } else {
    for (const m of d.recent) lista.append(movementItem(m));
  }

  $('#ver-movs').addEventListener('click', () => go('movements'));
};

/* ---------------------------- inversiones ------------------------------- */

SCREENS.investments = async function investments() {
  setHeader('Inversiones', '', false);
  const { investments: lista } = await api('/investments');

  view.innerHTML = '';
  view.append(h(`
    <button class="btn mt" id="nueva" type="button">＋ Nueva inversión</button>
    <div class="list mt" id="lista"></div>
  `));

  const caja = $('#lista');
  if (!lista.length) {
    caja.append(h(`<p class="empty">Aún no hay inversiones.<br>
      Crea la primera y empieza a registrar lo que produce.</p>`));
  }
  for (const inv of lista) {
    const rent = inv.rentabilidad;
    const el = h(`
      <button class="item" data-id="${inv.id}">
        <span class="dot" style="background:${esc(inv.category_color || '#eef2ee')}22">
          ${esc(inv.category_icon || '▣')}</span>
        <span class="body">
          <strong>${esc(inv.name)}</strong>
          <small>${esc(inv.category_name || 'Sin categoría')}
            ${inv.counterparty ? ' · ' + esc(inv.counterparty) : ''}
            · <span class="pill ${esc(inv.status)}">${esc(inv.status.toLowerCase())}</span></small>
        </span>
        <span class="amount">
          ${esc(inv.capital.display)}
          <small>${rent === null ? 'sin aportes' : (rent >= 0 ? '+' : '') + rent.toFixed(1) + ' %'}</small>
        </span>
      </button>`).firstElementChild;
    el.addEventListener('click', () => go('investment', { id: inv.id }));
    caja.append(el);
  }

  $('#nueva').addEventListener('click', () => openInvestmentSheet());
};

SCREENS.investment = async function investment({ id }) {
  const inv = await api(`/investments/${id}`);
  setHeader(inv.name, inv.category_name || 'Sin categoría', true);
  const rent = inv.rentabilidad;

  view.innerHTML = '';
  view.append(h(`
    <section class="hero">
      <div class="k">Capital ahí dentro</div>
      <div class="v">${esc(inv.capital.display)}</div>
      <div class="row">
        <div><div class="k">Ha producido</div><div class="n">${esc(inv.producido.display)}</div></div>
        <div><div class="k">Rentabilidad</div>
             <div class="n">${rent === null ? '—' : esc(rent.toFixed(1)) + ' %'}</div></div>
      </div>
    </section>

    <div class="panel">
      <h2>Detalle</h2>
      <div class="list">
        <div class="item" style="cursor:default">
          <span class="body"><strong>Total aportado</strong><small>Todo lo que has puesto</small></span>
          <span class="amount">${esc(inv.aportado.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Recuperado</strong><small>Capital que ya volvió</small></span>
          <span class="amount">${esc(inv.retirado.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Rendimientos</strong><small>Lo que generó</small></span>
          <span class="amount pos">${esc(inv.rendimientos.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Gastos</strong><small>Lo que costó mantenerla</small></span>
          <span class="amount neg">${esc(inv.gastos.display)}</span>
        </div>
      </div>
      ${inv.notes ? `<p class="hint mt">${esc(inv.notes)}</p>` : ''}
    </div>

    <div class="btnrow">
      <button class="btn" id="mov" type="button">Registrar movimiento</button>
      <button class="btn ghost" id="editar" type="button">Editar</button>
    </div>

    <div class="panel mt">
      <h2>Movimientos</h2>
      <div class="list" id="movs"></div>
    </div>

    <button class="btn danger mt" id="borrar" type="button">Borrar inversión</button>
  `));

  const caja = $('#movs');
  if (!inv.movements.length) caja.append(h('<p class="empty">Todavía no hay movimientos.</p>'));
  for (const m of inv.movements) caja.append(movementItem(m, { showInvestment: false }));

  $('#mov').addEventListener('click', () => openMovementSheet({ investmentId: inv.id }));
  $('#editar').addEventListener('click', () => openInvestmentSheet(inv));
  $('#borrar').addEventListener('click', async () => {
    if (!confirm(`¿Borrar "${inv.name}" y todos sus movimientos? No se puede deshacer.`)) return;
    await api(`/investments/${inv.id}`, { method: 'DELETE' });
    toast('Inversión borrada');
    go('investments');
  });
};

/* ---------------------------- movimientos ------------------------------- */

function movementItem(m, { showInvestment = true } = {}) {
  const k = state.catalog.kinds.find((x) => x.code === m.kind);
  const positivo = (k?.sign ?? 1) > 0;
  const icono = { APORTE: '↑', RETIRO: '↓', RENDIMIENTO: '✦', GASTO: '−', INGRESO: '+' }[m.kind] || '•';
  const sub = [
    showInvestment ? m.investment_name : null,
    m.category_name,
    m.note,
  ].filter(Boolean).join(' · ');

  const el = h(`
    <div class="item" data-id="${m.id}">
      <span class="dot" aria-hidden="true">${esc(icono)}</span>
      <span class="body">
        <strong>${esc(k?.label || m.kind)}</strong>
        <small>${esc(m.moved_on)}${sub ? ' · ' + esc(sub) : ''}</small>
      </span>
      <span class="amount ${positivo ? 'pos' : 'neg'}">
        ${positivo ? '+' : '−'}${esc(fmt(parseAmount(m.amount)))}
      </span>
    </div>`).firstElementChild;
  return el;
}

SCREENS.movements = async function movements() {
  setHeader('Movimientos', '', false);
  const { movements: lista } = await api('/movements?limit=200');

  view.innerHTML = '';
  view.append(h(`
    <button class="btn mt" id="nuevo" type="button">＋ Registrar movimiento</button>
    <div class="list mt" id="lista"></div>
  `));

  const caja = $('#lista');
  if (!lista.length) caja.append(h('<p class="empty">Todavía no hay movimientos.</p>'));
  for (const m of lista) {
    const el = movementItem(m);
    el.style.cursor = 'pointer';
    el.addEventListener('click', async () => {
      if (!confirm('¿Borrar este movimiento?')) return;
      await api(`/movements/${m.id}`, { method: 'DELETE' });
      toast('Movimiento borrado');
      go('movements');
    });
    caja.append(el);
  }
  $('#nuevo').addEventListener('click', () => openMovementSheet());
};

/* ------------------------------- informe -------------------------------- */

SCREENS.reports = async function reports() {
  setHeader('Informe', 'Resumen y exportación', false);
  const d = state.data || await api('/dashboard');
  state.data = d;

  view.innerHTML = '';
  view.append(h(`
    <div class="panel">
      <h2>Resumen general</h2>
      <div class="list">
        <div class="item" style="cursor:default">
          <span class="body"><strong>Capital invertido</strong><small>Lo que está puesto ahora</small></span>
          <span class="amount">${esc(d.totals.capital.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Total aportado</strong><small>Todo lo que has puesto alguna vez</small></span>
          <span class="amount">${esc(d.totals.aportado.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Rendimientos</strong><small>Lo que han generado</small></span>
          <span class="amount pos">${esc(d.totals.rendimientos.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Gastos</strong><small>Lo que ha costado</small></span>
          <span class="amount neg">${esc(d.totals.gastos.display)}</span>
        </div>
        <div class="item" style="cursor:default">
          <span class="body"><strong>Resultado neto</strong><small>Rendimientos menos gastos</small></span>
          <span class="amount ${(parseAmount(d.totals.producido.amount) ?? 0n) >= 0n ? 'pos' : 'neg'}">
            ${esc(d.totals.producido.display)}</span>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="head"><h2>Gastos del mes</h2></div>
      <div id="g-gastos"></div>
    </div>

    <div class="panel">
      <h2>Exportar</h2>
      <div class="row">
        <div class="field"><label for="e-from">Desde</label>
          <input type="date" id="e-from" value="${esc(d.month_from)}"></div>
        <div class="field"><label for="e-to">Hasta</label>
          <input type="date" id="e-to" value="${esc(d.today)}"></div>
      </div>
      <button class="btn ghost" id="csv" type="button">Descargar CSV</button>
      <p class="hint">Una fila por movimiento, con su inversión y categoría.</p>
    </div>
  `));

  $('#g-gastos').innerHTML = d.expenses.length
    ? Charts.bars(d.expenses, { titulo: 'Gastos del mes por categoría' })
    : '<p class="empty">No hay gastos registrados este mes.</p>';

  $('#csv').addEventListener('click', () => {
    const p = new URLSearchParams({ from: $('#e-from').value, to: $('#e-to').value });
    window.location.href = `/api/export.csv?${p}`;
  });
};

/* ------------------------------- ajustes -------------------------------- */

SCREENS.settings = async function settings() {
  setHeader('Ajustes', '', true);
  view.innerHTML = '';
  view.append(h(`
    <div class="panel">
      <h2>Categorías</h2>
      <div class="list" id="cats"></div>
      <button class="btn ghost mt" id="nueva-cat" type="button">＋ Nueva categoría</button>
    </div>
    <div class="panel">
      <h2>Sesión</h2>
      <div class="list">
        <div class="item" style="cursor:default">
          <span class="body"><strong>Conectado como</strong><small>${esc(state.user)}</small></span>
        </div>
      </div>
      <button class="btn danger mt" id="salir" type="button">Cerrar sesión</button>
    </div>
  `));

  const caja = $('#cats');
  for (const c of state.catalog.categories) {
    caja.append(h(`
      <div class="item" style="cursor:default">
        <span class="dot" style="background:${esc(c.color)}22">${esc(c.icon || '•')}</span>
        <span class="body"><strong>${esc(c.name)}</strong>
          <small>${c.kind === 'INVERSION' ? 'Inversión' : 'Gasto'}</small></span>
      </div>`));
  }

  $('#nueva-cat').addEventListener('click', openCategorySheet);
  $('#salir').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/';
  });
};

/* ------------------------------- ventanas ------------------------------- */

function openSheet(titulo, contenido) {
  $('#sheet-title').textContent = titulo;
  $('#sheet-body').innerHTML = '';
  $('#sheet-body').append(contenido);
  if (!sheet.open) sheet.showModal();
}

function closeSheet() { if (sheet.open) sheet.close(); }

async function openInvestmentSheet(inv = null) {
  const cats = state.catalog.categories.filter((c) => c.kind === 'INVERSION');
  const editando = Boolean(inv);

  openSheet(editando ? 'Editar inversión' : 'Nueva inversión', h(`
    <form id="f-inv">
      <div class="field">
        <label for="i-name">Nombre</label>
        <input id="i-name" value="${esc(inv?.name || '')}" required
               placeholder="Ej: Lote Pradera">
      </div>
      <div class="row">
        <div class="field">
          <label for="i-cat">Categoría</label>
          <select id="i-cat">
            <option value="">Sin categoría</option>
            ${cats.map((c) => `<option value="${c.id}" ${inv?.category_id === c.id ? 'selected' : ''}>
              ${esc(c.icon)} ${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="i-status">Estado</label>
          <select id="i-status">
            ${state.catalog.statuses.map((s) => `<option value="${s}" ${inv?.status === s ? 'selected' : ''}>
              ${esc(s.charAt(0) + s.slice(1).toLowerCase())}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="row">
        <div class="field">
          <label for="i-date">Fecha de inicio</label>
          <input type="date" id="i-date" value="${esc(inv?.started_on || state.catalog.today)}">
        </div>
        <div class="field">
          <label for="i-party">Con quién</label>
          <input id="i-party" value="${esc(inv?.counterparty || '')}" placeholder="Opcional">
        </div>
      </div>
      ${editando ? '' : `
      <div class="field">
        <label for="i-amount">Monto inicial</label>
        <input id="i-amount" placeholder="0">
        <p class="hint">Se registra como el primer aporte. Puedes dejarlo vacío y agregarlo después.</p>
      </div>`}
      <div class="field">
        <label for="i-notes">Notas</label>
        <textarea id="i-notes" placeholder="Opcional">${esc(inv?.notes || '')}</textarea>
      </div>
      <button class="btn" type="submit">${editando ? 'Guardar cambios' : 'Crear inversión'}</button>
    </form>
  `));

  if (!editando) attachAmountInput($('#i-amount'));

  $('#f-inv').addEventListener('submit', async (e) => {
    e.preventDefault();
    const boton = e.target.querySelector('button[type=submit]');
    boton.disabled = true;
    const body = {
      name: $('#i-name').value,
      category_id: $('#i-cat').value || null,
      status: $('#i-status').value,
      started_on: $('#i-date').value,
      counterparty: $('#i-party').value,
      notes: $('#i-notes').value,
    };
    if (!editando) body.initial_amount = $('#i-amount').value;
    try {
      if (editando) await api(`/investments/${inv.id}`, { method: 'PUT', body });
      else await api('/investments', { method: 'POST', body });
      closeSheet();
      toast(editando ? 'Inversión actualizada' : 'Inversión creada', 'ok');
      go(editando ? 'investment' : 'investments', { id: inv?.id });
    } catch (err) {
      toast(err.message, 'bad');
      boton.disabled = false;
    }
  });
}

async function openMovementSheet({ investmentId = null } = {}) {
  const { investments: invs } = await api('/investments');
  const gastoCats = state.catalog.categories.filter((c) => c.kind === 'GASTO');
  let kind = investmentId ? 'RENDIMIENTO' : 'GASTO';

  openSheet('Registrar movimiento', h(`
    <form id="f-mov">
      <div class="field">
        <label>Tipo</label>
        <div class="choices" id="tipos">
          ${state.catalog.kinds.map((k) => `
            <button class="choice" type="button" data-kind="${k.code}"
                    aria-pressed="${k.code === kind}">
              <span class="ico" aria-hidden="true">${esc(
                { APORTE: '↑', RETIRO: '↓', RENDIMIENTO: '✦', GASTO: '−', INGRESO: '+' }[k.code] || '•')}</span>
              <span class="t">${esc(k.label)}</span>
            </button>`).join('')}
        </div>
        <p class="hint" id="tipo-hint"></p>
      </div>

      <div class="field" id="campo-inv">
        <label for="m-inv">Inversión</label>
        <select id="m-inv">
          <option value="">Sin inversión</option>
          ${invs.map((i) => `<option value="${i.id}" ${String(i.id) === String(investmentId) ? 'selected' : ''}>
            ${esc(i.name)}</option>`).join('')}
        </select>
      </div>

      <div class="field hidden" id="campo-cat">
        <label for="m-cat">Categoría del gasto</label>
        <select id="m-cat">
          <option value="">Sin categoría</option>
          ${gastoCats.map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}
        </select>
      </div>

      <div class="row">
        <div class="field">
          <label for="m-amount">Monto</label>
          <input id="m-amount" required placeholder="0">
        </div>
        <div class="field">
          <label for="m-date">Fecha</label>
          <input type="date" id="m-date" value="${esc(state.catalog.today)}">
        </div>
      </div>

      <div class="field">
        <label for="m-note">Nota</label>
        <input id="m-note" placeholder="Opcional">
      </div>

      <button class="btn" type="submit">Registrar</button>
    </form>
  `));

  attachAmountInput($('#m-amount'));

  const HINTS = {
    APORTE: 'Dinero que pones en una inversión. Sube el capital.',
    RETIRO: 'Capital que recuperas. Baja el capital, no es ganancia.',
    RENDIMIENTO: 'Lo que la inversión generó: intereses, renta, utilidad.',
    GASTO: 'Un costo. Si lo asocias a una inversión, resta de lo que produjo.',
    INGRESO: 'Dinero que entra sin venir de una inversión.',
  };

  function pintarTipo() {
    const def = state.catalog.kinds.find((k) => k.code === kind);
    for (const b of document.querySelectorAll('#tipos .choice')) {
      b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    }
    $('#tipo-hint').textContent = HINTS[kind] || '';
    // La categoría solo tiene sentido en gastos e ingresos sueltos.
    $('#campo-cat').classList.toggle('hidden', !['GASTO', 'INGRESO'].includes(kind));
    const inv = $('#m-inv');
    inv.required = Boolean(def?.needs_investment);
    $('#campo-inv').classList.toggle('hidden', kind === 'INGRESO');
  }
  pintarTipo();

  for (const b of document.querySelectorAll('#tipos .choice')) {
    b.addEventListener('click', () => { kind = b.dataset.kind; pintarTipo(); });
  }

  $('#f-mov').addEventListener('submit', async (e) => {
    e.preventDefault();
    const boton = e.target.querySelector('button[type=submit]');
    boton.disabled = true;
    try {
      await api('/movements', {
        method: 'POST',
        body: {
          kind,
          investment_id: kind === 'INGRESO' ? null : ($('#m-inv').value || null),
          category_id: $('#m-cat').value || null,
          amount: $('#m-amount').value,
          moved_on: $('#m-date').value,
          note: $('#m-note').value,
        },
      });
      closeSheet();
      toast('Movimiento registrado', 'ok');
      go(state.screen === 'investment' ? 'investment' : state.screen,
         state.screen === 'investment' ? { id: investmentId } : undefined);
    } catch (err) {
      toast(err.message, 'bad');
      boton.disabled = false;
    }
  });
}

function openCategorySheet() {
  openSheet('Nueva categoría', h(`
    <form id="f-cat">
      <div class="field">
        <label for="c-name">Nombre</label>
        <input id="c-name" required placeholder="Ej: Maquinaria">
      </div>
      <div class="row">
        <div class="field">
          <label for="c-kind">Para</label>
          <select id="c-kind">
            <option value="INVERSION">Inversiones</option>
            <option value="GASTO">Gastos</option>
          </select>
        </div>
        <div class="field">
          <label for="c-icon">Icono</label>
          <input id="c-icon" maxlength="4" placeholder="📦">
        </div>
      </div>
      <div class="field">
        <label for="c-color">Color</label>
        <input type="color" id="c-color" value="#15803d" style="min-height:var(--tap);padding:4px">
      </div>
      <button class="btn" type="submit">Crear categoría</button>
    </form>
  `));

  $('#f-cat').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/categories', {
        method: 'POST',
        body: {
          name: $('#c-name').value, kind: $('#c-kind').value,
          icon: $('#c-icon').value, color: $('#c-color').value,
        },
      });
      await refreshCatalog();
      closeSheet();
      toast('Categoría creada', 'ok');
      go('settings');
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
}

/* ------------------------------- arranque ------------------------------- */

const topbar = document.querySelector('.topbar');
let ticking = false;
window.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    topbar.classList.toggle('scrolled', window.scrollY > 2);
    ticking = false;
  });
}, { passive: true });

for (const t of document.querySelectorAll('.tabbar .tab')) {
  t.addEventListener('click', () => go(t.dataset.screen));
}
$('#btn-back').addEventListener('click', () => go(state.screen === 'investment' ? 'investments' : 'home'));
$('#btn-add').addEventListener('click', () => openMovementSheet());
$('#btn-settings').addEventListener('click', () => go('settings'));
$('#sheet-close').addEventListener('click', closeSheet);
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });

async function refreshCatalog() {
  state.catalog = await api('/catalog');
  state.user = state.catalog.user;
}

(async function boot() {
  try {
    const me = await api('/auth/me');
    state.user = me.user;
  } catch {
    return;   // api() ya redirigió al acceso
  }
  await refreshCatalog();
  await go('home');
})();
