'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

/* ----------------------- utilidades de color ---------------------------- */

function parseColor(value) {
  const v = String(value).trim();
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(v);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x.trim()));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  return null;
}

function flatten(fg, bg) {
  const a = fg[3];
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a));
}

function luminance([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(fgRaw, bgRaw) {
  const bg = parseColor(bgRaw);
  const fgP = parseColor(fgRaw);
  const fg = fgP[3] < 1 ? flatten(fgP, bg) : fgP;
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function tokensFrom(block) {
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}

const darkStart = CSS.indexOf('@media (prefers-color-scheme: dark)');
const light = tokensFrom(CSS.slice(CSS.indexOf(':root {'), darkStart));
const dark = { ...light, ...tokensFrom(CSS.slice(darkStart, CSS.indexOf('}\n}', darkStart))) };

/* ------------------------------ contraste ------------------------------- */

const PARES = [
  ['--label',     '--bg',          'texto principal sobre el fondo'],
  ['--label',     '--bg-elevated', 'texto principal sobre una tarjeta'],
  ['--label-2',   '--bg-elevated', 'texto secundario sobre una tarjeta'],
  ['--label-2',   '--bg',          'texto secundario sobre el fondo'],
  ['--label',     '--fill',        'texto dentro de un campo'],
  ['--on-brand',  '--brand-fill',  'texto del botón principal'],
  ['--brand',     '--bg-elevated', 'verde como texto o icono'],
  ['--brand',     '--brand-soft',  'estado seleccionado'],
  ['--positive',  '--bg-elevated', 'una cifra en verde'],
  ['--negative',  '--bg-elevated', 'una cifra en rojo'],
  ['--warn',      '--warn-soft',   'aviso'],
  ['--negative',  '--neg-soft',    'aviso grave'],
];

for (const [nombre, tokens] of [['claro', light], ['oscuro', dark]]) {
  test(`tema ${nombre}: todo el texto cumple 4.5:1`, () => {
    for (const [fg, bg, que] of PARES) {
      assert.ok(tokens[fg], `falta ${fg} en el tema ${nombre}`);
      assert.ok(tokens[bg], `falta ${bg} en el tema ${nombre}`);
      const ratio = contrast(tokens[fg], tokens[bg]);
      assert.ok(ratio >= 4.5,
        `${que} (${fg} sobre ${bg}) da ${ratio.toFixed(2)}:1 en tema ${nombre}`);
    }
  });
}

test('el blanco se lee sobre la tarjeta principal, que lleva degradado', () => {
  // La tarjeta va de #15803d a #0f6a33: el tono mas claro es el caso dificil.
  const ratio = contrast('#ffffff', '#15803d');
  assert.ok(ratio >= 4.5, `el blanco sobre el verde da ${ratio.toFixed(2)}:1`);
});

/* --------------------------- áreas y tamaños ---------------------------- */

test('el área táctil mínima es de 44pt', () => {
  const m = /--tap:\s*(\d+)px/.exec(CSS);
  assert.ok(m && Number(m[1]) >= 44, `--tap es ${m && m[1]}px y el mínimo en móvil es 44`);
});

test('ningún control baja del área táctil', () => {
  for (const sel of ['.btn', '.btn.sm', '.iconbtn', '.item', '.choice',
                     '.tabbar .tab', 'input, select, textarea']) {
    const i = CSS.indexOf(sel + ' {');
    assert.ok(i > 0, `no se encuentra la regla ${sel}`);
    const bloque = CSS.slice(i, CSS.indexOf('}', i));
    assert.ok(/(min-height|height|width):\s*var\(--tap\)/.test(bloque),
      `${sel} no usa var(--tap)`);
  }
});

test('ningún tamaño de texto baja del mínimo legible', () => {
  const MIN = 11 / 16;
  const escala = Object.entries(light).filter(([k]) => k.startsWith('--t-'));
  assert.ok(escala.length >= 8, 'la escala tipográfica está incompleta');
  for (const [k, v] of escala) {
    assert.ok(parseFloat(v) >= MIN, `${k} vale ${v}, por debajo de los 11pt mínimos`);
  }
});

test('los campos usan 17pt, que evita el zoom al enfocar', () => {
  assert.strictEqual(light['--t-body'], '1.0625rem');
  const i = CSS.indexOf('input, select, textarea {');
  assert.match(CSS.slice(i, CSS.indexOf('}', i)), /font-size:\s*var\(--t-body\)/);
});

/* ------------------------- convenciones visuales ------------------------ */

test('la interfaz no grita: nada de mayúsculas forzadas', () => {
  assert.strictEqual([...CSS.matchAll(/text-transform:\s*uppercase/g)].length, 0);
});

test('el material translúcido solo se usa en la capa funcional', () => {
  const conBlur = [...CSS.matchAll(/([^{}]+)\{[^}]*backdrop-filter:\s*saturate/g)]
    .map((m) => m[1].trim().split('\n').pop().trim());
  assert.ok(conBlur.length > 0);
  for (const sel of conBlur) {
    assert.ok(['.topbar', '.tabbar', '.toast', '.nav'].some((p) => sel.startsWith(p)),
      `${sel} usa material translúcido y no es capa funcional`);
  }
});

test('hay alternativa sin desenfoque y se respetan las preferencias', () => {
  assert.match(CSS, /@supports not \(\(backdrop-filter/);
  assert.match(CSS, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/);
});

test('se respetan las áreas seguras del teléfono', () => {
  assert.match(CSS, /env\(safe-area-inset-top\)/);
  assert.match(CSS, /env\(safe-area-inset-bottom\)/);
});

test('los hijos de una rejilla pueden encoger', () => {
  // Sin esto un input[type=date] saca la pantalla de cuadro.
  assert.match(CSS, /\.row > \*[^{]*\{[^}]*min-width:\s*0/);
});

/* -------------------------------- gráficos ------------------------------ */

const Charts = require('../public/charts.js');

test('cada gráfico lleva texto alternativo con los datos', () => {
  const datos = [
    { name: 'Inmuebles', color: '#15803d', share: 60, display: '600' },
    { name: 'Préstamos', color: '#1d4ed8', share: 40, display: '400' },
  ];
  const dona = Charts.donut(datos, { total: '1.000' });
  assert.match(dona, /role="img"/);
  assert.match(dona, /aria-label="[^"]*Inmuebles 60%[^"]*"/);
  assert.match(dona, /<title>/);

  const serie = [
    { label: 'ene 26', capital_raw: 10, capital: { display: '10' } },
    { label: 'feb 26', capital_raw: 20, capital: { display: '20' } },
  ];
  assert.match(Charts.area(serie), /role="img"/);
  assert.match(Charts.bars([{ name: 'A', raw: 5, display: '5', color: '#15803d' }]), /role="img"/);
});

test('la leyenda repite los datos en texto', () => {
  const leyenda = Charts.legend([{ name: 'Inmuebles', color: '#15803d', share: 60, display: '600' }]);
  assert.match(leyenda, /Inmuebles/);
  assert.match(leyenda, /600/);
  assert.match(leyenda, /60%/, 'el porcentaje también se lee, no solo se ve en el dibujo');
});

test('un único sector del 100% se dibuja como anillo, no como arco', () => {
  // Un arco de 360 grados tiene el mismo punto de inicio y fin: no se ve nada.
  const svg = Charts.donut([{ name: 'Todo', color: '#15803d', share: 100, display: '1' }]);
  assert.match(svg, /<circle/);
  assert.ok(!/<path/.test(svg), 'con un solo sector no debe usarse un arco');
});

test('con un solo mes se avisa en vez de dibujar una línea de un punto', () => {
  const svg = Charts.area([{ label: 'ene', capital_raw: 1, capital: { display: '1' } }]);
  assert.match(svg, /Hace falta más de un mes/);
});

test('los gráficos vacíos no rompen nada', () => {
  assert.strictEqual(Charts.donut([]), '');
  assert.strictEqual(Charts.legend([]), '');
  assert.match(Charts.bars([]), /Todavía no hay datos/);
  assert.match(Charts.bars([{ name: 'Cero', raw: 0, display: '0' }]), /Todavía no hay datos/);
});

test('el texto de los datos se escapa: un nombre con < no rompe el SVG', () => {
  const svg = Charts.donut([
    { name: '<script>alert(1)</script>', color: '#15803d', share: 100, display: '1' },
  ]);
  assert.ok(!svg.includes('<script>'), 'el nombre no puede inyectar etiquetas');
  assert.match(svg, /&lt;script&gt;/);
});
