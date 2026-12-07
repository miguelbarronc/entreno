// Fase 2: registro de la sesión en el gimnasio, temporizador de descanso y cierre con resumen.
// Cada serie se guarda al tocar ✓, así que si iOS cierra la app no se pierde nada.
import { obtener, guardar, todos, todosPorIndice, transaccion, leerConfig, escribirConfig, registrarError, normalizar, porIndice } from './db.js';
import { textoEsquema } from './rutinas.js';
import { sugerir, sugerenciasIAPendientes, desdeIA, registrarResultado } from './progresion.js';
import { disposicion } from './salud.js';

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
  const sesion = {
    rutina_id: rutina.id, rutina_nombre: rutina.nombre, origen: dia.origen || rutina.origen,
    dia_numero: dia.numero, etiqueta: paso.etiqueta || dia.nombre,
    posicion: pos, total_posiciones: rutina.secuencia.length,
    plan: dia.ejercicios, fecha: hoy(), inicio_at: new Date().toISOString(), estado: 'en_curso',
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
      sesion.sugerencias[i] = ia ? desdeIA(ia, e, u) : sugerir(e, sesiones, u, incKg, opc);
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
    bloques.push({ e, incKg, sg, inc: incEn(incKg, u), ultima, mejor, filas, editando: new Set() });
  }
  S = { sesion, bloques, catalogo: [...catalogo.values()].filter((x) => x.activo !== false) };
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
      <div class="fila entre" style="margin-top:8px"><span class="tenue" id="salud-ses">${esc(textoSalud(sesion.disposicion))}</span>
        <button class="btn sec peq" id="leer-salud">Leer Salud</button></div>
      ${ctx.htmlPegarSalud || ''}
    </div>
    ${S.bloques.map((_, i) => `<div id="ej-${i}"></div>`).join('')}
    <div class="tarjeta"><h2>Agregar al final</h2>
      <p class="tenue">Abdomen o espalda baja solo por hoy (3 × 15-20). La rutina no cambia. El cardio se anota al tocar Terminar sesión.</p>
      <div class="fila">${EXTRAS_FIN.map((x, k) => `<button class="btn sec peq" data-acc="agregar-fin" data-k="${k}">+ ${esc(x.boton)}</button>`).join('')}</div>
    </div>
    <div class="tarjeta">
      <button class="btn ancho" id="terminar">Terminar sesión</button>
      <button class="btn sec peq" id="descartar" style="margin-top:10px">Descartar sesión</button>
    </div>`;
  S.bloques.forEach((_, i) => pintarBloque(i));
  pintarAvance();

  vista.onclick = alTocar;
  vista.oninput = alEscribir;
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
  const ef = S.bloques.filter((b) => !b.e.calentamiento);
  const total = ef.reduce((s, b) => s + b.filas.length, 0);
  const hechas = ef.reduce((s, b) => s + b.filas.filter((f) => f.hecha).length, 0);
  const barra = ctx.$('#avance-barra');
  if (barra) barra.style.width = `${total ? (100 * hechas) / total : 0}%`;
  const t = ctx.$('#avance-texto');
  if (t) t.textContent = `${hechas} de ${total} series efectivas`;
}

function pintarBloque(i) {
  const { esc } = ctx;
  const b = S.bloques[i];
  const e = b.e;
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
      <div class="ej-nombre">${esc(e.nombre)}</div>
      <div class="ej-detalle">${textoEsquema(e)}${e.unilateral === true ? ' · por lado' : ''} · descanso ${e.descanso_seg >= 120 ? '2 min' : `${e.descanso_seg || 90} s`}${e.biserie ? ` · biserie ${esc(e.biserie)}` : ''}</div>
      ${e.sustituye ? `<div class="ej-detalle">🔁 Solo por hoy, en lugar de <b>${esc(e.sustituye.nombre)}</b></div>` : ''}
      ${e.agregado ? '<div class="ej-detalle">➕ Agregado solo por hoy</div>' : ''}
      ${e.notas ? `<div class="ej-detalle">📝 ${esc(e.notas)}</div>` : ''}
      ${e.alternativa ? `<div class="ej-detalle">↔ ${esc(e.alternativa)}</div>` : ''}
      <div class="ej-detalle ultima">${ult}</div>
      ${sgHtml}${estHtml}
      ${b.filas.map((f, j) => filaHtml(i, j, f)).join('')}
      <div class="fila" style="margin-top:6px">
        <button class="btn sec peq" data-acc="extra" data-i="${i}">+ serie</button>
        ${hechas === 0 && !b.cambiando ? `<button class="btn sec peq" data-acc="cambiar" data-i="${i}">Cambiar por hoy</button>` : ''}
        ${hechas === 0 && e.sustituye && !b.cambiando ? `<button class="btn sec peq" data-acc="original" data-i="${i}">Volver al original</button>` : ''}
        ${hechas === 0 && e.agregado && i === S.sesion.plan.length - 1 ? `<button class="btn sec peq" data-acc="quitar-fin" data-i="${i}">Quitar</button>` : ''}
        ${e.biserie && sig?.biserie === e.biserie ? `<span class="tenue">Sin descanso: sigue con ${esc(sig.nombre)}</span>` : ''}
      </div>
      ${b.cambiando ? `<div class="cambio">
        <label for="busca-${i}">Cambiar <b>${esc(e.nombre)}</b> solo en esta sesión. La rutina no cambia.</label>
        <input type="search" id="busca-${i}" data-busca="${i}" placeholder="Buscar o escribir uno nuevo" autocomplete="off">
        <div class="cambio-lista" id="cambio-lista-${i}">${listaCambio(i, '')}</div>
        <button class="btn sec peq" data-acc="no-cambiar" data-i="${i}">Cancelar</button>
      </div>` : ''}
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
  const s = S.sesion;
  const norm = normalizar(x.nombre);
  let ej = await porIndice('ejercicios', 'nombre_norm', norm);
  if (!ej) {
    ej = { nombre: x.nombre, nombre_norm: norm, grupo: x.grupo, equipo: 'corporal', tipo: 'accesorio', incremento_kg: 2.5,
      activo: true, origen: 'sesion', creado_at: new Date().toISOString() };
    ej.id = await guardar('ejercicios', ej);
  }
  if (s.plan.some((p) => p.ejercicio_id === ej.id && !p.calentamiento)) return ctx.aviso(`${ej.nombre} ya está en esta sesión.`, 'error');
  // Copia nueva del plan: el de la rutina guardada no se toca.
  s.plan = [...s.plan, { orden: s.plan.length + 1, nombre: ej.nombre, grupo: ej.grupo || x.grupo, series: 3, reps_min: 15, reps_max: 20,
    ejercicio_id: ej.id, descanso_seg: 60, agregado: true }];
  await persistir(s);
  await pantallaSesion(s);
  document.getElementById(`ej-${s.plan.length - 1}`)?.scrollIntoView({ block: 'center' });
  ctx.aviso(`Agregado solo por hoy: ${ej.nombre}.`);
}

// Solo se puede quitar el último agregado y si no tiene series: así no se mueven los números de los demás.
async function quitarAgregado(i) {
  const s = S.sesion;
  if (i !== s.plan.length - 1 || !s.plan[i]?.agregado || S.bloques[i].filas.some((f) => f.hecha)) return;
  s.plan = s.plan.slice(0, -1);
  limpiarBloque(i);
  if (s.extras) delete s.extras[i];
  await persistir(s);
  await pantallaSesion(s);
}

// ---------- cambiar un ejercicio solo por hoy ----------
// Opciones para sustituir: primero los del mismo grupo muscular; al escribir, busca en todo el catálogo.
function listaCambio(i, texto) {
  const { esc } = ctx;
  const e = S.bloques[i].e;
  const actual = S.catalogo.find((x) => x.id === e.ejercicio_id);
  const grupo = actual?.grupo || e.grupo || '';
  const q = normalizar(texto);
  const enSesion = new Set(S.sesion.plan.map((p) => p.ejercicio_id));
  let lista = S.catalogo.filter((x) => x.id !== e.ejercicio_id && (q ? x.nombre_norm.includes(q) : x.grupo === grupo));
  lista = lista.sort((a, b) => (b.grupo === grupo) - (a.grupo === grupo) || a.nombre.localeCompare(b.nombre)).slice(0, 12);
  const botones = lista.map((x) => `<button data-acc="elegir" data-i="${i}" data-ej="${x.id}">${esc(x.nombre)}<small>${esc(x.grupo)}${enSesion.has(x.id) ? ' · ya está en esta sesión' : ''}</small></button>`).join('');
  const limpio = texto.trim();
  const existe = q && S.catalogo.some((x) => x.nombre_norm === q);
  const nuevo = limpio.length >= 3 && !existe
    ? `<button data-acc="crear" data-i="${i}">➕ Agregar «${esc(limpio)}» como ejercicio nuevo<small>${esc(grupo || 'otro')} · queda en el catálogo</small></button>` : '';
  return botones + nuevo || '<span class="tenue">Sin resultados. Escribe el nombre para agregarlo.</span>';
}

async function sustituir(i, ej) {
  const s = S.sesion;
  const e = s.plan[i];
  // Se conserva el esquema (series, reps, descanso); cambian el ejercicio y sus notas, que eran del original.
  const { notas, alternativa, sustituye, ...resto } = e;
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
  const norm = normalizar(nombre);
  let ej = await porIndice('ejercicios', 'nombre_norm', norm);
  if (!ej) {
    const actual = S.catalogo.find((x) => x.id === S.bloques[i].e.ejercicio_id);
    ej = { nombre, nombre_norm: norm, grupo: actual?.grupo || 'otro', equipo: 'otro', tipo: 'accesorio',
      incremento_kg: actual?.incremento_kg || 2.5, activo: true, origen: 'sesion', creado_at: new Date().toISOString() };
    ej.id = await guardar('ejercicios', ej);
  }
  await sustituir(i, ej);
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
    <div class="fila entre" style="margin-top:6px">${rir}<button class="btn listo" data-acc="hecha" data-i="${i}" data-j="${j}">✓</button></div>
  </div>`;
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
  const busca = ev.target.closest('[data-busca]');
  if (busca) {
    // Solo se repinta la lista, para no perder el teclado ni el cursor.
    const i = Number(busca.dataset.busca);
    const lista = document.getElementById(`cambio-lista-${i}`);
    if (lista) lista.innerHTML = listaCambio(i, busca.value);
    return;
  }
  const el = ev.target.closest('[data-campo]');
  if (!el) return;
  const i = Number(el.dataset.i), j = Number(el.dataset.j);
  S.bloques[i].filas[j][el.dataset.campo] = el.value;
  guardarBorrador(i, j);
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
    if (acc === 'agregar-fin') return agregarAlFinal(Number(el.dataset.k));
    if (acc === 'quitar-fin') return quitarAgregado(i);
    if (acc === 'cambiar' || acc === 'no-cambiar') { b.cambiando = acc === 'cambiar'; return pintarBloque(i); }
    if (acc === 'original') return volverAlOriginal(i);
    if (acc === 'elegir' || acc === 'crear') {
      if (b.filas.some((x) => x.hecha)) return ctx.aviso('Ya registraste series de este ejercicio.', 'error');
      if (acc === 'crear') return crearYSustituir(i, document.getElementById(`busca-${i}`)?.value.trim() || '');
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
  await persistir(S.sesion);
  arrancarReloj();
  actualizar();
}

