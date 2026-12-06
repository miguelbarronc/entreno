// Gráficas SVG sin librerías (funcionan sin internet).
// Reglas: un solo eje Y por gráfica, líneas de 2px, marcadores con anillo del color de la tarjeta,
// cuadrícula tenue, leyenda cuando hay 2+ series, etiqueta directa solo en el último punto,
// tooltip con cruz al tocar/pasar el dedo, y siempre una tabla con los mismos datos.

export const COLORES = { serie1: '#338ced', serie2: '#e76624' }; // paleta categórica, modo oscuro (slots 1 y 2)
const SUPERFICIE = '#1a1d24';
const GRID = '#303038';
const EJE = '#474752';
const TINTA2 = '#9aa1b2';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = (n) => (Number.isInteger(n) ? n.toLocaleString('es-MX') : n.toLocaleString('es-MX', { maximumFractionDigits: 1 }));
const fmtFecha = (d) => d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });

function ticksBonitos(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const paso0 = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(paso0));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= paso0) || 10 * mag;
  const ini = Math.floor(min / paso) * paso;
  const fin = Math.ceil(max / paso) * paso;
  const ticks = [];
  for (let v = ini; v <= fin + paso / 2; v += paso) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

/**
 * Gráfica de líneas en el tiempo.
 * @param cont   elemento contenedor
 * @param series [{ nombre, color, puntos: [{ x: Date, y: number }] }]
 * @param unidad texto de la unidad del eje (kg, lb, h, ms…)
 */
