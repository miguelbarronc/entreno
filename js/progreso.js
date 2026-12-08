// Fase 4: historial, gráficas de progreso, volumen semanal por grupo, récords y cumplimiento.
import { todos, obtener, transaccion, leerConfig, escribirConfig, registrarError } from './db.js';
import { lineas, barrasObjetivo, columnas, COLORES } from './graficas.js';
import { textoResumen, compartirTexto, avisoCompartir } from './sesion.js';
import { armarReporte } from './reporte.js';
import { leerTablas } from './respaldo.js';
import { semanasDieta } from './alimentacion.js';
import { guardar as guardarFila } from './db.js';

let ctx = null;
export function configurarProgreso(c) { ctx = c; }

const LB = 0.45359237;
const deKg = (v, u) => (u === 'lb' ? Math.round((v / LB) * 2) / 2 : Math.round(v * 10) / 10);
const pesoEn = (s, u) => (s.unidad === u && s.peso_ingresado != null ? s.peso_ingresado : deKg(s.peso_kg, u));
const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString('es-MX') : n.toLocaleString('es-MX', { maximumFractionDigits: 1 }));
const fFecha = (iso) => new Date(iso).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
const fecha = (s) => new Date(s.inicio_at);

// Lunes de la semana (hora local) como clave AAAA-MM-DD.
function lunes(d) {
  const x = new Date(d); x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

async function datos() {
  const [sesiones, series, ejercicios, salud, u] = await Promise.all([
    todos('sesiones'), todos('series'), todos('ejercicios'), todos('salud'), leerConfig('unidad_peso', 'kg'),
  ]);
  const completas = sesiones.filter((s) => s.estado === 'completada').sort((a, b) => fecha(b) - fecha(a));
  const ids = new Set(completas.map((s) => s.id));
  return {
    u, salud, sesiones: completas,
    series: series.filter((s) => ids.has(s.sesion_id)),
    cat: new Map(ejercicios.map((e) => [e.id, e])),
    sesPorId: new Map(completas.map((s) => [s.id, s])),
  };
}

const PESTANAS = [['historial', 'Historial'], ['reporte', 'Reporte'], ['ejercicio', 'Ejercicios'], ['volumen', 'Volumen'], ['records', 'Récords'], ['dieta', 'Dieta'], ['cuerpo', 'Cuerpo']];
let pestana = 'historial';

export async function pantallaProgreso(tab = pestana) {
  pestana = tab;
  const { vista, $, esc } = ctx;
  vista.innerHTML = `<div class="segmentos" id="seg">${PESTANAS.map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? 'sel' : ''}">${t}</button>`).join('')}</div>
    <div id="prog"></div>`;
  $('#seg').onclick = (ev) => { const k = ev.target.closest('[data-tab]')?.dataset.tab; if (k) pantallaProgreso(k); };
  const d = await datos();
  const cont = $('#prog');
  try {
    if (!d.sesiones.length && !['cuerpo', 'reporte', 'dieta'].includes(tab)) {
      cont.innerHTML = '<div class="tarjeta"><h2>Aún no hay sesiones</h2><p class="tenue">Cuando termines tu primera sesión, aquí verás tu historial, gráficas y récords.</p></div>';
      return;
    }
    await { historial, ejercicio, volumen, records, cuerpo, reporte, dieta: dietaProg }[tab](cont, d, esc);
  } catch (e) {
    cont.innerHTML = `<div class="tarjeta"><p class="tenue">Error: ${esc(e.message)}</p></div>`;
    registrarError('progreso', e.message, e.stack);
  }
}

// ---------- Reporte semanal (v0.8.8): el mismo de la PC, armado en el teléfono ----------
// Los textos se arman ANTES del toque: iOS solo abre Compartir si se llama directo desde el gesto.
let semanaRep = 'actual';
async function reporte(cont, d, esc) {
  const hoy = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const isoD = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  const ref = new Date(hoy); if (semanaRep === 'anterior') ref.setDate(ref.getDate() - 7);
  const r = armarReporte(await leerTablas(), { hoy: isoD(hoy), hasta: isoD(ref), origen: `app en el teléfono (${isoD(hoy)} ${p(hoy.getHours())}:${p(hoy.getMinutes())})` });
  const archivo = new File([r.ia], `reporte_${r.fin}.md`, { type: 'text/markdown' });
  const fCorta = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  cont.innerHTML = `
    <div class="tarjeta"><h2>Reporte semanal</h2>
      <div class="segmentos" id="rep-sem">
        <button data-sem="actual" class="${semanaRep === 'actual' ? 'sel' : ''}">Esta semana</button>
        <button data-sem="anterior" class="${semanaRep === 'anterior' ? 'sel' : ''}">Semana anterior</button>
      </div>
      <p>${fCorta(r.ini)} al ${fCorta(r.fin)} · ${r.sesiones} de ${r.meta} sesiones · ${r.porDia} días con dieta o Salud</p>
      ${r.avisos.map((x) => `<p class="tenue">⚠️ ${esc(x)}</p>`).join('')}
      <p class="tenue">Lleva entreno, dieta (apego, agua, suplementos y el plan del coach) y Salud. No lleva tu nombre ni el ciclo.</p>
      <button class="btn ancho" id="rep-coach">Compartir al coach (WhatsApp)</button>
      <button class="btn ancho" id="rep-ia" style="margin-top:10px">Compartir a la IA (archivo .md)</button>
      <button class="btn sec peq" id="rep-copiar" style="margin-top:10px">Copiar el texto para la IA</button>
    </div>
    <div class="tarjeta"><details><summary>Ver el texto para el coach</summary><pre class="rep-pre">${esc(r.coach)}</pre></details></div>`;
  cont.querySelector('#rep-sem').onclick = (ev) => { const k = ev.target.closest('[data-sem]')?.dataset.sem; if (k) { semanaRep = k; pantallaProgreso('reporte'); } };
  cont.querySelector('#rep-coach').onclick = async () => avisoCompartir(await compartirTexto(r.coach));
  cont.querySelector('#rep-copiar').onclick = async () => {
    try { await navigator.clipboard.writeText(r.ia); ctx.aviso('Texto para la IA copiado: pégalo en el chat.'); } catch (_) { ctx.aviso('No se pudo copiar.', 'error'); }
  };
  cont.querySelector('#rep-ia').onclick = async () => {
    const tactil = navigator.maxTouchPoints > 0;
    if (tactil && navigator.canShare && navigator.canShare({ files: [archivo] })) {
      try { await navigator.share({ files: [archivo], title: archivo.name }); } catch (e) { if (e.name !== 'AbortError') ctx.aviso(`No se pudo compartir: ${e.message}`, 'error'); }
      return;
    }
    // En la PC (o si el teléfono no comparte archivos) se descarga.
    const url = URL.createObjectURL(archivo);
    const a = document.createElement('a');
    a.href = url; a.download = archivo.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
}

// ---------- Historial y cumplimiento ----------
async function historial(cont, d, esc) {
  const meta = await leerConfig('meta_semanal', 5);
  // Últimas 8 semanas (incluida la actual).
  const semanas = [];
  for (let k = 7; k >= 0; k--) { const x = new Date(); x.setDate(x.getDate() - 7 * k); semanas.push(lunes(x)); }
  const porSem = new Map(semanas.map((s) => [s, 0]));
  for (const s of d.sesiones) { const k = lunes(fecha(s)); if (porSem.has(k)) porSem.set(k, porSem.get(k) + 1); }
  const actual = porSem.get(semanas.at(-1));
  // Racha: semanas completas seguidas (sin contar la actual) que cumplieron la meta.
  let racha = 0;
  for (const s of semanas.slice(0, -1).reverse()) { if (porSem.get(s) >= meta) racha++; else break; }

  cont.innerHTML = `
    <div class="tarjeta"><h2>Cumplimiento</h2>
      <div class="kpis">
        <div><b>${actual}/${meta}</b><span>esta semana</span></div>
        <div><b>${racha}</b><span>semanas seguidas en meta</span></div>
        <div><b>${d.sesiones.length}</b><span>sesiones en total</span></div>
      </div>
      <div id="g-semanas"></div>
      <label for="meta">Meta de sesiones por semana</label>
      <select id="meta">${[2, 3, 4, 5, 6, 7].map((n) => `<option ${n === meta ? 'selected' : ''}>${n}</option>`).join('')}</select>
    </div>
    <div class="tarjeta"><h2>Sesiones</h2><ul class="lista" id="lista-ses">
      ${d.sesiones.map((s) => `<li class="ses-item" data-ses="${s.id}">
        <div class="fila entre"><span class="ej-nombre">${esc(s.etiqueta)}</span><span class="tenue">${fFecha(s.inicio_at)}</span></div>
        <div class="ej-detalle">${s.duracion_min} min · ${s.series_efectivas} series · ${fmt(Math.round(deKg(s.tonelaje_kg || 0, d.u)))} ${d.u}${s.records?.length ? ` · 🏆 ${s.records.length}` : ''}</div>
      </li>`).join('')}</ul></div>`;
  columnas(cont.querySelector('#g-semanas'), {
    meta,
    barras: semanas.map((s) => ({ etiqueta: new Date(`${s}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }), valor: porSem.get(s) })),
  });
  cont.querySelector('#meta').onchange = async (ev) => { await escribirConfig('meta_semanal', Number(ev.target.value)); pantallaProgreso('historial'); };
  cont.querySelector('#lista-ses').onclick = (ev) => {
    const id = ev.target.closest('[data-ses]')?.dataset.ses;
    if (id) detalleSesion(Number(id));
  };
}

