// Fase 2: registro de la sesión en el gimnasio, temporizador de descanso y cierre con resumen.
// Cada serie se guarda al tocar ✓, así que si iOS cierra la app no se pierde nada.
import { obtener, guardar, borrar, todos, todosPorIndice, transaccion, leerConfig, escribirConfig, registrarError, normalizar, porIndice } from './db.js';
import { textoEsquema } from './rutinas.js';
import { sugerir, sugerenciasIAPendientes, desdeIA, registrarResultado, estadoBloque } from './progresion.js';
import { itemsEntreno, alternarItemEntreno } from './alimentacion.js';
import { disposicion } from './salud.js';
import { areasDe } from './catalogo.js';

let ctx = null;      // utilidades de app.js: vista, $, esc, aviso, confirmar, ir
let S = null;        // estado de la pantalla: { sesion, bloques }
let tick = null;     // intervalo del reloj
let wake = null;     // bloqueo de pantalla encendida
let audio = null;    // AudioContext (se desbloquea con un toque)
let tGuardar = null; // guardado diferido del borrador

const ZONAS = ['Hombro', 'Codo', 'Muñeca', 'Cuello', 'Espalda alta', 'Espalda baja', 'Cadera', 'Rodilla', 'Tobillo', 'Otra'];

export const e1rm = (peso, reps) => (peso > 0 && reps >= 1 && reps <= 12 ? Math.round(peso * (1 + (reps === 1 ? 0 : reps / 30)) * 10) / 10 : null);
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const hoy = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const kg = (n) => (Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, ''));

// Unidades: todo se guarda en kg (peso_kg, e1rm_kg) para que historial y récords sean comparables;
// además cada serie guarda lo que escribiste (peso_ingresado + unidad) para mostrarlo tal cual.
const LB = 0.45359237;
const UNIDADES = ['kg', 'lb'];
const deKg = (v, u) => (u === 'lb' ? Math.round((v / LB) * 2) / 2 : Math.round(v * 100) / 100);
const aKg = (v, u) => (u === 'lb' ? Math.round(v * LB * 1000) / 1000 : v);
const convertir = (v, de, a) => (de === a ? v : deKg(aKg(v, de), a));
const pesoEn = (s, u) => (s.unidad === u && s.peso_ingresado != null ? s.peso_ingresado : deKg(s.peso_kg, u));
// Incremento del botón +/−: en libras, el equivalente práctico a los discos del gimnasio.
const incEn = (incKg, u) => (u === 'kg' ? incKg : incKg <= 1.25 ? 2.5 : incKg <= 2.5 ? 5 : 10);

export function configurar(utilidades) { ctx = utilidades; }

// Solo guarda mientras la sesión siga abierta: evita que un guardado tardío reviva una sesión ya cerrada o descartada.
async function persistir(s) {
  if (!s || s.estado !== 'en_curso') return;
  await guardar('sesiones', s);
}

export async function sesionEnCurso() {
  const id = await leerConfig('sesion_en_curso');
  if (!id) return null;
  const s = await obtener('sesiones', id);
  return s && s.estado === 'en_curso' ? s : null;
}

export async function iniciarSesion(rutina, pos) {
  desbloquearAudio();
  const paso = rutina.secuencia[pos - 1];
  const dia = rutina.dias.find((d) => d.numero === paso.dia);
  // v0.9.0: en la semana de descarga del bloque, una serie menos por ejercicio (mínimo 1) solo en esta sesión.
  const bloque = await estadoBloque(hoy());
  const plan = bloque?.descarga ? dia.ejercicios.map((e) => (e.calentamiento ? e : { ...e, series: Math.max(1, e.series - 1), series_rutina: e.series })) : dia.ejercicios;
  const sesion = {
    rutina_id: rutina.id, rutina_nombre: rutina.nombre, origen: dia.origen || rutina.origen,
    dia_numero: dia.numero, etiqueta: paso.etiqueta || dia.nombre,
    posicion: pos, total_posiciones: rutina.secuencia.length,
    ...(bloque ? { bloque: { semana: bloque.semana, de: bloque.de, descarga: bloque.descarga } } : {}),
    plan, fecha: hoy(), inicio_at: new Date().toISOString(), estado: 'en_curso',
    descanso_inicio_at: null, descanso_objetivo_seg: null, descanso_ejercicio_id: null, descanso_avisado: false,
    borrador: {}, extras: {}, unidad: await leerConfig('unidad_peso', 'kg'),
  };
  sesion.id = await guardar('sesiones', sesion);
  await escribirConfig('sesion_en_curso', sesion.id);
  return sesion;
}

// Al abrir la app: si había una sesión con descanso corriendo, vuelve a mostrar el reloj.
export async function reanudar() {
  const s = await sesionEnCurso();
  if (!s) return;
  if (!S || S.sesion.id !== s.id) S = { sesion: s, bloques: [] };
  arrancarReloj();
}

// ---------- historial por ejercicio ----------
async function historial(ejercicioId, calent, sesionId) {
  const filas = (await todosPorIndice('series', 'ejercicio_id', ejercicioId))
    .filter((s) => s.sesion_id !== sesionId && !!s.es_calentamiento === !!calent);
  if (!filas.length) return { ultima: null, mejor: null, sesiones: [] };
  // Sesiones anteriores de este ejercicio, la más reciente primero (para las reglas de progresión).
  const ids = [...new Set(filas.map((s) => s.sesion_id))].sort((a, b) => b - a);
  const sesiones = ids.slice(0, 8).map((id) => filas.filter((s) => s.sesion_id === id).sort((a, b) => a.num_serie - b.num_serie));
  const ses = await obtener('sesiones', ids[0]);
  const ultima = { fecha: ses?.fecha || '', series: sesiones[0] };
  const e1s = filas.map((s) => s.e1rm_kg).filter((x) => x > 0);
  return { ultima, mejor: e1s.length ? Math.max(...e1s) : null, sesiones };
}