export function lineas(cont, { series, unidad = '', titulo = '' }) {
  const todos = series.flatMap((s) => s.puntos);
  if (!todos.length) { cont.innerHTML = '<p class="tenue">Sin datos todavía.</p>'; return; }
  const W = Math.max(280, Math.min(680, cont.clientWidth || 340));
  const H = 190;
  const m = { izq: 40, der: 46, arr: 12, aba: 26 };
  const xs = todos.map((p) => p.x.getTime());
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 86400000 * 3; x1 += 86400000 * 3; }
  const ys = todos.map((p) => p.y);
  const ticks = ticksBonitos(Math.min(...ys), Math.max(...ys));
  const y0 = ticks[0], y1 = ticks.at(-1);
  const X = (t) => m.izq + ((t - x0) / (x1 - x0)) * (W - m.izq - m.der);
  const Y = (v) => m.arr + (1 - (v - y0) / (y1 - y0 || 1)) * (H - m.arr - m.aba);

  const grid = ticks.map((t) => `<line x1="${m.izq}" x2="${W - m.der}" y1="${Y(t)}" y2="${Y(t)}" stroke="${GRID}" stroke-width="1"/>
    <text x="${m.izq - 6}" y="${Y(t) + 4}" text-anchor="end" class="g-tick">${fmtNum(t)}</text>`).join('');
  // Etiquetas de fecha: primera, última y (si cabe) una intermedia.
  const fechasX = [x0, x1];
  if (x1 - x0 > 86400000 * 14) fechasX.splice(1, 0, (x0 + x1) / 2);
  const ejeX = fechasX.map((t, k) => `<text x="${X(t)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === fechasX.length - 1 ? 'end' : 'middle'}" class="g-tick">${fmtFecha(new Date(t))}</text>`).join('');

  const trazos = series.map((s) => {
    const pts = [...s.puntos].sort((a, b) => a.x - b.x);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x.getTime()).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    const ult = pts.at(-1);
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p) => `<circle cx="${X(p.x.getTime())}" cy="${Y(p.y)}" r="4" fill="${s.color}" stroke="${SUPERFICIE}" stroke-width="2"/>`).join('')}
      <text x="${X(ult.x.getTime()) + 7}" y="${Y(ult.y) + 4}" class="g-etq">${fmtNum(ult.y)}</text>`;
  }).join('');

  const leyenda = series.length > 1
    ? `<div class="g-leyenda">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.nombre)}</span>`).join('')}</div>` : '';
  cont.innerHTML = `${leyenda}<div class="g-caja">
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(titulo || series.map((s) => s.nombre).join(', '))} en ${esc(unidad)}">
      ${grid}<line x1="${m.izq}" x2="${W - m.der}" y1="${H - m.aba}" y2="${H - m.aba}" stroke="${EJE}" stroke-width="1"/>
      ${ejeX}${trazos}
      <line class="g-cruz" x1="0" x2="0" y1="${m.arr}" y2="${H - m.aba}" stroke="${TINTA2}" stroke-width="1" visibility="hidden"/>
      <rect class="g-capa" x="${m.izq}" y="0" width="${W - m.izq - m.der}" height="${H}" fill="transparent"/>
    </svg><div class="g-tip oculto"></div></div>
    <p class="g-unidad">${esc(unidad)}</p>`;

  // Tooltip: el punto más cercano en X (toque o puntero), con todas las series en esa fecha.
  const svg = cont.querySelector('svg');
  const tip = cont.querySelector('.g-tip');
  const cruz = cont.querySelector('.g-cruz');
  const fechas = [...new Set(todos.map((p) => p.x.getTime()))].sort((a, b) => a - b);
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.touches?.[0]?.clientX ?? ev.clientX) - r.left) * (W / r.width);
    const t = fechas.reduce((a, b) => (Math.abs(X(b) - px) < Math.abs(X(a) - px) ? b : a));
    cruz.setAttribute('x1', X(t)); cruz.setAttribute('x2', X(t)); cruz.setAttribute('visibility', 'visible');
    const filas = series.map((s) => {
      const p = s.puntos.find((q) => q.x.getTime() === t);
      return p ? `<div><i style="background:${s.color}"></i>${esc(s.nombre)}: <b>${fmtNum(p.y)}</b> ${esc(unidad)}</div>` : '';
    }).join('');
    tip.innerHTML = `<div class="g-tip-f">${fmtFecha(new Date(t))}</div>${filas}`;
    tip.classList.remove('oculto');
    const izq = (X(t) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(0, izq - tip.offsetWidth / 2), r.width - tip.offsetWidth)}px`;
  };
  const salir = () => { tip.classList.add('oculto'); cruz.setAttribute('visibility', 'hidden'); };
  const capa = cont.querySelector('.g-capa');
  capa.addEventListener('pointermove', mover);
  capa.addEventListener('pointerdown', mover);
  capa.addEventListener('pointerleave', salir);
  capa.addEventListener('touchmove', (ev) => { mover(ev); ev.preventDefault(); }, { passive: false });
}

/**
 * Barras horizontales con banda objetivo (ej. 10-20 series por grupo muscular).
 * @param filas [{ nombre, valor }]
 */
export function barrasObjetivo(cont, { filas, min, max, unidad = 'series' }) {
  if (!filas.length) { cont.innerHTML = '<p class="tenue">Sin series esta semana.</p>'; return; }
  const tope = Math.max(max * 1.15, ...filas.map((f) => f.valor));
  const pct = (v) => `${(100 * v) / tope}%`;
  cont.innerHTML = `<div class="b-lista">
    <div class="b-fila b-cab"><span></span><div class="b-pista"><div class="b-banda" style="left:${pct(min)};width:calc(${pct(max)} - ${pct(min)})"><span>zona ${min}-${max}</span></div></div><span></span></div>
    ${filas.map((f) => {
      const estado = f.valor < min ? '<span class="b-est bajo">▼ bajo</span>' : f.valor > max ? '<span class="b-est alto">▲ alto</span>' : '<span class="b-est ok">✓</span>';
      return `<div class="b-fila"><span class="b-nom">${esc(f.nombre)}</span>
        <div class="b-pista"><div class="b-banda" style="left:${pct(min)};width:calc(${pct(max)} - ${pct(min)})"></div>
          <div class="b-barra" style="width:${pct(f.valor)}" title="${esc(f.nombre)}: ${fmtNum(f.valor)} ${unidad}"></div></div>
        <span class="b-val">${fmtNum(f.valor)} ${estado}</span></div>`;
    }).join('')}
  </div>`;
}

/** Columnas verticales simples (ej. sesiones por semana), con línea de meta opcional. */
export function columnas(cont, { barras, meta = null }) {
  const tope = Math.max(meta || 0, ...barras.map((b) => b.valor), 1);
  const ALTO = 120, BASE = 20; // px del área de barras y de la banda de fechas
  const h = (v) => Math.round((v / tope) * ALTO);
  cont.innerHTML = `<div class="c-graf" style="height:${ALTO + BASE + 6}px">
    ${meta ? `<div class="c-meta" style="bottom:${BASE + h(meta)}px"><span>meta ${meta}</span></div>` : ''}
    ${barras.map((b) => {
      const alto = h(b.valor);
      // El número va dentro de la barra si cabe; si no, encima (sin chocar con la línea de meta).
      const dentro = alto >= 20;
      return `<div class="c-col" title="${esc(b.etiqueta)}: ${b.valor}">
        ${!dentro && b.valor ? `<span class="c-v">${b.valor}</span>` : ''}
        <div class="c-barra" style="height:${alto}px">${dentro ? `<span class="c-v dentro">${b.valor}</span>` : ''}</div>
        <span class="c-x">${esc(b.etiqueta)}</span></div>`;
    }).join('')}
  </div>`;
}