async function terminarDescanso() {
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
      if (document.visibilityState === 'visible') sonar();
    }
  }
}

// ---------- sonido y pantalla encendida ----------
function desbloquearAudio() {
  try {
    // "transient": suena encima de tu música bajándole el volumen un momento, sin detenerla.
    if (navigator.audioSession) navigator.audioSession.type = 'transient';
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (_) { /* sin audio: queda el aviso visual */ }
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
    sonar();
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
      <p class="tenue">Minutos que hiciste hoy. Deja vacío lo que no hiciste.</p>
      ${CARDIO.map((c, k) => `<div class="ali-fila" style="margin-top:8px"><label for="t-cardio-${k}" style="margin:0;font-size:16px;color:var(--texto)">${c}</label>
        <div class="fila" style="flex-wrap:nowrap;flex:none"><input type="number" inputmode="numeric" min="0" max="300" step="1" id="t-cardio-${k}" style="width:90px;text-align:center" placeholder="0"><span class="tenue">min</span></div></div>`).join('')}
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
    lineas.push(`${e.calentamiento ? '_Calentamiento_ ' : ''}*${e.nombre}*`);
    lineas.push(`   ${detalle}`);
  }
  if (s.cardio?.length) lineas.push('', `🏃 Cardio: ${s.cardio.map((c) => `${c.tipo} ${c.min} min`).join(', ')}`);
  if (s.notas) lineas.push('', `📝 ${s.notas}`);
  for (const m of molestias) lineas.push(`⚠️ Molestia: ${m.zona_cuerpo} ${m.intensidad}/10${m.descripcion ? ` (${m.descripcion})` : ''}`);
  lineas.push('', '_Registrado con Entreno_');
  return lineas.join('\n');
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
}

function cerrar() {
  clearTimeout(tGuardar);
  pararReloj();
  soltarPantalla();
  if (ctx?.vista) { ctx.vista.onclick = null; ctx.vista.oninput = null; }
  S = null;
}