async function detalleSesion(id) {
  const { vista, esc, $ } = ctx;
  const s = await obtener('sesiones', id);
  const u = await leerConfig('unidad_peso', 'kg');
  const series = (await todos('series')).filter((x) => x.sesion_id === id).sort((a, b) => a.orden_plan - b.orden_plan || a.num_serie - b.num_serie);
  const mol = (await todos('molestias')).filter((m) => m.sesion_id === id);
  const texto = await textoResumen(id); // se arma antes del toque (requisito de iOS para Compartir)
  vista.innerHTML = `
    <button class="btn sec peq" id="volver">◀ Historial</button>
    <div class="tarjeta" style="margin-top:10px"><h2>${esc(s.etiqueta)}</h2>
      <p class="tenue">${fFecha(s.inicio_at)} · ${s.duracion_min} min · ${s.series_efectivas} series · ${fmt(Math.round(deKg(s.tonelaje_kg || 0, u)))} ${u} movidos</p>
      ${s.records?.length ? `<p>🏆 ${s.records.map(esc).join('<br>🏆 ')}</p>` : ''}
      <ul class="lista">${(s.plan || []).map((e, i) => {
        const del = series.filter((x) => x.orden_plan === i);
        if (!del.length) return '';
        return `<li><div class="ej-nombre">${esc(e.nombre)}${e.calentamiento ? ' <span class="tenue">· calentamiento</span>' : ''}</div>
          <div class="ej-detalle">${del.map((x) => `${fmt(pesoEn(x, u))}×${x.reps}${x.rir != null ? ` <small>RIR ${x.rir}</small>` : ''}`).join(' · ')} ${u}</div></li>`;
      }).join('')}</ul>
      ${s.notas ? `<p>📝 ${esc(s.notas)}</p>` : ''}
      ${mol.map((m) => `<p>⚠️ ${esc(m.zona_cuerpo)} ${m.intensidad}/10 ${esc(m.descripcion || '')}</p>`).join('')}
      <button class="btn ancho" id="compartir-ses">Compartir resumen</button>
      <button class="btn sec peq" id="borrar-ses" style="margin-top:10px">Borrar esta sesión</button>
    </div>`;
  window.scrollTo(0, 0);
  $('#volver').onclick = () => pantallaProgreso('historial');
  $('#compartir-ses').onclick = async () => avisoCompartir(await compartirTexto(texto));
  $('#borrar-ses').onclick = async () => {
    const ok = await ctx.confirmar(`Se borrará la sesión «${s.etiqueta}» del ${fFecha(s.inicio_at)} con sus ${series.length} series. No se puede deshacer (salvo desde un respaldo). ¿Borrar?`, 'Borrar');
    if (!ok) return;
    await transaccion(['sesiones', 'series', 'molestias'], async (tx) => {
      for (const x of series) await tx.del('series', x.id);
      for (const m of mol) await tx.del('molestias', m.id);
      await tx.del('sesiones', id);
    });
    ctx.aviso('Sesión borrada.');
    pantallaProgreso('historial');
  };
}