const objetivo = (e, j) => (Array.isArray(e.reps_por_serie) ? `${e.reps_por_serie[j] ?? e.reps_por_serie.at(-1)}` : (e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`));
const repsBase = (e, j) => (Array.isArray(e.reps_por_serie) ? (e.reps_por_serie[j] ?? e.reps_por_serie.at(-1)) : e.reps_min);

async function cargar(sesion) {
  const catalogo = new Map((await todos('ejercicios')).map((e) => [e.id, e]));
  const guardadas = await todosPorIndice('series', 'sesion_id', sesion.id);
  await leerModoAviso();
  if (!UNIDADES.includes(sesion.unidad)) sesion.unidad = await leerConfig('unidad_peso', 'kg');
  const u = sesion.unidad;
  const bloques = [];
  const iaPend = await sugerenciasIAPendientes();
  // Disposición del día (Apple Salud): se toma una vez al abrir la sesión.
  if (sesion.disposicion === undefined) sesion.disposicion = await disposicionDeHoy();
  const opc = sesion.disposicion?.frenar ? { frenar: true, motivoFreno: sesion.disposicion.alertas.join(' y ') } : {};
  sesion.sugerencias = sesion.sugerencias || {};
  for (const [i, e] of sesion.plan.entries()) {
    const { ultima, mejor, sesiones } = await historial(e.ejercicio_id, e.calentamiento, sesion.id);
    const incKg = catalogo.get(e.ejercicio_id)?.incremento_kg || 2.5;
    // La sugerencia se calcula una vez al abrir la sesión y se conserva (no cambia mientras entrenas).
    if (!(i in sesion.sugerencias)) {
      const ia = e.calentamiento ? null : iaPend.find((s) => s.ejercicio_id === e.ejercicio_id);
      let sg = ia ? desdeIA(ia, e, u) : sugerir(e, sesiones, u, incKg, opc);
      // Semana de descarga: 10 % menos peso, redondeado al incremento del ejercicio (la IA tampoco sube esta semana).
      if (sesion.bloque?.descarga && sg && !e.calentamiento) {
        const paso = incEn(incKg, sg.unidad);
        sg = { ...sg, tipo: 'bajar', pesos: sg.pesos.map((p) => Math.max(0, Math.round((Math.round((p * 0.9) / paso) * paso) * 100) / 100)),
          motivo: 'Semana de descarga: 10 % menos peso y una serie menos. Técnica y recuperación.' };
      }
      sesion.sugerencias[i] = sg;
    }
    const sg = sesion.sugerencias[i];
    const sgPeso = (j) => (sg && sg.pesos[j] !== undefined ? convertir(sg.pesos[j], sg.unidad, u) : undefined);
    const sgReps = (j) => (sg && sg.reps[j] !== undefined ? sg.reps[j] : undefined);
    const mias = guardadas.filter((s) => s.orden_plan === i);
    const n = Math.max(e.series + (sesion.extras?.[i] || 0), ...mias.map((s) => s.num_serie), 1);
    const filas = [];
    for (let j = 0; j < n; j++) {
      const g = mias.find((s) => s.num_serie === j + 1);
      if (g) { filas.push({ id: g.id, serie: g, peso: pesoEn(g, u), reps: g.reps, rir: g.rir, hecha: true }); continue; }
      const b = sesion.borrador?.[`${i}-${j}`];
      const prev = ultima?.series[j] || ultima?.series.at(-1);
      const pesoAnt = filas[j - 1]?.peso;
      let pesoB = b?.peso;
      if (pesoB !== undefined && pesoB !== '' && b.unidad && b.unidad !== u && Number.isFinite(num(pesoB))) pesoB = convertir(num(pesoB), b.unidad, u);
      filas.push({
        id: null, hecha: false, auto: !b, // auto: precargada, todavía sin tocar
        peso: pesoB ?? sgPeso(j) ?? (prev ? pesoEn(prev, u) : undefined) ?? (pesoAnt !== undefined && pesoAnt !== '' ? pesoAnt : ''),
        reps: b?.reps ?? sgReps(j) ?? prev?.reps ?? repsBase(e, j),
        rir: e.calentamiento ? null : (b?.rir ?? 2),
      });
    }
    // Historial del ejercicio para verlo dentro de la sesión (últimas 5 veces).
    const hist = [];
    for (const ser of sesiones.slice(0, 5)) {
      const ses = await obtener('sesiones', ser[0].sesion_id);
      hist.push({ fecha: ses?.fecha || '', series: ser });
    }
    const c = catalogo.get(e.ejercicio_id) || {};
    bloques.push({ e, incKg, sg, inc: incEn(incKg, u), ultima, mejor, filas, editando: new Set(), hist, equipo: c.equipo || '', tipoEj: c.tipo || '' });
  }
  const [barra, aprox] = await Promise.all([leerConfig('barra', { kg: 20, lb: 45 }), leerConfig('calentamiento_auto', true)]);
  S = { sesion, bloques, catalogo: [...catalogo.values()].filter((x) => x.activo !== false), barra, aprox };
}

// ---------- discos por lado (v0.9.0) ----------
// Con barra se anota el peso TOTAL; esto dice qué poner en cada lado. Solo para ejercicios de equipo «barra».
const DISCOS = { lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25] };
function textoDiscos(peso, u) {
  const barra = Number(S?.barra?.[u] ?? (u === 'lb' ? 45 : 20));
  const p = num(peso);
  if (!(p > barra)) return p > 0 && p < barra ? `Menos que la barra (${barra} ${u})` : '';
  let lado = (p - barra) / 2;
  const usados = [];
  for (const d of DISCOS[u]) while (lado >= d - 0.001) { usados.push(d); lado -= d; }
  return `Por lado: ${usados.map(kg).join(' + ') || '—'}${lado > 0.01 ? ` (faltan ${kg(Math.round(lado * 100) / 100)})` : ''} · barra ${barra}`;
}

// ---------- calentamiento de aproximación (v0.9.0) ----------
// Para los básicos sin series: 50 % × 8, 70 % × 5, 85 % × 3 del peso de trabajo. No se registran ni cuentan en el volumen.
function textoAprox(b) {
  if (!S.aprox || b.tipoEj !== 'basico' || b.e.calentamiento || b.filas.some((f) => f.hecha)) return '';
  const p = num(b.filas[0]?.peso);
  if (!(p > 0)) return '';
  const r = (x) => kg(Math.max(0, Math.round(Math.round(x / b.inc) * b.inc * 100) / 100));
  return `🔥 Aproximación (no cuenta): ${r(p * 0.5)}×8 · ${r(p * 0.7)}×5 · ${r(p * 0.85)}×3 ${S.sesion.unidad}`;
}

// ---------- historial del ejercicio dentro de la sesión (v0.9.0) ----------
function htmlHist(b) {
  const u = S.sesion.unidad;
  if (!b.hist.length) return '<div class="hist"><span class="tenue">Sin sesiones anteriores de este ejercicio.</span></div>';
  return `<div class="hist">${b.hist.map((h) => {
    const f = h.fecha ? new Date(`${h.fecha}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    const rir = h.series.map((s) => (s.rir === null || s.rir === undefined ? '—' : s.rir)).join(',');
    return `<div class="hist-f"><span class="tenue">${ctx.esc(f)}</span> ${h.series.map((s) => `${kg(pesoEn(s, u))}×${s.reps}`).join(', ')} ${u} <small class="tenue">RIR ${rir}</small></div>`;
  }).join('')}</div>`;
}

// ---------- pre y post-entreno (v0.9.0) ----------
async function pintarDietaEntreno() {
  const nodo = document.getElementById('dieta-entreno');
  if (!nodo) return;
  let items = [];
  try { items = await itemsEntreno(); } catch (_) { items = []; }
  if (!items.length) { nodo.innerHTML = ''; return; }
  const { esc } = ctx;
  const fila = (x) => `<li><div class="ali-fila"><div><div class="ej-nombre">${esc(x.titulo)}</div>${x.detalle ? `<div class="ej-detalle">${esc(x.detalle)}</div>` : ''}</div>
      <div class="tomas"><button data-acc="ali" data-tipo="${x.tipo}" data-clave="${esc(String(x.clave))}" class="${x.hecha ? 'sel' : ''}" aria-label="Marcar ${esc(x.titulo)}">✓</button></div></div></li>`;
  const pre = items.filter((x) => x.momento === 'pre'), post = items.filter((x) => x.momento === 'post');
  nodo.innerHTML = `<div class="tarjeta"><h2>Pre y post-entreno</h2>
    ${pre.length ? `<h3>Antes</h3><ul class="lista">${pre.map(fila).join('')}</ul>` : ''}
    ${post.length ? `<h3>Después</h3><ul class="lista">${post.map(fila).join('')}</ul>` : ''}
    <p class="tenue">Se marca igual que en Dieta. Para «con cambios» o «no hecha», usa Dieta.</p></div>`;
}

// ---------- pantalla ----------
export async function pantallaSesion(sesion) {
  await cargar(sesion);
  await persistir(S.sesion); // guarda las sugerencias calculadas para que no cambien al reabrir
  const { vista, esc } = ctx;
  ctx.$('#titulo').textContent = 'Sesión';
  vista.innerHTML = `
    <div class="tarjeta">
      <div class="fila entre"><span class="tenue">Sesión ${sesion.posicion} de ${sesion.total_posiciones}</span><span class="tenue" id="cron">0:00</span></div>
      <div class="fila entre"><h2>${esc(sesion.etiqueta)}</h2><div class="unidades" id="unidades">${botonesUnidad()}</div></div>
      <div class="avance"><i id="avance-barra"></i></div>
      <p class="tenue" id="avance-texto"></p>
      ${sesion.disposicion?.frenar ? `<div class="sug mantener">🛌 Recuperación baja: ${esc(sesion.disposicion.alertas.join(', '))}. Hoy no se sugiere subir peso.</div>` : ''}
      ${sesion.bloque?.descarga ? `<div class="sug bajar">🔋 Semana de descarga (${sesion.bloque.semana} de ${sesion.bloque.de}): una serie menos por ejercicio y 10 % menos peso.</div>` : ''}
      <div class="fila entre" style="margin-top:8px"><span class="tenue">Aviso de descanso</span>
        <button class="btn sec peq" data-acc="modo-aviso" id="modo-aviso">${textoModoAviso()}</button></div>
      <div class="fila entre" style="margin-top:8px"><span class="tenue" id="salud-ses">${esc(textoSalud(sesion.disposicion))}</span>
        <button class="btn sec peq" id="leer-salud">Leer Salud</button></div>
      ${ctx.htmlPegarSalud || ''}
    </div>
    <div id="dieta-entreno"></div>
    ${ordenVista().map((i) => `<div id="ej-${i}"></div>`).join('')}
    <div id="cardio-ses"></div>
    <div class="tarjeta"><h2>Agregar al final</h2>
      <p class="tenue">Solo por hoy; la rutina no cambia. Abdomen y espalda baja entran con 4 × 15-20; otro ejercicio, con 3 × 8-12.</p>
      <div class="fila">${EXTRAS_FIN.map((x, k) => `<button class="btn sec peq" data-acc="agregar-fin" data-k="${k}">+ ${esc(x.boton)}</button>`).join('')}
        <button class="btn sec peq" data-acc="agregar-otro">+ Otro ejercicio</button></div>
      <div id="agregar-otro"></div>
      <h3>Cardio</h3>
      <div class="fila">${CARDIO.map((c, k) => `<button class="btn sec peq" data-acc="agregar-cardio" data-k="${k}">+ ${c}</button>`).join('')}</div>
    </div>
    <div class="tarjeta">
      <button class="btn ancho" id="terminar">Terminar sesión</button>
      <button class="btn sec peq" id="descartar" style="margin-top:10px">Descartar sesión</button>
    </div>`;
  S.bloques.forEach((_, i) => pintarBloque(i));
  pintarCardio();
  pintarAgregarOtro();
  pintarAvance();
  pintarDietaEntreno();

  vista.onclick = alTocar;
  vista.oninput = alEscribir;
  // Algunos iPhone solo avisan «change» al elegir en una lista desplegable.
  vista.onchange = (ev) => { if (ev.target.closest('[data-mover]')) alEscribir(ev); };
  ctx.$('#terminar').onclick = pantallaTerminar;
  ctx.$('#descartar').onclick = descartar;
  ctx.conectarSalud?.(alLeerSalud);
  mantenerPantalla();
  arrancarReloj();
}

// ---------- Apple Salud dentro de la sesión ----------
const textoSalud = (d) => (d
  ? `Salud de hoy: ${d.sueno ?? '—'} h sueño · VFC ${d.vfc ?? '—'} · FC ${d.fc ?? '—'}`
  : 'Sin datos de Salud de hoy.');

async function disposicionDeHoy() {
  try {
    const d = await disposicion();
    return d.sinDatos ? null : { alertas: d.alertas, frenar: d.frenar, sueno: d.sueno, vfc: d.vfc, fc: d.fc };
  } catch (_) { return null; }
}

// Se leyó Salud con la sesión ya abierta: actualiza la disposición y, si cambió entre «normal» y
// «recuperación baja», recalcula la sugerencia de los ejercicios que todavía no empiezas.
async function alLeerSalud() {
  const s = S?.sesion;
  if (!s) return;
  const antes = !!s.disposicion?.frenar;
  s.disposicion = await disposicionDeHoy();
  if (!!s.disposicion?.frenar !== antes) {
    for (const [i, b] of S.bloques.entries()) {
      if (b.sg?.origen === 'IA' || b.filas.some((f) => f.hecha)) continue;
      delete s.sugerencias[i];
    }
  }
  await persistir(s);
  await pantallaSesion(s);
}

// Tras restaurar un respaldo: suelta lo que hubiera en memoria y retoma la sesión abierta del respaldo, si la hay.
export async function reiniciarEstado() {
  cerrar();
  await reanudar();
}

const botonesUnidad = () => UNIDADES.map((x) => `<button data-u="${x}" class="${S.sesion.unidad === x ? 'sel' : ''}">${x}</button>`).join('');

// Cambia kg ⇄ lb en plena sesión: convierte lo que está por capturar y vuelve a mostrar lo ya hecho.
async function cambiarUnidad(nu) {
  const vieja = S.sesion.unidad;
  if (nu === vieja) return;
  for (const [i, b] of S.bloques.entries()) {
    b.inc = incEn(b.incKg, nu);
    for (const [j, f] of b.filas.entries()) {
      if (f.serie) { f.peso = pesoEn(f.serie, nu); continue; }
      if (f.peso !== '' && Number.isFinite(num(f.peso))) f.peso = convertir(num(f.peso), vieja, nu);
      if (S.sesion.borrador[`${i}-${j}`]) S.sesion.borrador[`${i}-${j}`] = { ...S.sesion.borrador[`${i}-${j}`], peso: f.peso, unidad: nu };
    }
  }
  S.sesion.unidad = nu;
  await persistir(S.sesion);
  await escribirConfig('unidad_peso', nu);
  ctx.$('#unidades').innerHTML = botonesUnidad();
  S.bloques.forEach((_, i) => pintarBloque(i));
}

function pintarAvance() {
  const ef = S.bloques.filter((b) => !b.e.calentamiento && !b.e.omitido);
  const total = ef.reduce((s, b) => s + b.filas.length, 0);
  const hechas = ef.reduce((s, b) => s + b.filas.filter((f) => f.hecha).length, 0);
  const barra = ctx.$('#avance-barra');
  if (barra) barra.style.width = `${total ? (100 * hechas) / total : 0}%`;
  const t = ctx.$('#avance-texto');
  if (t) t.textContent = `${hechas} de ${total} series efectivas`;
}

// Quitado solo por hoy: el ejercicio queda en el plan marcado (los números de orden no se mueven).
// Un agregado quitado ya no se muestra; uno de la rutina queda como tarjeta tenue para deshacer o reemplazar.
const MOTIVOS = ['Molestia', 'Máquina ocupada', 'Tiempo', 'Otro'];

function htmlCambio(i, nombre) {
  return `<div class="cambio">
        <label for="busca-${i}">Elige el que haces <b>en lugar de ${ctx.esc(nombre)}</b>, solo en esta sesión. La rutina no cambia.</label>
        <input type="search" id="busca-${i}" data-busca="${i}" placeholder="Buscar o escribir uno nuevo" autocomplete="off">
        <div class="cambio-lista" id="cambio-lista-${i}">${listaCambio(i, '')}</div>
        <button class="btn sec peq" data-acc="no-cambiar" data-i="${i}">Cancelar</button>
      </div>`;
}

function htmlOmitido(i) {
  const { esc } = ctx;
  const b = S.bloques[i];
  const e = b.e;
  if (e.agregado) return '';
  const m = e.omitido.motivo || '';
  return `
    <div class="tarjeta ej omitido">
      <div class="ej-nombre">⏭ ${esc(e.nombre)}</div>
      <div class="ej-detalle">Quitado solo por hoy${m ? ` · ${esc(m)}` : ''}. La rutina no cambia.</div>
      <div class="fila motivos" style="margin-top:6px"><span class="tenue">Motivo (opcional):</span>
        ${MOTIVOS.map((x) => `<button class="btn sec peq ${m === x ? 'sel' : ''}" data-acc="motivo" data-i="${i}" data-m="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <div class="fila" style="margin-top:6px">
        ${b.cambiando ? '' : `<button class="btn sec peq" data-acc="cambiar" data-i="${i}">Poner otro en su lugar</button>`}
        <button class="btn sec peq" data-acc="deshacer-quitar" data-i="${i}">Deshacer</button>
      </div>
      ${b.cambiando ? htmlCambio(i, e.nombre) : ''}
    </div>`;
}

// ---------- orden en pantalla (v0.9.5) ----------
// Solo cambia el orden en que se VEN los ejercicios en esta sesión (sesion.orden_vista). El plan y los números de
// orden de las series no se mueven, así que el registro, el reporte y la rutina quedan igual.
function ordenVista() {
  const n = S.sesion.plan.length;
  const guardado = (S.sesion.orden_vista || []).filter((i) => Number.isInteger(i) && i >= 0 && i < n);
  const unico = [...new Set(guardado)];
  for (let i = 0; i < n; i++) if (!unico.includes(i)) unico.push(i); // agregados nuevos, al final
  return unico;
}
const visible = (i) => !(S.sesion.plan[i]?.omitido && S.sesion.plan[i]?.agregado);

function htmlMover(i) {
  const { esc } = ctx;
  const orden = ordenVista().filter(visible);
  const pos = orden.indexOf(i);
  const otros = orden.filter((k) => k !== i);
  return `<div class="cambio mover">
      <div class="fila">
        <button class="btn sec peq" data-acc="subir" data-i="${i}" ${pos <= 0 ? 'disabled' : ''}>▲ Subir</button>
        <button class="btn sec peq" data-acc="bajar" data-i="${i}" ${pos >= orden.length - 1 ? 'disabled' : ''}>▼ Bajar</button>
        <button class="btn sec peq" data-acc="mover" data-i="${i}">Listo</button>
      </div>
      <label for="mover-${i}">Ponerlo justo después de</label>
      <select id="mover-${i}" data-mover="${i}"><option value="">Elige un ejercicio…</option>
        <option value="-1">(al principio)</option>
        ${otros.map((k) => `<option value="${k}">${esc(S.sesion.plan[k].nombre)}</option>`).join('')}</select>
      <p class="tenue">Solo cambia el orden en pantalla de esta sesión; la rutina no cambia.</p>
    </div>`;
}

// Mueve el ejercicio i: 'subir' / 'bajar' entre los visibles, o justo después de «despues» (-1 = al principio).
async function moverEjercicio(i, como, despues) {
  const s = S.sesion;
  const orden = ordenVista();
  const vis = orden.filter(visible);
  let nuevo;
  if (como === 'despues') {
    nuevo = orden.filter((k) => k !== i);
    const at = despues === -1 ? 0 : nuevo.indexOf(despues) + 1;
    nuevo.splice(at, 0, i);
  } else {
    const p = vis.indexOf(i);
    const q = como === 'subir' ? p - 1 : p + 1;
    if (q < 0 || q >= vis.length) return;
    const otro = vis[q];
    nuevo = orden.slice();
    const a = nuevo.indexOf(i), b = nuevo.indexOf(otro);
    [nuevo[a], nuevo[b]] = [nuevo[b], nuevo[a]];
  }
  s.orden_vista = nuevo;
  await persistir(s);
  // Reacomoda las tarjetas sin volver a dibujarlas (no se pierde lo que escribiste).
  const ref = document.getElementById('cardio-ses');
  for (const k of nuevo) { const nodo = document.getElementById(`ej-${k}`); if (nodo && ref) ref.before(nodo); }
  S.bloques.forEach((bq, k) => { if (bq.moviendo) pintarBloque(k); });
  document.getElementById(`ej-${i}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function pintarBloque(i) {
  const { esc } = ctx;
  const b = S.bloques[i];
  const e = b.e;
  if (e.omitido) {
    const nodo = document.getElementById(`ej-${i}`);
    if (nodo) nodo.innerHTML = htmlOmitido(i);
    return;
  }
  const sig = S.sesion.plan[i + 1];
  const ult = b.ultima
    ? `Última vez (${esc(b.ultima.fecha)}, ${S.sesion.unidad}): ${b.ultima.series.map((s) => `${kg(pesoEn(s, S.sesion.unidad))}×${s.reps}`).join(', ')}`
    : 'Primera vez: anota el peso con el que trabajes.';
  const hechas = b.filas.filter((f) => f.hecha).length;
  const sg = b.sg;
  const u = S.sesion.unidad;
  const ICONO = { subir: '⬆️', bajar: '⬇️', reps: '➕', mantener: '⏸️', ia: '🤖' };
  const sgHtml = sg ? `<div class="sug ${sg.tipo}">${ICONO[sg.tipo] || '💡'} <b>${sg.origen === 'IA' ? 'Sugerencia IA' : 'Hoy'}:</b> ${textoSug(sg, u)}
      <div class="sug-motivo">${esc(sg.motivo)}</div></div>` : '';
  const estHtml = sg?.estancado ? '<div class="sug bajar">⚠️ 3 sesiones sin mejorar. Prueba bajar 10 % y volver a subir, o pide a tu coach una variante.</div>' : '';
  const html = `
    <div class="tarjeta ej ${e.calentamiento ? 'calent' : ''} ${e.biserie ? 'biserie' : ''} ${hechas === b.filas.length ? 'completo' : ''}">
      <button class="ej-nombre ej-boton" data-acc="hist" data-i="${i}" aria-expanded="${b.verHist ? 'true' : 'false'}">${esc(e.nombre)} <span class="tenue">${b.verHist ? '▴' : '▾'}</span></button>
      ${b.verHist ? htmlHist(b) : ''}
      <div class="ej-detalle">${textoEsquema(e)}${e.series_rutina ? ` <span class="tenue">(rutina: ${e.series_rutina})</span>` : ''}${e.unilateral === true ? ' · por lado' : ''} · descanso ${e.descanso_seg >= 120 ? '2 min' : `${e.descanso_seg || 90} s`}${e.biserie ? ` · biserie ${esc(e.biserie)}` : ''}</div>
      ${e.sustituye ? `<div class="ej-detalle">🔁 Solo por hoy, en lugar de <b>${esc(e.sustituye.nombre)}</b></div>` : ''}
      ${e.agregado ? '<div class="ej-detalle">➕ Agregado solo por hoy</div>' : ''}
      ${e.notas ? `<div class="ej-detalle">📝 ${esc(e.notas)}</div>` : ''}
      ${e.alternativa ? `<div class="ej-detalle">↔ ${esc(e.alternativa)}</div>` : ''}
      <div class="ej-detalle ultima">${ult}</div>
      ${sgHtml}${estHtml}
      ${textoAprox(b) ? `<div class="ej-detalle aprox">${textoAprox(b)}</div>` : ''}
      ${b.filas.map((f, j) => filaHtml(i, j, f)).join('')}
      <div class="fila" style="margin-top:6px">
        <button class="btn sec peq" data-acc="mover" data-i="${i}">⇅ Mover</button>
        <button class="btn sec peq" data-acc="extra" data-i="${i}">+ serie</button>
        ${b.filas.length > 1 && !b.filas.at(-1).hecha ? `<button class="btn sec peq" data-acc="menos" data-i="${i}">− serie</button>` : ''}
        ${hechas === 0 && !b.cambiando ? `<button class="btn sec peq" data-acc="cambiar" data-i="${i}">Cambiar por hoy</button>` : ''}
        ${hechas === 0 && e.sustituye && !b.cambiando ? `<button class="btn sec peq" data-acc="original" data-i="${i}">Volver al original</button>` : ''}
        ${hechas === 0 && !b.cambiando ? `<button class="btn sec peq" data-acc="quitar" data-i="${i}">${e.agregado ? 'Quitar' : 'Quitar hoy'}</button>` : ''}
        ${e.biserie && sig?.biserie === e.biserie ? `<span class="tenue">Sin descanso: sigue con ${esc(sig.nombre)}</span>` : ''}
      </div>
      ${b.moviendo ? htmlMover(i) : ''}
      ${b.cambiando ? htmlCambio(i, e.nombre) : ''}
    </div>`;
  const nodo = document.getElementById(`ej-${i}`);
  if (nodo) nodo.innerHTML = html;
}

// ---------- agregar abdomen o espalda baja al final, solo por hoy ----------
// Cada botón usa un ejercicio del catálogo (si no existe, lo crea) y lo añade al plan de ESTA sesión.
const EXTRAS_FIN = [
  { boton: 'Crunch', nombre: 'Crunch', grupo: 'abdomen' },
  { boton: 'Abdominales', nombre: 'Abdominales', grupo: 'abdomen' },
  { boton: 'Elevación de piernas', nombre: 'Elevación de piernas en máquina o banco', grupo: 'abdomen' },
  { boton: 'Espalda baja', nombre: 'Hiperextensión en máquina', grupo: 'espalda baja' },
];
const CARDIO = ['Escaladora', 'Caminadora', 'Elíptica'];

async function agregarAlFinal(k) {
  const x = EXTRAS_FIN[k];
  if (!x) return;
  const norm = normalizar(x.nombre);
  let ej = await porIndice('ejercicios', 'nombre_norm', norm);
  if (!ej) {
    ej = { nombre: x.nombre, nombre_norm: norm, grupo: x.grupo, equipo: 'corporal', tipo: 'accesorio', incremento_kg: 2.5,
      activo: true, origen: 'sesion', creado_at: new Date().toISOString() };
    ej.id = await guardar('ejercicios', ej);
  }
  return agregarEjercicio(ej, { series: 4, reps_min: 15, reps_max: 20, descanso_seg: 60 });
}

// Cualquier ejercicio del catálogo, al final de la sesión, con 3 × 8-12 (los básicos descansan 2 min).
async function agregarEjercicio(ej, esquema) {
  const s = S.sesion;
  if (s.plan.some((p) => p.ejercicio_id === ej.id && !p.calentamiento && !p.omitido)) return ctx.aviso(`${ej.nombre} ya está en esta sesión.`, 'error');
  const esq = esquema || { series: 3, reps_min: 8, reps_max: 12, descanso_seg: ej.tipo === 'basico' ? 120 : 90 };
  // Copia nueva del plan: el de la rutina guardada no se toca.
  s.plan = [...s.plan, { orden: s.plan.length + 1, nombre: ej.nombre, grupo: ej.grupo || 'otro', ...esq, ejercicio_id: ej.id, agregado: true }];
  S.agregando = false;
  await persistir(s);
  await pantallaSesion(s);
  document.getElementById(`ej-${s.plan.length - 1}`)?.scrollIntoView({ block: 'center' });
  ctx.aviso(`Agregado solo por hoy: ${ej.nombre}.`);
}

// ---------- cardio dentro de la sesión ----------
// Se guarda en sesion.cardio = [{ tipo, min, inicio_at? }]. Los minutos se escriben a mano o salen del cronómetro.
function pintarCardio() {
  const nodo = document.getElementById('cardio-ses');
  if (!nodo || !S?.sesion) return;
  const lista = S.sesion.cardio || [];
  nodo.innerHTML = lista.map((c, k) => `
    <div class="tarjeta ej ${c.min > 0 && !c.inicio_at ? 'completo' : ''}" id="cardio-${k}">
      <div class="ej-nombre">🏃 ${ctx.esc(c.tipo)}</div>
      <div class="ej-detalle">Cardio · agregado solo por hoy</div>
      ${c.inicio_at
    ? `<div class="desc-t" id="cardio-t-${k}" style="margin:8px 0">${mmss((Date.now() - c.inicio_at) / 1000)}</div>
         <button class="btn" data-acc="cardio-parar" data-k="${k}">■ Terminar ${ctx.esc(c.tipo.toLowerCase())}</button>`
    : `<div class="fila" style="flex-wrap:nowrap;margin-top:8px">
           <input type="number" inputmode="numeric" min="0" max="300" step="1" data-cardio="${k}" value="${c.min || ''}" placeholder="Minutos" aria-label="Minutos de ${ctx.esc(c.tipo)}">
           <span class="tenue" style="flex:none">min</span>
         </div>
         <div class="fila" style="margin-top:8px">
           <button class="btn sec peq" data-acc="cardio-crono" data-k="${k}">▶ Usar cronómetro</button>
           <button class="btn sec peq" data-acc="cardio-quitar" data-k="${k}">Quitar</button>
         </div>`}
    </div>`).join('');
}

async function accionCardio(acc, k) {
  const s = S.sesion;
  s.cardio = s.cardio || [];
  if (acc === 'agregar-cardio') {
    const tipo = CARDIO[k];
    if (!tipo) return;
    const ya = s.cardio.findIndex((c) => c.tipo === tipo);
    if (ya >= 0) { document.getElementById(`cardio-${ya}`)?.scrollIntoView({ block: 'center' }); return ctx.aviso(`${tipo} ya está en esta sesión.`, 'error'); }
    s.cardio.push({ tipo, min: null });
    await persistir(s);
    pintarCardio();
    document.getElementById(`cardio-${s.cardio.length - 1}`)?.scrollIntoView({ block: 'center' });
    return;
  }
  const c = s.cardio[k];
  if (!c) return;
  if (acc === 'cardio-crono') { c.inicio_at = Date.now(); arrancarReloj(); }
  if (acc === 'cardio-parar') { c.min = Math.max(1, Math.round((Date.now() - c.inicio_at) / 60000)); delete c.inicio_at; ctx.aviso(`${c.tipo}: ${c.min} min.`); }
  if (acc === 'cardio-quitar') s.cardio.splice(k, 1);
  await persistir(s);
  pintarCardio();
}

// Quitar solo por hoy (sin series registradas). El último agregado se elimina del plan; los demás quedan marcados
// como «omitido» para que no se muevan los números de orden de las series ya guardadas.
async function quitar(i) {
  const s = S.sesion;
  const e = s.plan[i];
  if (!e || S.bloques[i].filas.some((f) => f.hecha)) return ctx.aviso('Ya registraste series de este ejercicio.', 'error');
  limpiarBloque(i);
  if (s.extras) delete s.extras[i];
  if (e.agregado && i === s.plan.length - 1) s.plan = s.plan.slice(0, -1);
  else if (e.sustituye) {
    // v0.9.4: si lo habías cambiado por otro, se quita el ORIGINAL (así el reporte dice qué ejercicio de la rutina no se hizo).
    const { sustituye: o, ...resto } = e;
    s.plan[i] = { ...resto, nombre: o.nombre, ejercicio_id: o.ejercicio_id, grupo: o.grupo, ...(o.notas ? { notas: o.notas } : {}),
      ...(o.alternativa ? { alternativa: o.alternativa } : {}), omitido: { motivo: '' } };
  } else s.plan[i] = { ...e, omitido: { motivo: '' } };
  if (S.bloques[i]) S.bloques[i].cambiando = false;
  await persistir(s);
  await pantallaSesion(s);
  if (!e.agregado) ctx.aviso(`Quitado solo por hoy: ${e.nombre}. Puedes poner otro en su lugar.`);
}

async function deshacerQuitar(i) {
  const s = S.sesion;
  const { omitido, ...resto } = s.plan[i];
  s.plan[i] = resto;
  await persistir(s);
  await pantallaSesion(s);
}

async function ponerMotivo(i, m) {
  const e = S.sesion.plan[i];
  if (!e?.omitido) return;
  e.omitido = { motivo: e.omitido.motivo === m ? '' : m };
  await persistir(S.sesion);
  pintarBloque(i);
}

// ---------- cambiar o agregar un ejercicio solo por hoy ----------
// Sin texto: primero los del mismo grupo, luego los de su misma área (pierna, pecho…) y después los de las demás
// áreas que se trabajan ese día. Al escribir, busca en todo el catálogo.
function areasDelDia() {
  const set = new Set();
  for (const p of S.sesion.plan) {
    if (p.calentamiento || p.agregado) continue;
    const g = (p.sustituye?.grupo) || S.catalogo.find((x) => x.id === p.ejercicio_id)?.grupo || p.grupo;
    for (const a of areasDe(g)) set.add(a);
  }
  return set;
}

function opciones(texto, grupo, excluir) {
  const q = normalizar(texto);
  const propias = areasDe(grupo);
  const dia = areasDelDia();
  const peso = (x) => {
    if (grupo && x.grupo === grupo) return 0;
    const a = areasDe(x.grupo);
    if (a.some((z) => propias.includes(z))) return 1;
    if (a.some((z) => dia.has(z))) return 2;
    return 3;
  };
  let lista = S.catalogo.filter((x) => x.id !== excluir && (q ? x.nombre_norm.includes(q) : peso(x) < 3 || !dia.size));
  lista = lista.sort((a, b) => peso(a) - peso(b) || String(a.grupo).localeCompare(String(b.grupo)) || a.nombre.localeCompare(b.nombre));
  return lista.slice(0, q ? 20 : 60);
}

function htmlOpciones(lista, acc, i, texto, grupoNuevo) {
  const { esc } = ctx;
  const enSesion = new Set(S.sesion.plan.filter((p) => !p.omitido).map((p) => p.ejercicio_id));
  const botones = lista.map((x) => `<button data-acc="${acc}" data-i="${i}" data-ej="${x.id}">${esc(x.nombre)}<small>${esc(x.grupo)} · ${esc(x.equipo || '')}${enSesion.has(x.id) ? ' · ya está en esta sesión' : ''}</small></button>`).join('');
  const limpio = texto.trim();
  const q = normalizar(texto);
  const existe = q && S.catalogo.some((x) => x.nombre_norm === q);
  const nuevo = limpio.length >= 3 && !existe
    ? `<button data-acc="${acc === 'elegir' ? 'crear' : 'agregar-crear'}" data-i="${i}">➕ Agregar «${esc(limpio)}» como ejercicio nuevo<small>${esc(grupoNuevo || 'otro')} · queda en el catálogo</small></button>` : '';
  return botones + nuevo || '<span class="tenue">Sin resultados. Escribe el nombre para agregarlo.</span>';
}

function listaCambio(i, texto) {
  const e = S.bloques[i].e;
  const grupo = S.catalogo.find((x) => x.id === e.ejercicio_id)?.grupo || e.grupo || '';
  return htmlOpciones(opciones(texto, grupo, e.ejercicio_id), 'elegir', i, texto, grupo);
}

function pintarAgregarOtro() {
  const nodo = document.getElementById('agregar-otro');
  if (!nodo) return;
  nodo.innerHTML = S.agregando ? `<div class="cambio">
      <label for="busca-add">Elige el ejercicio que agregas al final, solo por hoy. Primero salen los del área de este día.</label>
      <input type="search" id="busca-add" data-busca="add" placeholder="Buscar o escribir uno nuevo" autocomplete="off">
      <div class="cambio-lista" id="cambio-lista-add">${htmlOpciones(opciones('', '', null), 'agregar-elegir', '', '', 'otro')}</div>
      <button class="btn sec peq" data-acc="agregar-otro">Cancelar</button>
    </div>` : '';
}

// v0.9.4: la lista se acomoda mientras escribes y un toque podía crear «Remo» a medio escribir. Ahora se confirma.
const confirmarNuevo = (nombre) => ctx.confirmar(`¿Crear «${nombre}» como ejercicio NUEVO en el catálogo? Si es uno que ya existe, toca Cancelar y elígelo de la lista.`, 'Crear');

async function crearEjercicio(nombre, base) {
  const norm = normalizar(nombre);
  let ej = await porIndice('ejercicios', 'nombre_norm', norm);
  if (!ej) {
    ej = { nombre, nombre_norm: norm, grupo: base?.grupo || 'otro', equipo: 'otro', tipo: 'accesorio',
      incremento_kg: base?.incremento_kg || 2.5, activo: true, origen: 'sesion', creado_at: new Date().toISOString() };
    ej.id = await guardar('ejercicios', ej);
    S.catalogo.push(ej);
  }
  return ej;
}

async function sustituir(i, ej) {
  const s = S.sesion;
  const e = s.plan[i];
  // Se conserva el esquema (series, reps, descanso); cambian el ejercicio y sus notas, que eran del original.
  // Si estaba quitado, deja de estarlo: el nuevo ocupa su lugar.
  const { notas, alternativa, sustituye, omitido, ...resto } = e;
  s.plan[i] = { ...resto, nombre: ej.nombre, ejercicio_id: ej.id, grupo: ej.grupo || e.grupo,
    sustituye: sustituye || { ejercicio_id: e.ejercicio_id, nombre: e.nombre, grupo: e.grupo, notas, alternativa } };
  limpiarBloque(i);
  await persistir(s);
  await pantallaSesion(s);
  ctx.aviso(`Hoy haces ${ej.nombre} en lugar de ${(sustituye || e).nombre}.`);
}

async function volverAlOriginal(i) {
  const s = S.sesion;
  const { sustituye: o, ...resto } = s.plan[i];
  if (!o) return;
  const p = { ...resto, nombre: o.nombre, ejercicio_id: o.ejercicio_id, grupo: o.grupo };
  if (o.notas) p.notas = o.notas;
  if (o.alternativa) p.alternativa = o.alternativa;
  s.plan[i] = p;
  limpiarBloque(i);
  await persistir(s);
  await pantallaSesion(s);
}

// La sugerencia y lo escrito eran del ejercicio anterior: se recalculan con el nuevo.
function limpiarBloque(i) {
  const s = S.sesion;
  delete s.sugerencias[i];
  for (const k of Object.keys(s.borrador)) if (k.startsWith(`${i}-`)) delete s.borrador[k];
}

async function crearYSustituir(i, nombre) {
  if (nombre.length < 3) return;
  const actual = S.catalogo.find((x) => x.id === S.bloques[i].e.ejercicio_id);
  await sustituir(i, await crearEjercicio(nombre, actual));
}

function textoSug(sg, u) {
  const p = sg.pesos.map((x) => kg(convertir(x, sg.unidad, u)));
  return p.every((x) => x === p[0])
    ? `${p[0]} ${u} × ${sg.reps.join('-')}`
    : `${p.map((x, j) => `${x}×${sg.reps[j]}`).join(', ')} ${u}`;
}

function filaHtml(i, j, f) {
  const b = S.bloques[i];
  if (f.hecha && !b.editando.has(j)) {
    return `<div class="serie hecha"><span class="s-n">S${j + 1}</span>
      <span>✓ <b>${kg(Number(f.peso))} ${S.sesion.unidad} × ${f.reps}</b>${f.rir !== null && f.rir !== undefined ? ` · RIR ${f.rir}` : ''}</span>
      <button class="btn sec peq" data-acc="editar" data-i="${i}" data-j="${j}">Editar</button></div>`;
  }
  const rir = b.e.calentamiento ? '<span class="tenue">calentamiento</span>' : `<div class="rir"><span class="tenue">RIR</span>${[0, 1, 2, 3, 4].map((r) => `<button class="${f.rir === r ? 'sel' : ''}" data-rir="${r}" data-i="${i}" data-j="${j}">${r}</button>`).join('')}</div>`;
  return `<div class="serie" data-i="${i}" data-j="${j}">
    <div class="s-cab"><span class="s-n">S${j + 1}</span><span class="tenue">objetivo ${objetivo(b.e, j)}</span></div>
    <div class="pasos">
      <div class="paso"><button data-acc="peso-" data-i="${i}" data-j="${j}">−</button><input data-campo="peso" data-i="${i}" data-j="${j}" inputmode="decimal" value="${f.peso}" aria-label="Peso"><button data-acc="peso+" data-i="${i}" data-j="${j}">+</button><span class="u">${S.sesion.unidad}</span></div>
      <div class="paso"><button data-acc="reps-" data-i="${i}" data-j="${j}">−</button><input data-campo="reps" data-i="${i}" data-j="${j}" inputmode="numeric" value="${f.reps}" aria-label="Repeticiones"><button data-acc="reps+" data-i="${i}" data-j="${j}">+</button><span class="u">reps</span></div>
    </div>
    ${b.equipo === 'barra' ? `<div class="discos tenue" id="discos-${i}-${j}">${textoDiscos(f.peso, S.sesion.unidad)}</div>` : ''}
    <div class="fila entre" style="margin-top:6px">${rir}<button class="btn listo" data-acc="hecha" data-i="${i}" data-j="${j}">✓</button></div>
    ${f.hecha && j === ultimaHecha(b) ? `<button class="btn sec peq" data-acc="borrar-serie" data-i="${i}" data-j="${j}" style="margin-top:6px">Borrar serie</button>` : ''}
  </div>`;
}

// v0.9.1: solo se puede borrar la última serie registrada (así no quedan huecos en la numeración).
const ultimaHecha = (b) => b.filas.reduce((m, f, k) => (f.hecha ? k : m), -1);

async function borrarSerie(i, j) {
  const b = S.bloques[i];
  const f = b.filas[j];
  if (!f?.hecha || j !== ultimaHecha(b)) return;
  if (!(await ctx.confirmar(`¿Borrar la serie ${j + 1} de ${b.e.nombre} (${kg(Number(f.peso))} ${S.sesion.unidad} × ${f.reps})? No se puede deshacer.`, 'Borrar'))) return;
  await borrar('series', f.id);
  Object.assign(f, { id: null, serie: null, hecha: false, auto: false });
  b.editando.delete(j);
  S.sesion.borrador[`${i}-${j}`] = { peso: f.peso, reps: f.reps, rir: f.rir, unidad: S.sesion.unidad };
  await persistir(S.sesion);
  pintarBloque(i);
  pintarAvance();
  ctx.aviso('Serie borrada. Si no la vas a repetir, toca «− serie».');
}

// v0.9.1: quita la última serie si no está registrada (mínimo 1). Se guarda como extras negativo: el reporte la cuenta como «quitada».
async function quitarSerie(i) {
  const b = S.bloques[i];
  const ult = b.filas.at(-1);
  if (b.filas.length <= 1) return ctx.aviso('El ejercicio necesita al menos una serie. Si no lo hiciste, usa «Quitar hoy».', 'error');
  if (ult.hecha) return ctx.aviso('La última serie ya está registrada. Para quitarla, tócala en Editar → Borrar serie.', 'error');
  const j = b.filas.length - 1;
  b.filas.pop();
  b.editando.delete(j);
  delete S.sesion.borrador[`${i}-${j}`];
  S.sesion.extras[i] = (S.sesion.extras[i] || 0) - 1;
  await persistir(S.sesion);
  pintarBloque(i);
  pintarAvance();
}

// ---------- interacción ----------
function guardarBorrador(i, j) {
  const f = S.bloques[i].filas[j];
  f.auto = false;
  S.sesion.borrador[`${i}-${j}`] = { peso: f.peso, reps: f.reps, rir: f.rir, unidad: S.sesion.unidad };
  clearTimeout(tGuardar);
  const s = S.sesion;
  tGuardar = setTimeout(() => { if (S?.sesion === s) persistir(s).catch(() => {}); }, 400);
}

function alEscribir(ev) {
  const mov = ev.target.closest('[data-mover]');
  if (mov) {
    if (mov.value === '') return;
    const i = Number(mov.dataset.mover);
    S.bloques[i].moviendo = false;
    pintarBloque(i);
    moverEjercicio(i, 'despues', Number(mov.value)).catch((e) => ctx.aviso(`Error: ${e.message}`, 'error'));
    return;
  }
  const busca = ev.target.closest('[data-busca]');
  if (busca) {
    // Solo se repinta la lista, para no perder el teclado ni el cursor.
    if (busca.dataset.busca === 'add') {
      const lista = document.getElementById('cambio-lista-add');
      if (lista) lista.innerHTML = htmlOpciones(opciones(busca.value, '', null), 'agregar-elegir', '', busca.value, 'otro');
      return;
    }
    const i = Number(busca.dataset.busca);
    const lista = document.getElementById(`cambio-lista-${i}`);
    if (lista) lista.innerHTML = listaCambio(i, busca.value);
    return;
  }
  const car = ev.target.closest('[data-cardio]');
  if (car) {
    const c = S.sesion.cardio?.[Number(car.dataset.cardio)];
    if (!c) return;
    const m = Math.round(num(car.value));
    c.min = m > 0 && m <= 300 ? m : null;
    car.closest('.tarjeta')?.classList.toggle('completo', !!c.min);
    clearTimeout(tGuardar);
    tGuardar = setTimeout(() => persistir(S?.sesion).catch(() => {}), 400);
    return;
  }
  const el = ev.target.closest('[data-campo]');
  if (!el) return;
  const i = Number(el.dataset.i), j = Number(el.dataset.j);
  S.bloques[i].filas[j][el.dataset.campo] = el.value;
  guardarBorrador(i, j);
  const dsc = el.dataset.campo === 'peso' && document.getElementById(`discos-${i}-${j}`);
  if (dsc) dsc.textContent = textoDiscos(el.value, S.sesion.unidad);
}

async function alTocar(ev) {
  const el = ev.target.closest('[data-acc],[data-rir],[data-u]');
  if (!el) return;
  desbloquearAudio();
  const i = Number(el.dataset.i), j = Number(el.dataset.j);
  const b = S.bloques[i];
  try {
    if (el.dataset.u) return cambiarUnidad(el.dataset.u);
    if (el.dataset.rir !== undefined) {
      b.filas[j].rir = Number(el.dataset.rir);
      guardarBorrador(i, j);
      return pintarBloque(i);
    }
    const acc = el.dataset.acc;
    if (acc === 'modo-aviso') {
      await guardarModoAviso(modoAviso === 'fuerte' ? 'normal' : 'fuerte');
      desbloquearAudio(); // con el modo nuevo: en «fuerte» estrena la pista dentro de este mismo toque
      const s = S.sesion;
      // Si hay un descanso corriendo, el cambio aplica de inmediato.
      const falta = s.descanso_inicio_at ? s.descanso_objetivo_seg - (Date.now() - s.descanso_inicio_at) / 1000 : 0;
      if (falta > 0.5) programarPista(falta);
      el.textContent = textoModoAviso();
      return ctx.aviso(modoAviso === 'fuerte'
        ? 'Aviso fuerte: suena en silencio y con la pantalla bloqueada, pero pausa tu música.'
        : 'Aviso normal: no interrumpe tu música; no suena en silencio ni bloqueado.');
    }
    if (acc === 'agregar-fin') return agregarAlFinal(Number(el.dataset.k));
    if (acc === 'agregar-cardio' || acc?.startsWith('cardio-')) return accionCardio(acc, Number(el.dataset.k));
    if (acc === 'hist') { b.verHist = !b.verHist; return pintarBloque(i); }
    if (acc === 'mover') { b.moviendo = !b.moviendo; return pintarBloque(i); }
    if (acc === 'subir' || acc === 'bajar') return moverEjercicio(i, acc);
    if (acc === 'ali') {
      const clave = el.dataset.tipo === 'comida' ? Number(el.dataset.clave) : el.dataset.clave;
      await alternarItemEntreno(el.dataset.tipo, clave);
      return pintarDietaEntreno();
    }
    if (acc === 'quitar') return quitar(i);
    if (acc === 'deshacer-quitar') return deshacerQuitar(i);
    if (acc === 'motivo') return ponerMotivo(i, el.dataset.m);
    if (acc === 'agregar-otro') {
      S.agregando = !S.agregando;
      pintarAgregarOtro();
      if (S.agregando) document.getElementById('agregar-otro')?.scrollIntoView({ block: 'start' });
      return;
    }
    if (acc === 'agregar-elegir') {
      const ej = S.catalogo.find((x) => x.id === Number(el.dataset.ej));
      return ej ? agregarEjercicio(ej) : undefined;
    }
    if (acc === 'agregar-crear') {
      const nombre = document.getElementById('busca-add')?.value.trim() || '';
      if (nombre.length < 3 || !(await confirmarNuevo(nombre))) return undefined;
      return agregarEjercicio(await crearEjercicio(nombre, null));
    }
    if (acc === 'cambiar' || acc === 'no-cambiar') { b.cambiando = acc === 'cambiar'; return pintarBloque(i); }
    if (acc === 'original') return volverAlOriginal(i);
    if (acc === 'elegir' || acc === 'crear') {
      if (b.filas.some((x) => x.hecha)) return ctx.aviso('Ya registraste series de este ejercicio.', 'error');
      if (acc === 'crear') {
        const nombre = document.getElementById(`busca-${i}`)?.value.trim() || '';
        if (nombre.length < 3 || !(await confirmarNuevo(nombre))) return undefined;
        return crearYSustituir(i, nombre);
      }
      const ej = S.catalogo.find((x) => x.id === Number(el.dataset.ej));
      return ej ? sustituir(i, ej) : undefined;
    }
    const f = b.filas[j];
    if (acc === 'peso+' || acc === 'peso-') {
      const p = num(f.peso) || 0;
      f.peso = Math.max(0, Math.round((p + (acc === 'peso+' ? b.inc : -b.inc)) * 100) / 100);
      guardarBorrador(i, j);
      return pintarBloque(i);
    }
    if (acc === 'reps+' || acc === 'reps-') {
      f.reps = Math.max(0, (parseInt(f.reps, 10) || 0) + (acc === 'reps+' ? 1 : -1));
      guardarBorrador(i, j);
      return pintarBloque(i);
    }
    if (acc === 'editar') { b.editando.add(j); return pintarBloque(i); }
    if (acc === 'extra') {
      S.sesion.extras[i] = (S.sesion.extras[i] || 0) + 1;
      const ant = b.filas.at(-1);
      b.filas.push({ id: null, hecha: false, auto: true, peso: ant?.peso ?? '', reps: ant?.reps ?? repsBase(b.e, b.filas.length), rir: b.e.calentamiento ? null : 2 });
      await persistir(S.sesion);
      return pintarBloque(i);
    }
    if (acc === 'menos') return quitarSerie(i);
    if (acc === 'borrar-serie') return borrarSerie(i, j);
    if (acc === 'hecha') return completar(i, j);
  } catch (e) {
    ctx.aviso(`Error: ${e.message}`, 'error');
    registrarError('sesion', e.message, e.stack);
  }
}

async function completar(i, j) {
  const b = S.bloques[i];
  const e = b.e;
  const f = b.filas[j];
  const peso = num(f.peso);
  const reps = parseInt(f.reps, 10);
  if (!(peso >= 0) || String(f.peso).trim() === '') return ctx.aviso('Escribe el peso (0 si es con tu peso corporal).', 'error');
  if (!(reps > 0)) return ctx.aviso('Escribe las repeticiones.', 'error');

  const nueva = !f.id;
  const u = S.sesion.unidad;
  const pesoKg = aKg(peso, u);
  const fila = {
    sesion_id: S.sesion.id, ejercicio_id: e.ejercicio_id, orden_plan: i, num_serie: j + 1,
    es_calentamiento: !!e.calentamiento, peso_kg: pesoKg, peso_ingresado: peso, unidad: u, reps,
    rir: e.calentamiento ? null : f.rir, e1rm_kg: e.calentamiento ? null : e1rm(pesoKg, reps),
    completada_at: new Date().toISOString(),
  };
  if (f.id) fila.id = f.id;
  f.id = await guardar('series', fila);
  fila.id = f.id;
  Object.assign(f, { serie: fila, peso, reps, hecha: true });
  b.editando.delete(j);
  delete S.sesion.borrador[`${i}-${j}`];

  // Las series siguientes que no has tocado (vacías o precargadas) toman el peso que acabas de usar.
  for (const sf of b.filas.slice(j + 1)) {
    if (!sf.hecha && (sf.auto || sf.peso === '' || sf.peso === undefined)) sf.peso = peso;
  }

  if (fila.e1rm_kg && b.mejor && fila.e1rm_kg > b.mejor) {
    ctx.aviso(`🏆 Récord en ${e.nombre}: máximo estimado ${kg(deKg(fila.e1rm_kg, u))} ${u} (antes ${kg(deKg(b.mejor, u))}).`);
    b.mejor = fila.e1rm_kg;
  }

  if (nueva) {
    const sig = S.sesion.plan[i + 1];
    if (e.biserie && sig?.biserie === e.biserie) {
      ctx.aviso(`Biserie: sigue con ${sig.nombre}.`);
      await persistir(S.sesion);
    } else {
      await iniciarDescanso(e.descanso_seg || 90, e.ejercicio_id);
    }
  } else {
    await persistir(S.sesion);
  }
  pintarBloque(i);
  pintarAvance();
}

// ---------- temporizador de descanso ----------
// Se guarda la HORA de inicio, no un contador: si iOS congela la app, al volver el tiempo es exacto.
async function iniciarDescanso(seg, ejercicioId) {
  Object.assign(S.sesion, { descanso_inicio_at: Date.now(), descanso_objetivo_seg: seg, descanso_ejercicio_id: ejercicioId, descanso_avisado: false });
  programarPista(seg); // sin esperar: el reloj no depende del sonido
  await persistir(S.sesion);
  arrancarReloj();
  actualizar();
}

async function terminarDescanso() {
  pararPista();
  Object.assign(S.sesion, { descanso_inicio_at: null, descanso_objetivo_seg: null, descanso_ejercicio_id: null, descanso_avisado: false });
  await persistir(S.sesion);
  actualizar();
}

function barra() {
  let el = document.getElementById('descanso');
  if (!el) {
    el = document.createElement('div');
    el.id = 'descanso';
    el.className = 'descanso oculto';
    el.innerHTML = `<div class="fila entre"><div><div class="tenue" id="desc-etq">Descanso</div><div class="desc-t" id="desc-t">0:00</div></div>
      <div class="fila"><button class="btn sec peq" data-d="-15">−15 s</button><button class="btn sec peq" data-d="15">+15 s</button><button class="btn peq" data-d="fin">Saltar</button></div></div>
      <div class="desc-barra"><i id="desc-barra"></i></div>`;
    document.body.appendChild(el);
    el.onclick = async (ev) => {
      const d = ev.target.closest('[data-d]')?.dataset.d;
      if (!d || !S?.sesion) return;
      desbloquearAudio();
      if (d === 'fin') return terminarDescanso();
      S.sesion.descanso_objetivo_seg = Math.max(0, S.sesion.descanso_objetivo_seg + Number(d));
      if (Number(d) > 0) S.sesion.descanso_avisado = false;
      // Cambió la duración: la pista se vuelve a armar con lo que falta.
      const falta = S.sesion.descanso_objetivo_seg - (Date.now() - S.sesion.descanso_inicio_at) / 1000;
      if (falta > 0.5) programarPista(falta); else if (!S.sesion.descanso_avisado) pararPista();
      await persistir(S.sesion);
      actualizar();
    };
  }
  return el;
}

function arrancarReloj() {
  if (!tick) tick = setInterval(actualizar, 250);
}

function pararReloj() {
  clearInterval(tick);
  tick = null;
  document.getElementById('descanso')?.classList.add('oculto');
  document.body.classList.remove('con-descanso');
}

function actualizar() {
  if (!S?.sesion) return;
  const s = S.sesion;
  const cron = document.getElementById('cron');
  if (cron) cron.textContent = mmss((Date.now() - new Date(s.inicio_at).getTime()) / 1000);
  (s.cardio || []).forEach((c, k) => {
    const t = c.inicio_at && document.getElementById(`cardio-t-${k}`);
    if (t) t.textContent = mmss((Date.now() - c.inicio_at) / 1000);
  });

  const el = barra();
  if (!s.descanso_inicio_at) {
    el.classList.add('oculto');
    document.body.classList.remove('con-descanso');
    return;
  }
  el.classList.remove('oculto');
  document.body.classList.add('con-descanso');
  const pasado = (Date.now() - s.descanso_inicio_at) / 1000;
  const resta = s.descanso_objetivo_seg - pasado;
  const t = el.querySelector('#desc-t');
  const etq = el.querySelector('#desc-etq');
  const pb = el.querySelector('#desc-barra');
  if (resta > 0) {
    el.classList.remove('listo');
    etq.textContent = 'Descanso';
    t.textContent = mmss(Math.ceil(resta));
    pb.style.width = `${Math.min(100, (100 * pasado) / s.descanso_objetivo_seg)}%`;
  } else {
    el.classList.add('listo');
    etq.textContent = `Descansaste ${mmss(pasado)}`;
    t.textContent = '¡A la siguiente serie!';
    pb.style.width = '100%';
    if (!s.descanso_avisado) {
      s.descanso_avisado = true;
      persistir(s).catch(() => {});
      // En modo fuerte los pitidos ya vienen en la pista; el pitido normal queda de respaldo si la pista no arrancó.
      if (document.visibilityState === 'visible' && !pistaSonando) sonar();
    }
  }
}

// ---------- sonido y pantalla encendida ----------
// Dos modos (Ajustes → Aviso de descanso):
//  · «fuerte»: el descanso se reproduce como una pista de audio (silencio + pitidos al final). Así el iPhone la trata
//    como música: suena con el interruptor en silencio y con la pantalla bloqueada. A cambio, pausa la música de otras apps.
//  · «normal»: pitidos encima de tu música, sin detenerla; no suenan en modo silencio ni con la pantalla bloqueada.
// El iPhone no deja vibrar a las apps web en ningún modo.
let modoAviso = 'fuerte';
let pista = null;        // <audio> reutilizable; se desbloquea con el primer toque
let pistaUrl = null;
let pistaSonando = false; // la pista del descanso actual arrancó bien (si no, se usa el pitido normal)

export async function leerModoAviso() { modoAviso = (await leerConfig('aviso_descanso', 'fuerte')) === 'normal' ? 'normal' : 'fuerte'; return modoAviso; }
export async function guardarModoAviso(m) { modoAviso = m === 'normal' ? 'normal' : 'fuerte'; await escribirConfig('aviso_descanso', modoAviso); pararPista(); }

// WAV mono de 8 kHz y 8 bits: `seg` segundos de silencio y luego dos tandas de tres pitidos.
function wavDescanso(seg, conPitidos = true) {
  const FR = 8000;
  const pitidos = conPitidos ? [[0, 880], [0.28, 880], [0.56, 1320], [1.2, 880], [1.48, 880], [1.76, 1320]] : [];
  const n0 = Math.max(0, Math.round(seg * FR));
  const n = n0 + Math.round(2.4 * FR);
  const buf = new Uint8Array(44 + n);
  const v = new DataView(buf.buffer);
  const txt = (pos, s) => { for (let k = 0; k < s.length; k++) buf[pos + k] = s.charCodeAt(k); };
  txt(0, 'RIFF'); v.setUint32(4, 36 + n, true); txt(8, 'WAVE'); txt(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, FR, true); v.setUint32(28, FR, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  txt(36, 'data'); v.setUint32(40, n, true);
  buf.fill(128, 44);
  for (const [ini, hz] of pitidos) {
    const dur = Math.round(0.22 * FR);
    const base = 44 + n0 + Math.round(ini * FR);
    for (let k = 0; k < dur; k++) {
      const env = Math.min(1, k / 80, (dur - k) / 80); // entrada y salida suaves, sin chasquido
      buf[base + k] = 128 + Math.round(115 * env * Math.sin((2 * Math.PI * hz * k) / FR));
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function ponerPista(blob) {
  if (pistaUrl) URL.revokeObjectURL(pistaUrl);
  pistaUrl = URL.createObjectURL(blob);
  pista.src = pistaUrl;
  return pista.play();
}

function pararPista() {
  pistaSonando = false;
  try { if (pista) { pista.pause(); pista.removeAttribute('src'); pista.load(); } } catch (_) { /* nada */ }
  if (pistaUrl) { URL.revokeObjectURL(pistaUrl); pistaUrl = null; }
}

// Programa (o reprograma) los pitidos para dentro de `seg` segundos. Devuelve si la pista arrancó.
async function programarPista(seg) {
  pistaSonando = false;
  if (modoAviso !== 'fuerte' || !pista) return false;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    if ('mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Descanso', artist: 'Entreno' });
    await ponerPista(wavDescanso(seg));
    pistaSonando = true;
  } catch (e) {
    // AbortError: llegó otra pista antes de que esta arrancara (por ejemplo, al tocar +15 s). No es una falla.
    if (e.name !== 'AbortError') registrarError('sonido', `No se pudo iniciar la pista de descanso: ${e.message}`);
  }
  return pistaSonando;
}

function desbloquearAudio() {
  try {
    // "transient": suena encima de tu música bajándole el volumen un momento, sin detenerla.
    if (navigator.audioSession) navigator.audioSession.type = modoAviso === 'fuerte' ? 'playback' : 'transient';
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    // iOS solo deja sonar un <audio> que ya se reprodujo dentro de un toque: se «estrena» aquí con silencio.
    if (modoAviso === 'fuerte' && !pista) {
      pista = new Audio();
      pista.preload = 'auto';
      pista.setAttribute('playsinline', '');
      pista.addEventListener('ended', () => { pistaSonando = false; });
      ponerPista(wavDescanso(0, false)).catch(() => {});
    }
  } catch (_) { /* sin audio: queda el aviso visual */ }
}

const textoModoAviso = () => (modoAviso === 'fuerte' ? '🔔 Fuerte' : '🎵 Normal');

// Para las pruebas automáticas y el diagnóstico.
export const estadoAviso = () => ({ modo: modoAviso, hayPista: !!pista, sonando: pistaSonando, pausada: pista ? pista.paused : null,
  duracion: pista && Number.isFinite(pista.duration) ? Math.round(pista.duration * 10) / 10 : null });

// Ajustes → Probar: pitidos en 5 s, para comprobarlo con el teléfono en silencio o bloqueado.
export async function probarAviso() {
  desbloquearAudio();
  if (modoAviso === 'fuerte') {
    if (await programarPista(5)) return 'fuerte';
  }
  setTimeout(sonar, 5000);
  return 'normal';
}

function sonar() {
  // Android vibra; iPhone ignora esta línea (Safari no permite vibrar).
  try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch (_) { /* nada */ }
  if (!audio) return;
  try {
    if (audio.state === 'suspended') audio.resume();
    const t0 = audio.currentTime + 0.05;
    [0, 0.28, 0.56].forEach((k, n) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = n === 2 ? 1320 : 880;
      g.gain.setValueAtTime(0.0001, t0 + k);
      g.gain.exponentialRampToValueAtTime(0.6, t0 + k + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + k + 0.22);
      o.connect(g).connect(audio.destination);
      o.start(t0 + k);
      o.stop(t0 + k + 0.25);
    });
  } catch (_) { /* sin audio */ }
}

async function mantenerPantalla() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wake) {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
    }
  } catch (_) { /* el sistema no lo permitió (batería baja, etc.) */ }
}

function soltarPantalla() {
  try { wake?.release(); } catch (_) { /* nada */ }
  wake = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !S?.sesion) return;
  mantenerPantalla();
  const s = S.sesion;
  // Si el descanso terminó mientras la app estaba en segundo plano, avisa al volver.
  if (s.descanso_inicio_at && !s.descanso_avisado && (Date.now() - s.descanso_inicio_at) / 1000 >= s.descanso_objetivo_seg) {
    s.descanso_avisado = true;
    persistir(s).catch(() => {});
    if (!pistaSonando && (!pista || pista.paused)) sonar();
  }
  actualizar();
});

// ---------- cierre ----------
function resumen() {
  let efectivas = 0, tonelaje = 0;
  const records = [];
  for (const b of S.bloques) {
    const hechas = b.filas.filter((f) => f.hecha);
    if (b.e.calentamiento) continue;
    efectivas += hechas.length;
    tonelaje += hechas.reduce((s, f) => s + (f.serie?.peso_kg ?? 0) * f.reps, 0);
  }
  const min = Math.max(1, Math.round((Date.now() - new Date(S.sesion.inicio_at).getTime()) / 60000));
  // tonelaje en kg para la base; tonelaje_u en la unidad que estás usando para mostrarlo.
  // Se guarda con 2 decimales: redondeado a kg enteros, al mostrarlo en libras salía 721 en vez de 720.
  return { efectivas, tonelaje: Math.round(tonelaje * 100) / 100, tonelaje_u: Math.round(deKg(tonelaje, S.sesion.unidad)), min, records };
}

async function recordsDeSesion() {
  // Compara contra todo lo anterior (no contra lo ya actualizado en memoria).
  const out = [];
  for (const b of S.bloques) {
    if (b.e.calentamiento) continue;
    const mejorHoy = Math.max(0, ...b.filas.filter((f) => f.hecha).map((f) => f.serie?.e1rm_kg || 0));
    if (!mejorHoy) continue;
    const { mejor } = await historial(b.e.ejercicio_id, false, S.sesion.id);
    const u = S.sesion.unidad;
    if (mejor && mejorHoy > mejor) out.push(`${b.e.nombre}: ${kg(deKg(mejorHoy, u))} ${u} (antes ${kg(deKg(mejor, u))})`);
  }
  return out;
}

async function pantallaTerminar() {
  const { vista, esc } = ctx;
  const r = resumen();
  if (!r.efectivas && !S.bloques.some((b) => b.filas.some((f) => f.hecha))) {
    if (await ctx.confirmar('No registraste ninguna serie. ¿Descartar la sesión?', 'Descartar')) return borrarSesion();
    return;
  }
  const records = await recordsDeSesion();
  // Si quedó un cronómetro de cardio corriendo, se cierra aquí con el tiempo que lleva.
  for (const c of S.sesion.cardio || []) {
    if (c.inicio_at) { c.min = Math.max(1, Math.round((Date.now() - c.inicio_at) / 60000)); delete c.inicio_at; }
  }
  await persistir(S.sesion);
  const minDe = (tipo) => (S.sesion.cardio || []).find((c) => c.tipo === tipo)?.min || '';
  vista.onclick = null;
  vista.oninput = null;
  ctx.$('#titulo').textContent = 'Terminar sesión';
  vista.innerHTML = `
    <div class="tarjeta"><h2>${esc(S.sesion.etiqueta)}</h2>
      <div class="kpis">
        <div><b>${r.min}</b><span>min</span></div>
        <div><b>${r.efectivas}</b><span>series</span></div>
        <div><b>${r.tonelaje_u.toLocaleString('es-MX')}</b><span>${S.sesion.unidad} movidos</span></div>
      </div>
      ${records.length ? `<h3>🏆 Récords de hoy</h3><ul>${records.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="tenue">Sin récords nuevos hoy.</p>'}
    </div>
    <div class="tarjeta"><h2>Cardio</h2>
      <p class="tenue">Minutos que hiciste hoy. Lo que anotaste en la sesión ya aparece aquí; puedes corregirlo. Deja vacío lo que no hiciste.</p>
      ${CARDIO.map((c, k) => `<div class="ali-fila" style="margin-top:8px"><label for="t-cardio-${k}" style="margin:0;font-size:16px;color:var(--texto)">${c}</label>
        <div class="fila" style="flex-wrap:nowrap;flex:none"><input type="number" inputmode="numeric" min="0" max="300" step="1" id="t-cardio-${k}" style="width:90px;text-align:center" placeholder="0" value="${minDe(c)}"><span class="tenue">min</span></div></div>`).join('')}
    </div>
    <div class="tarjeta"><h2>Notas</h2>
      <textarea id="t-notas" rows="3" placeholder="Cómo te sentiste, técnica, ajustes para la próxima"></textarea>
    </div>
    <div class="tarjeta"><h2>Molestias</h2>
      <label for="t-zona">Zona</label>
      <select id="t-zona"><option value="">Ninguna</option>${ZONAS.map((z) => `<option>${z}</option>`).join('')}</select>
      <div id="t-mol" class="oculto">
        <label for="t-int">Intensidad: <b id="t-int-v">3</b>/10</label>
        <input id="t-int" type="range" min="1" max="10" value="3">
        <label for="t-desc">Detalle</label><input id="t-desc" placeholder="Ej. al bajar en press inclinado">
      </div>
    </div>
    <button class="btn ancho" id="t-guardar">Guardar y terminar</button>
    <button class="btn sec ancho" id="t-volver" style="margin-top:10px">Volver a la sesión</button>`;

  ctx.$('#t-zona').onchange = (ev) => ctx.$('#t-mol').classList.toggle('oculto', !ev.target.value);
  ctx.$('#t-int').oninput = (ev) => { ctx.$('#t-int-v').textContent = ev.target.value; };
  ctx.$('#t-volver').onclick = () => pantallaSesion(S.sesion);
  ctx.$('#t-guardar').onclick = async () => {
    clearTimeout(tGuardar);
    const abierta = S.sesion;
    try {
      const zona = ctx.$('#t-zona').value;
      const cardio = CARDIO.map((tipo, k) => ({ tipo, min: Math.round(num(ctx.$(`#t-cardio-${k}`).value)) })).filter((c) => c.min > 0 && c.min <= 300);
      const s = {
        ...abierta, cardio, estado: 'completada', fin_at: new Date().toISOString(), duracion_min: r.min,
        series_efectivas: r.efectivas, tonelaje_kg: r.tonelaje, notas: ctx.$('#t-notas').value.trim(), records,
        descanso_inicio_at: null, descanso_objetivo_seg: null, descanso_ejercicio_id: null, borrador: {},
      };
      abierta.estado = 'cerrando'; // a partir de aquí ningún guardado pendiente la toca
      await transaccion(['sesiones', 'molestias', 'config'], async (tx) => {
        await tx.put('sesiones', s);
        if (zona) {
          await tx.put('molestias', {
            sesion_id: s.id, fecha: s.fecha, tipo: 'molestia', zona_cuerpo: zona,
            intensidad: Number(ctx.$('#t-int').value), descripcion: ctx.$('#t-desc').value.trim(),
          });
        }
        await tx.put('config', { clave: 'sesion_en_curso', valor: null });
        await tx.put('config', { clave: 'posicion_siguiente', valor: (s.posicion % s.total_posiciones) + 1 });
      });
      // Registro de sugerencias (aceptada / modificada / omitida). Si falla, la sesión ya quedó guardada.
      try {
        const porPlan = Object.fromEntries(S.bloques.map((b, i) => [i, b.filas.filter((f) => f.hecha && f.serie).map((f) => f.serie)]));
        await registrarResultado(s, abierta.sugerencias, porPlan);
      } catch (e) { registrarError('sugerencias', e.message, e.stack); }
      cerrar();
      ctx.aviso(`Sesión guardada: ${r.efectivas} series, ${r.min} min.`);
      await pantallaGuardada(s.id);
    } catch (e) {
      abierta.estado = 'en_curso';
      ctx.aviso(`No se pudo guardar: ${e.message}`, 'error');
      registrarError('sesion', e.message, e.stack);
    }
  };
}

async function descartar() {
  const n = S.bloques.reduce((s, b) => s + b.filas.filter((f) => f.hecha).length, 0);
  const ok = await ctx.confirmar(n ? `Se borrarán las ${n} series que registraste hoy. ¿Descartar la sesión?` : '¿Descartar la sesión?', 'Descartar');
  if (ok) await borrarSesion();
}

async function borrarSesion() {
  clearTimeout(tGuardar);
  S.sesion.estado = 'descartada';
  const id = S.sesion.id;
  await transaccion(['sesiones', 'series', 'config'], async (tx) => {
    for (const s of await tx.getAllIdx('series', 'sesion_id', id)) await tx.del('series', s.id);
    await tx.del('sesiones', id);
    await tx.put('config', { clave: 'sesion_en_curso', valor: null });
  });
  cerrar();
  ctx.aviso('Sesión descartada.');
  ctx.ir('inicio');
}

// ---------- compartir resumen (WhatsApp u otra app) ----------
export async function ultimaSesionCompletada() {
  const ses = (await todos('sesiones')).filter((s) => s.estado === 'completada');
  return ses.sort((a, b) => String(b.fin_at).localeCompare(String(a.fin_at)))[0] || null;
}

// Texto con formato de WhatsApp (*negritas*, _cursivas_). Se arma antes del toque:
// iOS solo abre Compartir si se llama directo desde el gesto del usuario.
export async function textoResumen(sesionId) {
  const s = await obtener('sesiones', sesionId);
  if (!s) return '';
  const u = UNIDADES.includes(s.unidad) ? s.unidad : 'kg';
  const series = (await todosPorIndice('series', 'sesion_id', sesionId)).sort((a, b) => a.orden_plan - b.orden_plan || a.num_serie - b.num_serie);
  const molestias = (await todos('molestias')).filter((m) => m.sesion_id === sesionId);
  const fecha = new Date(s.inicio_at).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
  const lineas = [`🏋️ *${s.etiqueta}* · ${fecha}`];
  lineas.push(`⏱ ${s.duracion_min} min · ${s.series_efectivas} series · ${Math.round(deKg(s.tonelaje_kg || 0, u)).toLocaleString('es-MX')} ${u} movidos`);
  if (s.records?.length) lineas.push(`🏆 Récords: ${s.records.join('; ')}`);
  lineas.push('');
  for (const [i, e] of (s.plan || []).entries()) {
    const del = series.filter((x) => x.orden_plan === i);
    if (!del.length) continue;
    const pesos = del.map((x) => kg(pesoEn(x, u)));
    const mismo = pesos.every((p) => p === pesos[0]);
    const detalle = mismo
      ? `${pesos[0]} ${u} × ${del.map((x) => x.reps).join(', ')}`
      : `${del.map((x, k) => `${pesos[k]}×${x.reps}`).join(', ')} ${u}`;
    const quit = Math.max(0, -(s.extras?.[i] || 0));
    lineas.push(`${e.calentamiento ? '_Calentamiento_ ' : ''}*${e.nombre}*`);
    lineas.push(`   ${detalle}${quit ? ` · ${quit} serie${quit > 1 ? 's' : ''} quitada${quit > 1 ? 's' : ''}` : ''}`);
  }
  lineas.push(...(await lineasSaludYDieta(s, u)));
  const quitados = (s.plan || []).filter((e) => e.omitido && !e.agregado);
  if (quitados.length) lineas.push('', `⏭ No hice hoy: ${quitados.map((e) => `${e.nombre}${e.omitido.motivo ? ` (${e.omitido.motivo.toLowerCase()})` : ''}`).join(', ')}`);
  if (s.cardio?.length) lineas.push('', `🏃 Cardio: ${s.cardio.map((c) => `${c.tipo} ${c.min} min`).join(', ')}`);
  if (s.notas) lineas.push('', `📝 ${s.notas}`);
  for (const m of molestias) lineas.push(`⚠️ Molestia: ${m.zona_cuerpo} ${m.intensidad}/10${m.descripcion ? ` (${m.descripcion})` : ''}`);
  lineas.push('', '_Registrado con Entreno_');
  return lineas.join('\n');
}

// v0.8.8: Salud del día de la sesión y alimentación del día anterior (el de hoy apenas empieza a las 6 a. m.).
// Nunca lleva el ciclo (ya no existe en la app). Si no hay datos, no agrega nada.
async function lineasSaludYDieta(s, u) {
  const out = [];
  const [salud, medidas, dietas] = await Promise.all([todos('salud'), todos('medidas'), todos('dietas')]);
  const del = (tipo) => salud.find((x) => x.fecha === s.fecha && x.tipo === tipo)?.valor;
  const sueno = del('sueno_h'), vfc = del('vfc_ms'), fc = del('fc_reposo');
  let peso = del('peso_kg');
  peso = peso !== undefined ? kg(deKg(peso, u)) : (() => {
    const m = medidas.filter((x) => x.tipo === 'peso_kg' && x.fecha === s.fecha).at(-1);
    return m ? kg(m.unidad === u && m.peso_ingresado != null ? m.peso_ingresado : deKg(m.valor, u)) : undefined;
  })();
  const partes = [];
  if (sueno !== undefined) partes.push(`sueño ${sueno} h`);
  if (vfc !== undefined) partes.push(`VFC ${vfc} ms`);
  if (fc !== undefined) partes.push(`FC reposo ${fc} lpm`);
  if (peso !== undefined) partes.push(`peso ${peso} ${u}`);
  if (partes.length || s.disposicion?.frenar) {
    out.push('', `💤 *Salud hoy:* ${partes.join(' · ') || 'sin datos'}`);
    if (s.disposicion?.frenar) out.push(`   🛌 Recuperación baja: ${(s.disposicion.alertas || []).join(', ')}`);
  }
  const plan = dietas.find((d) => d.activa);
  if (plan) {
    const d = new Date(`${s.fecha}T12:00:00`); d.setDate(d.getDate() - 1);
    const p = (n) => String(n).padStart(2, '0');
    const ayer = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    const regs = (await todosPorIndice('registro_comidas', 'fecha', ayer)).filter((r) => r.dieta_id === plan.id);
    if (regs.length) {
      const com = regs.filter((r) => r.tipo === 'comida');
      const h = com.filter((r) => r.estado === 'hecha').length, c = com.filter((r) => r.estado === 'cambios').length, n = com.filter((r) => r.estado === 'no').length;
      const total = plan.comidas.length;
      const agua = regs.filter((r) => r.tipo === 'agua').reduce((a, r) => a + (r.ml || 0), 0);
      const supT = regs.filter((r) => r.tipo === 'suplemento').length;
      const DS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
      const sinAc = (x) => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const supE = (plan.suplementos || []).filter((x) => !Array.isArray(x.dias) || x.dias.some((y) => sinAc(y) === DS[d.getDay()]))
        .reduce((a, x) => a + (x.veces_al_dia || 1), 0);
      const det = [];
      if (com.length) det.push(`comidas ${h + c} de ${total}${c ? ` (${c} con cambios)` : ''}${n ? `, ${n} no hecha${n > 1 ? 's' : ''}` : ''}${total - h - c - n > 0 ? `, ${total - h - c - n} sin marcar` : ''}`);
      if (agua) det.push(`agua ${agua.toLocaleString('es-MX')} ml${plan.objetivos?.agua_ml ? ` de ${Number(plan.objetivos.agua_ml).toLocaleString('es-MX')}` : ''}`);
      if (supE) det.push(`suplementos ${supT} de ${supE}`);
      out.push('', `🍽 *Dieta de ayer:* ${det.join(' · ') || 'sin marcar'}`);
      for (const r of com.filter((x) => x.estado !== 'hecha' && String(x.nota || '').trim())) {
        out.push(`   ${r.estado === 'no' ? '✗' : '≈'} ${r.nombre || plan.comidas.find((x) => x.orden === r.clave)?.nombre || ''}: ${r.nota.trim()}`);
      }
    }
  }
  return out;
}

// Debe llamarse directo desde el toque. Abre el menú Compartir (ahí aparece WhatsApp);
// si el dispositivo no lo tiene, copia el texto para pegarlo.
export async function compartirTexto(texto) {
  if (navigator.share) {
    try { await navigator.share({ text: texto }); return 'compartido'; } catch (e) { if (e.name === 'AbortError') return 'cancelado'; }
  }
  try { await navigator.clipboard.writeText(texto); return 'copiado'; } catch (_) { return 'error'; }
}

export function avisoCompartir(res) {
  if (res === 'copiado') ctx.aviso('Resumen copiado: pégalo en WhatsApp.');
  else if (res === 'error') ctx.aviso('No se pudo compartir ni copiar.', 'error');
}

async function pantallaGuardada(sesionId) {
  const { vista, esc } = ctx;
  const texto = await textoResumen(sesionId);
  // El respaldo se arma antes del toque: iOS solo abre Compartir si se llama directo desde el gesto.
  let respaldo = null;
  try { respaldo = await ctx.armarRespaldo?.(); } catch (e) { registrarError('sesion', `Respaldo: ${e.message}`, e.stack); }
  ctx.$('#titulo').textContent = 'Sesión guardada';
  vista.innerHTML = `
    <div class="tarjeta"><h2>✅ Sesión guardada</h2>
      <p class="tenue">Así se verá el resumen al compartirlo:</p>
      <pre class="resumen">${esc(texto)}</pre>
      <button class="btn ancho" id="compartir">Compartir por WhatsApp</button>
    </div>
    ${respaldo ? `<div class="tarjeta"><h2>Respaldo</h2>
      <p class="tenue" id="resp-texto">Esta sesión todavía no está respaldada. En Compartir elige <b>Guardar en Archivos</b>, entra a
      <b>Google Drive → Mi unidad → ENTRENAMIENTO → RESPALDOS</b> y hasta entonces toca <b>Guardar</b>.</p>
      <button class="btn sec ancho" id="respaldar-ya">Respaldar ahora (${(respaldo.size / 1024).toFixed(0)} KB)</button>
    </div>` : ''}
    <button class="btn sec ancho" id="a-inicio">Ir a Inicio</button>`;
  ctx.$('#compartir').onclick = async () => avisoCompartir(await compartirTexto(texto));
  ctx.$('#respaldar-ya')?.addEventListener('click', async () => {
    try {
      if (!(await ctx.compartirRespaldo(respaldo))) return; // lo canceló
      ctx.aviso('Respaldo exportado.');
      ctx.$('#resp-texto').textContent = '✅ Respaldo exportado con esta sesión incluida.';
      ctx.$('#respaldar-ya').remove();
    } catch (e) {
      ctx.aviso(`No se pudo exportar: ${e.message}`, 'error');
      registrarError('sesion', e.message, e.stack);
    }
  });
  ctx.$('#a-inicio').onclick = () => ctx.ir('inicio');
  window.scrollTo(0, 0);
  if (respaldo) respaldarSolo();
}

// v0.9.3: al cerrar la sesión se respalda sola en Drive (si está configurado en Ajustes).
// El botón manual se queda como plan B si falla o si no hay internet.
async function respaldarSolo() {
  const txt = () => ctx.$('#resp-texto');
  if (!ctx.respaldoAutomatico) return;
  const previo = txt()?.innerHTML;
  if (txt()) txt().textContent = '⏳ Respaldando en Google Drive…';
  const r = await ctx.respaldoAutomatico();
  if (!txt()) return; // ya cambió de pantalla
  if (r.estado === 'ok') {
    ctx.aviso('Respaldo automático guardado en Drive.');
    txt().textContent = `✅ Respaldada automáticamente en Drive (${r.nombre}).`;
    ctx.$('#respaldar-ya')?.remove();
  } else if (r.estado === 'sin_configurar') {
    txt().innerHTML = `${previo}<br><br>Para que se respalde sola, configura el <b>Respaldo automático</b> en Ajustes.`;
  } else {
    if (r.estado === 'error') registrarError('sesion', `Respaldo automático: ${r.mensaje}`);
    txt().innerHTML = `⚠️ No se pudo respaldar solo (${ctx.esc(r.estado === 'sin_internet' ? 'sin internet' : r.mensaje)}).
      Se reintentará al abrir la app con internet, o respáldala ahora con el botón.`;
  }
}

function cerrar() {
  clearTimeout(tGuardar);
  pararPista();
  pararReloj();
  soltarPantalla();
  if (ctx?.vista) { ctx.vista.onclick = null; ctx.vista.oninput = null; }
  S = null;
}
