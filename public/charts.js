'use strict';

/* ==========================================================================
   Gráficos en SVG, sin librerías.
   Tres formas, cada una para una pregunta distinta:
     dona    — en qué está repartido el capital (partes de un todo)
     área    — cómo evolucionó mes a mes (una magnitud en el tiempo)
     barras  — qué inversión produce más (comparar entre categorías)
   Todos llevan texto alternativo, y la leyenda repite los datos en texto para
   quien no pueda interpretar el dibujo.
   ========================================================================== */

const Charts = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Punto de una circunferencia, con 0° arriba y avanzando en sentido horario. */
  function polar(cx, cy, r, fraccion) {
    const ang = (fraccion * 2 * Math.PI) - Math.PI / 2;
    return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
  }

  /**
   * Dona de distribución.
   *
   * Se usa dona y no barras porque la pregunta es "qué parte del total es
   * cada cosa", y el centro deja sitio para el total sin añadir otra etiqueta.
   */
  function donut(datos, { size = 220, grosor = 30, total = '', titulo = '' } = {}) {
    const limpio = (datos || []).filter((d) => Number(d.share) > 0);
    if (!limpio.length) return '';

    const cx = size / 2;
    const cy = size / 2;
    const r = (size - grosor) / 2;
    const suma = limpio.reduce((a, d) => a + Number(d.share), 0) || 100;

    let acumulado = 0;
    const arcos = limpio.map((d) => {
      const parte = Number(d.share) / suma;
      const desde = acumulado;
      acumulado += parte;

      // Un único sector del 100% no se puede dibujar con un arco: es un anillo.
      if (parte >= 0.9999) {
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
                  stroke="${esc(d.color)}" stroke-width="${grosor}"></circle>`;
      }
      const [x1, y1] = polar(cx, cy, r, desde);
      const [x2, y2] = polar(cx, cy, r, acumulado);
      const mayor = parte > 0.5 ? 1 : 0;
      return `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)}
                       A ${r} ${r} 0 ${mayor} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}"
                 fill="none" stroke="${esc(d.color)}" stroke-width="${grosor}"
                 stroke-linecap="butt"></path>`;
    }).join('');

    const alt = `${titulo || 'Distribución'}: `
      + limpio.map((d) => `${d.name} ${d.share}%`).join(', ');

    return `
      <div class="donut-wrap">
        <svg class="chart" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"
             role="img" aria-label="${esc(alt)}">
          <title>${esc(alt)}</title>
          ${arcos}
          ${total ? `
            <text x="${cx}" y="${cy - 4}" text-anchor="middle"
                  font-size="12" fill="var(--label-2)">Capital</text>
            <text x="${cx}" y="${cy + 16}" text-anchor="middle"
                  font-size="15" font-weight="700" fill="var(--label)"
                  style="font-variant-numeric:tabular-nums">${esc(total)}</text>` : ''}
        </svg>
      </div>`;
  }

  /** Leyenda en texto: repite los datos para quien no interprete el dibujo. */
  function legend(datos, { mostrarPorcentaje = true } = {}) {
    if (!datos || !datos.length) return '';
    return `<div class="legend">${datos.map((d) => `
      <div class="legend-row">
        <span class="swatch" style="background:${esc(d.color)}"></span>
        <span class="name">${esc(d.icon ? d.icon + ' ' : '')}${esc(d.name)}</span>
        <span class="val">${esc(d.display)}</span>
        ${mostrarPorcentaje ? `<span class="pct">${esc(d.share)}%</span>` : ''}
      </div>`).join('')}</div>`;
  }

  /**
   * Área de evolución mensual.
   *
   * El eje empieza en cero a propósito: recortarlo exagera las variaciones y
   * en dinero eso lleva a leer mal la realidad.
   */
  function area(serie, { ancho = 640, alto = 190, titulo = 'Evolución' } = {}) {
    const datos = serie || [];
    if (datos.length < 2) {
      return `<p class="empty">Hace falta más de un mes de movimientos
              para ver la evolución.</p>`;
    }

    const padL = 8;
    const padR = 8;
    const padT = 12;
    const padB = 26;
    const w = ancho - padL - padR;
    const h = alto - padT - padB;

    const max = Math.max(...datos.map((d) => d.capital_raw), 1);
    const x = (i) => padL + (datos.length === 1 ? w / 2 : (i * w) / (datos.length - 1));
    const y = (v) => padT + h - (v / max) * h;

    const puntos = datos.map((d, i) => `${x(i).toFixed(1)},${y(d.capital_raw).toFixed(1)}`);
    const linea = `M ${puntos.join(' L ')}`;
    const relleno = `${linea} L ${x(datos.length - 1).toFixed(1)},${padT + h} L ${x(0).toFixed(1)},${padT + h} Z`;

    // Una etiqueta de cada dos cuando hay muchos meses, para que no se pisen.
    // La primera y la ultima se anclan al borde: centradas se salian del
    // dibujo y quedaban cortadas.
    const salto = datos.length > 8 ? 2 : 1;
    const etiquetas = datos.map((d, i) => {
      const ultima = i === datos.length - 1;
      if (i % salto !== 0 && !ultima) return '';
      const anclaje = i === 0 ? 'start' : ultima ? 'end' : 'middle';
      return `<text x="${x(i).toFixed(1)}" y="${alto - 8}" text-anchor="${anclaje}"
                    font-size="11">${esc(d.label)}</text>`;
    }).join('');

    const alt = `${titulo}. Capital invertido por mes: `
      + datos.map((d) => `${d.label} ${d.capital.display}`).join(', ');

    return `
      <svg class="chart" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none"
           role="img" aria-label="${esc(alt)}" style="height:${alto}px">
        <title>${esc(alt)}</title>
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--brand)" stop-opacity="0.26"></stop>
            <stop offset="100%" stop-color="var(--brand)" stop-opacity="0.02"></stop>
          </linearGradient>
        </defs>
        <line class="axis" x1="${padL}" y1="${padT + h}" x2="${ancho - padR}" y2="${padT + h}"></line>
        <path d="${relleno}" fill="url(#areaFill)"></path>
        <path d="${linea}" fill="none" stroke="var(--brand)" stroke-width="2.5"
              stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>
        <circle cx="${x(datos.length - 1).toFixed(1)}" cy="${y(datos.at(-1).capital_raw).toFixed(1)}"
                r="4" fill="var(--brand)"></circle>
        ${etiquetas}
      </svg>`;
  }

  /**
   * Barras horizontales para comparar.
   *
   * Horizontales y no verticales porque los nombres son largos: en vertical
   * habria que girarlos o cortarlos.
   */
  function bars(datos, { titulo = 'Comparación' } = {}) {
    const limpio = (datos || []).filter((d) => Number(d.raw ?? d.producido_raw ?? 0) > 0);
    if (!limpio.length) return '<p class="empty">Todavía no hay datos.</p>';

    const max = Math.max(...limpio.map((d) => Number(d.raw ?? d.producido_raw)), 1);
    const alt = `${titulo}: ` + limpio
      .map((d) => `${d.name} ${(d.display || d.producido?.display)}`).join(', ');

    return `
      <div role="img" aria-label="${esc(alt)}">
        ${limpio.map((d) => {
          const valor = Number(d.raw ?? d.producido_raw);
          const pct = Math.max((valor / max) * 100, 2);
          const texto = d.display || d.producido?.display || '';
          return `
            <div style="margin-bottom:var(--sp-3)">
              <div style="display:flex;justify-content:space-between;gap:var(--sp-3);
                          font-size:var(--t-subhead);margin-bottom:5px">
                <span style="min-width:0;overflow-wrap:anywhere">${esc(d.icon ? d.icon + ' ' : '')}${esc(d.name)}</span>
                <span style="font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap">
                  ${esc(texto)}</span>
              </div>
              <div style="height:8px;border-radius:4px;background:var(--fill-2);overflow:hidden">
                <div style="height:100%;width:${pct.toFixed(1)}%;border-radius:4px;
                            background:${esc(d.color || 'var(--brand)')}"></div>
              </div>
            </div>`;
        }).join('')}
      </div>`;
  }

  return { donut, legend, area, bars, esc };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Charts;