// ---------- Progreso por ejercicio ----------
function porEjercicio(d, ejId) {
  // Una fila por sesión: mejor máximo estimado, peso más alto, volumen y series (solo efectivas).
  const filas = [];
  const efectivas = d.series.filter((s) => s.ejercicio_id === ejId && !s.es_calentamiento);
  for (const sid of [...new Set(efectivas.map((s) => s.sesion_id))]) {
    const ss = efectivas.filter((s) => s.sesion_id === sid);
    const ses = d.sesPorId.get(sid);
    filas.push({
      fecha: fecha(ses),
      e1rm: deKg(Math.max(...ss.map((s) => s.e1rm_kg || 0)), d.u),
      top: Math.max(...ss.map((s) => pesoEn(s, d.u))),
      vol: Math.round(deKg(ss.reduce((t, s) => t + s.peso_kg * s.reps, 0), d.u)),
      series: ss.map((s) => `${fmt(pesoEn(s, d.u))}×${s.reps}`).join(', '),
    });
  }
  return filas.sort((a, b) => a.fecha - b.fecha);
}

async function ejercicio(cont, d, esc) {
  const ids = [...new Set(d.series.filter((s) => !s.es_calentamiento).map((s) => s.ejercicio_id))];
  const opciones = ids.map((id) => d.cat.get(id)).filter(Boolean).sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (!opciones.length) { cont.innerHTML = '<p class="tenue">Sin series efectivas todavía.</p>'; return; }
  const ultimoUsado = d.series.filter((s) => !s.es_calentamiento).sort((a, b) => b.sesion_id - a.sesion_id)[0]?.ejercicio_id;
  const elegido = Number(await leerConfig('progreso_ejercicio', ultimoUsado));
  const ejId = ids.includes(elegido) ? elegido : ultimoUsado;
  const filas = porEjercicio(d, ejId);
  const primero = filas[0], ultimo = filas.at(-1);
  const mejor = Math.max(...filas.map((f) => f.e1rm));
  const cambio = primero.e1rm ? Math.round(((ultimo.e1rm - primero.e1rm) / primero.e1rm) * 100) : 0;

  cont.innerHTML = `
    <div class="tarjeta">
      <select id="sel-ej">${opciones.map((o) => `<option value="${o.id}" ${o.id === ejId ? 'selected' : ''}>${esc(o.nombre)}</option>`).join('')}</select>
      <div class="kpis">
        <div><b>${fmt(mejor)}</b><span>mejor máx. estimado (${d.u})</span></div>
        <div><b>${cambio > 0 ? '+' : ''}${cambio}%</b><span>desde la 1.ª sesión</span></div>
        <div><b>${filas.length}</b><span>sesiones</span></div>
      </div>
      <h3>Máximo estimado y peso más alto</h3>
      <div id="g-ej"></div>
      <h3>Volumen por sesión (peso × reps)</h3>
      <div id="g-vol"></div>
      <details><summary>Ver tabla</summary>
        <table class="tabla"><thead><tr><th>Fecha</th><th>Máx. est.</th><th>Peso alto</th><th>Series</th></tr></thead>
        <tbody>${[...filas].reverse().map((f) => `<tr><td>${f.fecha.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</td><td>${fmt(f.e1rm)}</td><td>${fmt(f.top)}</td><td>${esc(f.series)}</td></tr>`).join('')}</tbody></table>
      </details>
      <p class="tenue">Máximo estimado = peso × (1 + reps/30) (fórmula de Epley), con la mejor serie de 1 a 12 reps.</p>
    </div>`;
  lineas(cont.querySelector('#g-ej'), {
    unidad: d.u, titulo: 'Máximo estimado y peso más alto',
    series: [
      { nombre: 'Máximo estimado', color: COLORES.serie1, puntos: filas.map((f) => ({ x: f.fecha, y: f.e1rm })) },
      { nombre: 'Peso más alto', color: COLORES.serie2, puntos: filas.map((f) => ({ x: f.fecha, y: f.top })) },
    ],
  });
  lineas(cont.querySelector('#g-vol'), {
    unidad: d.u, titulo: 'Volumen por sesión',
    series: [{ nombre: 'Volumen', color: COLORES.serie1, puntos: filas.map((f) => ({ x: f.fecha, y: f.vol })) }],
  });
  cont.querySelector('#sel-ej').onchange = async (ev) => { await escribirConfig('progreso_ejercicio', Number(ev.target.value)); pantallaProgreso('ejercicio'); };
}

// ---------- Volumen semanal por grupo muscular ----------
async function volumen(cont, d, esc) {
  const semanaSel = await leerConfig('volumen_semana', 0); // 0 = esta semana, 1 = la pasada…
  const ref = new Date(); ref.setDate(ref.getDate() - 7 * semanaSel);
  const clave = lunes(ref);
  const ses = new Set(d.sesiones.filter((s) => lunes(fecha(s)) === clave).map((s) => s.id));
  const cuenta = new Map();
  for (const s of d.series) {
    if (!ses.has(s.sesion_id) || s.es_calentamiento) continue;
    // Un ejercicio con dos grupos (ej. glúteo/cuádriceps) reparte la serie entre ambos.
    const grupos = String(d.cat.get(s.ejercicio_id)?.grupo || 'otro').split('/').map((g) => g.trim()).filter(Boolean);
    for (const g of grupos) cuenta.set(g, (cuenta.get(g) || 0) + 1 / grupos.length);
  }
  const filas = [...cuenta].map(([nombre, valor]) => ({ nombre: nombre[0].toUpperCase() + nombre.slice(1), valor: Math.round(valor * 10) / 10 }))
    .sort((a, b) => b.valor - a.valor);
  const ini = new Date(`${clave}T12:00:00`);
  const fin = new Date(ini); fin.setDate(fin.getDate() + 6);
  const f = (x) => x.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  cont.innerHTML = `<div class="tarjeta">
      <div class="fila entre"><button class="btn sec peq" id="sem-ant">◀</button>
        <b>${semanaSel === 0 ? 'Esta semana' : semanaSel === 1 ? 'Semana pasada' : `Hace ${semanaSel} semanas`}</b>
        <button class="btn sec peq" id="sem-sig" ${semanaSel === 0 ? 'disabled' : ''}>▶</button></div>
      <p class="tenue" style="text-align:center">${f(ini)} – ${f(fin)} · ${ses.size} sesiones</p>
      <h3>Series efectivas por grupo muscular</h3>
      <div id="g-grupos"></div>
      <p class="tenue">Zona objetivo para hipertrofia: 10 a 20 series por semana. No cuenta calentamientos.</p>
    </div>`;
  barrasObjetivo(cont.querySelector('#g-grupos'), { filas, min: 10, max: 20 });
  cont.querySelector('#sem-ant').onclick = async () => { await escribirConfig('volumen_semana', semanaSel + 1); pantallaProgreso('volumen'); };
  cont.querySelector('#sem-sig').onclick = async () => { await escribirConfig('volumen_semana', Math.max(0, semanaSel - 1)); pantallaProgreso('volumen'); };
}

// ---------- Récords ----------
async function records(cont, d, esc) {
  const ids = [...new Set(d.series.filter((s) => !s.es_calentamiento).map((s) => s.ejercicio_id))];
  const filas = ids.map((id) => {
    const ss = d.series.filter((s) => s.ejercicio_id === id && !s.es_calentamiento);
    const mE1 = ss.reduce((a, b) => ((b.e1rm_kg || 0) > (a.e1rm_kg || 0) ? b : a));
    const mPeso = ss.reduce((a, b) => (b.peso_kg > a.peso_kg || (b.peso_kg === a.peso_kg && b.reps > a.reps) ? b : a));
    const vols = new Map();
    for (const s of ss) vols.set(s.sesion_id, (vols.get(s.sesion_id) || 0) + s.peso_kg * s.reps);
    const [sVol, vol] = [...vols].reduce((a, b) => (b[1] > a[1] ? b : a));
    const fe = (sid) => d.sesPorId.get(sid)?.inicio_at;
    return {
      nombre: d.cat.get(id)?.nombre || '¿?',
      e1: deKg(mE1.e1rm_kg || 0, d.u), e1f: fe(mE1.sesion_id),
      peso: `${fmt(pesoEn(mPeso, d.u))}×${mPeso.reps}`, pf: fe(mPeso.sesion_id),
      vol: Math.round(deKg(vol, d.u)), vf: fe(sVol),
    };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const f = (iso) => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '');
  cont.innerHTML = `<div class="tarjeta"><h2>Récords personales</h2>
    <p class="tenue">En ${d.u}. Solo series efectivas.</p>
    <ul class="lista">${filas.map((r) => `<li><div class="ej-nombre">${esc(r.nombre)}</div>
      <div class="rec"><span>🏆 Máx. estimado <b>${fmt(r.e1)}</b> <small>${f(r.e1f)}</small></span>
      <span>Mayor peso <b>${r.peso}</b> <small>${f(r.pf)}</small></span>
      <span>Mayor volumen <b>${fmt(r.vol)}</b> <small>${f(r.vf)}</small></span></div></li>`).join('')}</ul></div>`;
}

// ---------- Dieta: apego y agua de 8 semanas (v0.9.0) ----------
async function dietaProg(cont, d, esc) {
  const r = await semanasDieta(8);
  if (!r) { cont.innerHTML = '<div class="tarjeta"><h2>Sin plan de alimentación</h2><p class="tenue">Carga el plan del coach en Dieta → Plan.</p></div>'; return; }
  const et = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  const con = r.semanas.filter((s) => s.pct !== null);
  const prom = con.length ? Math.round(con.reduce((a, s) => a + s.pct, 0) / con.length) : null;
  cont.innerHTML = `<div class="tarjeta"><h2>Apego a la dieta</h2>
      <div class="kpis"><div><b>${r.semanas.at(-1).pct ?? '—'}${r.semanas.at(-1).pct !== null ? '%' : ''}</b><span>esta semana</span></div>
        <div><b>${prom ?? '—'}${prom !== null ? '%' : ''}</b><span>promedio 8 semanas</span></div>
        <div><b>${r.semanas.at(-1).dias}</b><span>días marcados esta semana</span></div></div>
      <div id="g-apego"></div>
      <p class="tenue">Por semana, de los días que marcaste: comida hecha = 1, con cambios = ½, no hecha o sin marcar = 0.</p></div>
    <div class="tarjeta"><h2>Agua</h2><div id="g-agua"></div>
      <p class="tenue">Promedio al día de los días con registro${r.metaAgua ? `; meta ${Number(r.metaAgua).toLocaleString('es-MX')} ml` : ''}.</p></div>
    <p class="tenue">Plan: ${esc(r.dieta.nombre)}</p>`;
  columnas(cont.querySelector('#g-apego'), { meta: 80, barras: r.semanas.map((s) => ({ etiqueta: et(s.ini), valor: s.pct ?? 0 })) });
  columnas(cont.querySelector('#g-agua'), { meta: r.metaAgua || null, barras: r.semanas.map((s) => ({ etiqueta: et(s.ini), valor: s.agua ?? 0 })) });
}

// ---------- Medidas corporales (v0.9.0) ----------
export const MEDIDAS = [['cintura_cm', 'Cintura'], ['pecho_cm', 'Pecho'], ['brazo_cm', 'Brazo'], ['muslo_cm', 'Muslo'], ['cadera_cm', 'Cadera']];

// ---------- Cuerpo (Apple Salud) ----------
async function cuerpo(cont, d) {
  const desde = new Date(); desde.setDate(desde.getDate() - 90);
  const serie = (tipo, conv = (v) => v) => d.salud.filter((r) => r.tipo === tipo && new Date(`${r.fecha}T12:00:00`) >= desde)
    .map((r) => ({ x: new Date(`${r.fecha}T12:00:00`), y: conv(r.valor) })).sort((a, b) => a.x - b.x);
  // Peso: el de Apple Salud y el que capturas a mano en Dieta. Si un día hay los dos, se usa el de Salud.
  const conSalud = new Set(d.salud.filter((r) => r.tipo === 'peso_kg').map((r) => r.fecha));
  const aMano = (await todos('medidas')).filter((m) => m.tipo === 'peso_kg' && !conSalud.has(m.fecha) && new Date(`${m.fecha}T12:00:00`) >= desde)
    .map((m) => ({ x: new Date(`${m.fecha}T12:00:00`), y: m.unidad === d.u && m.peso_ingresado != null ? m.peso_ingresado : deKg(m.valor, d.u) }));
  const peso = [...serie('peso_kg', (v) => deKg(v, d.u)), ...aMano].sort((a, b) => a.x - b.x);
  // Promedio móvil de 7 días del peso: más fiel que el dato diario.
  const movil = peso.map((p, i) => {
    const ventana = peso.filter((q) => q.x <= p.x && q.x > new Date(p.x.getTime() - 7 * 86400000));
    return { x: p.x, y: Math.round((ventana.reduce((t, q) => t + q.y, 0) / ventana.length) * 10) / 10 };
  });
  const todasMed = await todos('medidas');
  const hoyIso = new Date().toLocaleDateString('en-CA');
  const ultimaDe = (t) => todasMed.filter((m) => m.tipo === t).sort((a, b) => a.fecha.localeCompare(b.fecha)).at(-1);
  const ultFecha = MEDIDAS.map(([t]) => ultimaDe(t)?.fecha).filter(Boolean).sort().at(-1);
  const diasUlt = ultFecha ? Math.round((new Date(`${hoyIso}T12:00:00`) - new Date(`${ultFecha}T12:00:00`)) / 86400000) : null;
  cont.innerHTML = `<div class="tarjeta"><h2>Medidas (cm)</h2>
      <p class="tenue">${diasUlt === null ? 'Aún no hay medidas. Tómalas cada 2 semanas, en ayunas y en el mismo lugar.' : `Últimas: hace ${diasUlt} día${diasUlt === 1 ? '' : 's'}${diasUlt >= 14 ? ' · ya toca medir' : ''}.`}</p>
      <div class="med-campos">${MEDIDAS.map(([t, n]) => { const u = ultimaDe(t); return `<label>${n}<input type="number" inputmode="decimal" step="0.1" min="10" max="250" data-med="${t}" placeholder="${u ? u.valor : 'cm'}"></label>`; }).join('')}</div>
      <button class="btn peq" id="med-guardar" style="margin-top:8px">Guardar medidas de hoy</button>
      <div id="g-med" style="margin-top:10px"></div></div>
    <div class="tarjeta"><h2>Peso corporal</h2><div id="g-peso"></div></div>
    <div class="tarjeta"><h2>Sueño</h2><div id="g-sueno"></div></div>
    <div class="tarjeta"><h2>VFC</h2><div id="g-vfc"></div></div>
    <p class="tenue">Últimos 90 días, desde Apple Salud (Inicio → Leer Salud). El peso incluye el que capturas a mano en Dieta.</p>`;
  lineas(cont.querySelector('#g-peso'), {
    unidad: d.u, titulo: 'Peso corporal',
    series: peso.length ? [
      { nombre: 'Diario', color: COLORES.serie2, puntos: peso },
      { nombre: 'Promedio 7 días', color: COLORES.serie1, puntos: movil },
    ] : [],
  });
  lineas(cont.querySelector('#g-sueno'), { unidad: 'horas', series: [{ nombre: 'Sueño', color: COLORES.serie1, puntos: serie('sueno_h') }].filter((s) => s.puntos.length) });
  lineas(cont.querySelector('#g-vfc'), { unidad: 'ms', series: [{ nombre: 'VFC', color: COLORES.serie1, puntos: serie('vfc_ms') }].filter((s) => s.puntos.length) });
  const colores = [COLORES.serie1, COLORES.serie2, '#3fb68b', '#c9a227', '#a86bd8'];
  lineas(cont.querySelector('#g-med'), {
    unidad: 'cm',
    series: MEDIDAS.map(([t, n], k) => ({ nombre: n, color: colores[k], puntos: todasMed.filter((m) => m.tipo === t).map((m) => ({ x: new Date(`${m.fecha}T12:00:00`), y: m.valor })).sort((a, b) => a.x - b.x) }))
      .filter((s) => s.puntos.length),
  });
  cont.querySelector('#med-guardar').onclick = async () => {
    let n = 0;
    for (const inp of cont.querySelectorAll('[data-med]')) {
      const v = Number(String(inp.value).replace(',', '.'));
      if (!inp.value || !(v >= 10 && v <= 250)) continue;
      const previa = todasMed.find((m) => m.tipo === inp.dataset.med && m.fecha === hoyIso);
      await guardarFila('medidas', { ...(previa || {}), fecha: hoyIso, tipo: inp.dataset.med, valor: Math.round(v * 10) / 10, unidad: 'cm' });
      n++;
    }
    if (!n) return ctx.aviso('Escribe al menos una medida en cm.', 'error');
    ctx.aviso(`${n} medida${n === 1 ? '' : 's'} guardada${n === 1 ? '' : 's'}.`);
    pantallaProgreso('cuerpo');
  };
}
