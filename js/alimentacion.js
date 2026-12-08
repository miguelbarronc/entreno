// v0.8.0: Alimentación. Importa el plan del coach (formato dieta_v1 armado en la PC),
// deja completar en el teléfono lo que el coach no puso (horas, cantidades) y registra cada comida del día.
// La app no calcula ni cambia el plan: solo lo muestra, lo completa y lleva el registro.
import { todos, guardar, borrar, transaccion, leerConfig, escribirConfig, todosPorIndice, registrarError } from './db.js';

let ctx = null;        // utilidades de app.js: vista, $, esc, aviso, confirmar, leerArchivo
let pestana = 'hoy';
let fechaSel = null;   // día que se está viendo en «Hoy» (AAAA-MM-DD)
const opcionSel = {};  // opción elegida de cada comida antes de marcarla: { 'fecha|orden': 'B' }

export function configurarAlimentacion(utilidades) { ctx = utilidades; }

const ORIGENES = ['coach', 'IA', 'propia'];
const UNIDADES = ['g', 'ml', 'pieza', 'rebanada', 'scoop', 'taza', 'cda', 'cdta', 'tableta', 'cápsula', 'mg', 'libre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MOMENTOS = { '': 'Sin relación con el entreno', pre: 'Pre-entreno', post: 'Post-entreno' };
const sinAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const p2 = (n) => String(n).padStart(2, '0');
const isoDia = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hoyLocal = () => isoDia(new Date());
const horaAhora = () => { const d = new Date(); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const mover = (iso, dias) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + dias); return isoDia(d); };
const fechaLarga = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });

// ---------- unidades ----------
// Solo se convierten las equivalencias exactas (g↔oz, ml↔oz líquidas). Piezas, tazas o rebanadas se muestran tal cual.
const FRACCIONES = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
const numero = (v) => {
  const ent = Math.floor(v);
  const fr = FRACCIONES[Math.round((v - ent) * 100) / 100];
  if (fr) return `${ent || ''}${fr}`;
  return String(Math.round(v * 100) / 100);
};
const PLURAL = { pieza: 'piezas', rebanada: 'rebanadas', taza: 'tazas', tableta: 'tabletas', 'cápsula': 'cápsulas', scoop: 'scoops' };

export function textoCantidad(a, sistema = 'metrico') {
  if (a.unidad === 'libre') return 'libre';
  if (a.cantidad === null || a.cantidad === undefined || a.cantidad === '') return 'cantidad por definir';
  const c = Number(a.cantidad);
  if (sistema === 'eeuu' && a.unidad === 'g') return `${Math.round((c / 28.3495) * 10) / 10} oz`;
  if (sistema === 'eeuu' && a.unidad === 'ml') return `${Math.round((c / 29.5735) * 10) / 10} oz líq.`;
  const u = c > 1 && PLURAL[a.unidad] ? PLURAL[a.unidad] : a.unidad;
  return `${numero(c)} ${u}`;
}

// ---------- importación ----------
export function validarDieta(d) {
  const errores = [];
  if (!d || typeof d !== 'object') return ['El archivo no contiene un plan de alimentación.'];
  if (d.formato !== 'dieta_v1') errores.push('Formato desconocido (se esperaba "dieta_v1").');
  if (!d.nombre) errores.push('Falta el nombre del plan.');
  if (!ORIGENES.includes(d.origen)) errores.push(`Origen inválido: ${d.origen}.`);
  if (!Array.isArray(d.comidas) || !d.comidas.length) errores.push('El plan no tiene comidas.');
  for (const c of d.comidas || []) {
    if (!c.nombre) errores.push('Hay una comida sin nombre.');
    if (!Array.isArray(c.opciones) || !c.opciones.length) errores.push(`"${c.nombre}" no tiene alimentos.`);
    for (const o of c.opciones || []) {
      for (const a of o.alimentos || []) if (!a.alimento) errores.push(`"${c.nombre}": hay un alimento sin nombre.`);
    }
  }
  return errores;
}

const limpiarAlimento = (a) => ({
  alimento: a.alimento, cantidad: a.cantidad ?? null, unidad: a.unidad || 'g',
  ...(a.nota ? { nota: a.nota } : {}), ...(a.duda ? { duda: a.duda } : {}),
  ...(Array.isArray(a.sustitutos) && a.sustitutos.length ? { sustitutos: a.sustitutos.map(limpiarAlimento) } : {}),
});
// Una hora por toma. Los planes cargados con la 0.8.0/0.8.1 solo tenían «hora»: pasa a ser la de la primera toma.
const horasDe = (s) => {
  const n = s.veces_al_dia > 0 ? s.veces_al_dia : 1;
  const base = Array.isArray(s.horas) ? s.horas : (s.hora ? [s.hora] : []);
  return Array.from({ length: n }, (_, k) => base[k] || null);
};
const limpiarSuplemento = (s) => ({
  nombre: s.nombre, cantidad: s.cantidad ?? null, unidad: s.unidad || '', momento: s.momento || '',
  veces_al_dia: s.veces_al_dia > 0 ? s.veces_al_dia : 1, horas: horasDe(s),
  dias: Array.isArray(s.dias) ? s.dias : 'diario', ...(s.duda ? { duda: s.duda } : {}),
});

export async function importarDieta(d, archivo = '') {
  const errores = validarDieta(d);
  if (errores.length) throw new Error(errores.join('\n'));
  const ahora = new Date().toISOString();
  return transaccion(['dietas'], async (tx) => {
    const dietas = await tx.getAll('dietas');
    const previa = dietas.find((x) => x.nombre === d.nombre && x.origen === d.origen);
    const comidas = d.comidas.map((c, i) => {
      // Al volver a cargar el mismo plan se conservan la hora y el momento que ya habías puesto en el teléfono.
      const ant = previa?.comidas.find((x) => x.orden === (c.orden || i + 1));
      return {
        orden: c.orden || i + 1, nombre: c.nombre,
        hora: c.hora || ant?.hora || null, momento_entreno: c.momento_entreno || ant?.momento_entreno || null,
        opciones: c.opciones.map((o, j) => ({ opcion: o.opcion || String.fromCharCode(65 + j), alimentos: (o.alimentos || []).map(limpiarAlimento) })),
      };
    });
    const fila = {
      nombre: d.nombre, origen: d.origen, version: d.version || 1, vigencia: d.vigencia || '',
      vigente_desde: d.vigente_desde || previa?.vigente_desde || null, vigente_hasta: d.vigente_hasta || previa?.vigente_hasta || null,
      objetivos: { ...(d.objetivos || {}), agua_ml: d.objetivos?.agua_ml ?? previa?.objetivos?.agua_ml ?? null },
      comidas, suplementos: (d.suplementos || []).map(limpiarSuplemento),
      // Regla de Miguel (v0.8.6): del plan del coach se toma todo excepto el ciclo, que no se guarda.
      archivo, importada_at: ahora, activa: previa ? previa.activa : !dietas.some((x) => x.activa),
    };
    if (previa) fila.id = previa.id;
    fila.id = await tx.put('dietas', fila);
    return { dieta: fila, comidas: comidas.length, suplementos: fila.suplementos.length, reemplazada: !!previa, pendientes: pendientes(fila).length };
  });
}

// Quita el ciclo de los planes cargados antes de la 0.8.6 (o de un respaldo viejo) y sus marcas.
let ciclosRevisados = false;
async function quitarCiclos() {
  try {
    // Los planes se revisan siempre (un respaldo viejo restaurado podría traerlo de vuelta); las marcas, una vez por apertura.
    for (const d of await todos('dietas')) {
      if ('ciclo' in d) { const { ciclo, ...resto } = d; await guardar('dietas', resto); ciclosRevisados = false; }
    }
    if (ciclosRevisados) return;
    for (const r of await todos('registro_comidas')) if (r.tipo === 'ciclo') await borrar('registro_comidas', r.id);
    ciclosRevisados = true;
  } catch (e) { registrarError('Alimentación', 'No se pudo quitar el ciclo', String(e?.message || e)); }
}

export async function dietaActiva() {
  await quitarCiclos();
  return (await todos('dietas')).find((d) => d.activa) || null;
}

async function activarDieta(id) {
  await transaccion(['dietas'], async (tx) => {
    for (const d of await tx.getAll('dietas')) {
      const activa = d.id === id;
      if (d.activa !== activa) await tx.put('dietas', { ...d, activa });
    }
  });
}

// Lo que falta completar en el teléfono: horas, cantidades vacías y datos que quedaron en duda al transcribir.
export function pendientes(d) {
  const lista = [];
  for (const c of d.comidas) {
    if (!c.hora) lista.push(`${c.nombre}: hora`);
    for (const o of c.opciones) {
      for (const a of o.alimentos) {
        if (a.unidad !== 'libre' && (a.cantidad === null || a.cantidad === undefined)) lista.push(`${c.nombre}: cantidad de ${a.alimento}`);
        else if (a.duda) lista.push(`${c.nombre}: confirmar ${a.alimento}`);
      }
    }
  }
  for (const s of d.suplementos) if (s.duda) lista.push(`Suplemento: confirmar ${s.nombre}`);
  return lista;
}

// ---------- registro del día ----------
const tocaHoy = (s, fecha) => {
  if (!Array.isArray(s.dias)) return true;
  const dia = sinAcento(DIAS[new Date(`${fecha}T12:00:00`).getDay()]);
  return s.dias.some((x) => sinAcento(x) === dia);
};

async function registroDe(fecha, dietaId) {
  return (await todosPorIndice('registro_comidas', 'fecha', fecha)).filter((r) => r.dieta_id === dietaId);
}

const LB = 0.45359237;

// Orden de las comidas en un día: el del plan, salvo que ese día lo hayas cambiado.
export function ordenDelDia(dieta, registros) {
  const base = dieta.comidas.map((c) => c.orden);
  const guardado = registros.find((r) => r.tipo === 'orden')?.valor || [];
  const orden = guardado.filter((o) => base.includes(o));
  for (const o of base) if (!orden.includes(o)) orden.push(o);
  return { orden, cambiado: orden.some((o, i) => o !== base[i]) };
}

// ---------- recordatorios: archivo .ics para Google Calendar ----------
// La app web no puede programar avisos; el calendario sí. Un evento diario por comida (y por suplemento con hora).
const escICS = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
export function armarICS(dieta) {
  const zona = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Mexico_City';
  const hoy = hoyLocal();
  const inicio = (dieta.vigente_desde && dieta.vigente_desde > hoy ? dieta.vigente_desde : hoy).replaceAll('-', '');
  const utc = (d) => d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const hasta = dieta.vigente_hasta ? `;UNTIL=${utc(new Date(`${dieta.vigente_hasta}T23:59:59`))}` : '';
  const sello = utc(new Date());
  const eventos = [];
  const evento = (uid, hora, titulo, detalle) => eventos.push(['BEGIN:VEVENT', `UID:entreno-plan${dieta.id}-${uid}@entreno`, `DTSTAMP:${sello}`,
    `DTSTART;TZID=${zona}:${inicio}T${hora.replace(':', '')}00`, 'DURATION:PT15M', `RRULE:FREQ=DAILY${hasta}`,
    `SUMMARY:${escICS(titulo)}`, `DESCRIPTION:${escICS(detalle)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escICS(titulo)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  let sinHora = 0;
  dieta.comidas.forEach((c, i) => {
    if (!c.hora) { sinHora++; return; }
    const detalle = c.opciones.map((o) => (c.opciones.length > 1 ? `Opción ${o.opcion}:\n` : '') + o.alimentos.map((a) => `• ${a.alimento}: ${textoCantidad(a)}`).join('\n')).join('\n\n');
    evento(`comida${i + 1}`, c.hora, `🍽 ${i + 1}.ª comida${c.momento_entreno ? ` (${MOMENTOS[c.momento_entreno].toLowerCase()})` : ''} · ${c.nombre}`, `${detalle}\n\nMárcala en Entreno → Dieta.`);
  });
  dieta.suplementos.forEach((s, i) => {
    const horas = horasDe(s);
    horas.forEach((h, k) => {
      if (h) evento(`sup${i + 1}-${k + 1}`, h, `💊 ${s.nombre}${s.cantidad !== null ? ` ${numero(Number(s.cantidad))} ${s.unidad}` : ''}${horas.length > 1 ? ` (toma ${k + 1} de ${horas.length})` : ''}`, s.momento || '');
    });
  });
  const texto = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Entreno//Alimentacion//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escICS(dieta.nombre)}`, ...eventos, 'END:VCALENDAR'].join('\r\n') + '\r\n';
  return { archivo: new File([texto], `comidas_${hoy}.ics`, { type: 'text/calendar' }), texto, eventos: eventos.length, sinHora };
}

async function entregarArchivo(archivo) {
  const tactil = navigator.maxTouchPoints > 0;
  if (tactil && navigator.canShare && navigator.canShare({ files: [archivo] })) {
    try { await navigator.share({ files: [archivo], title: archivo.name }); } catch (e) { if (e.name === 'AbortError') return false; throw e; }
    return true;
  }
  const url = URL.createObjectURL(archivo);
  const a = document.createElement('a');
  a.href = url; a.download = archivo.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

// Tarjeta de Inicio: la siguiente comida de hoy sin marcar.
export async function tarjetaSiguienteComida(esc) {
  const dieta = await dietaActiva();
  if (!dieta) return '';
  const registros = await registroDe(hoyLocal(), dieta.id);
  const { orden } = ordenDelDia(dieta, registros);
  const marcadas = new Set(registros.filter((r) => r.tipo === 'comida').map((r) => r.clave));
  const pos = orden.findIndex((o) => !marcadas.has(o));
  const ap = apego(dieta, registros);
  if (pos < 0) return `<div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Comidas de hoy</h2><span class="tenue">${ap.pct}% de apego</span></div>
      <div class="sug subir">✓ Ya marcaste las ${ap.total} comidas.</div></div>`;
  const c = dieta.comidas.find((x) => x.orden === orden[pos]);
  const lugar = dieta.comidas[pos];
  const tarde = lugar.hora && lugar.hora < horaAhora();
  return `<div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Siguiente comida</h2><span class="tenue">${ap.hechas + ap.cambios} de ${ap.total} hoy</span></div>
      <div class="sug ${tarde ? 'bajar' : 'reps'}"><b>${esc(c.nombre)}</b>${lugar.hora ? ` · ${esc(lugar.hora)}` : ''}${lugar.momento_entreno ? ` · ${MOMENTOS[lugar.momento_entreno].toLowerCase()}` : ''}${tarde ? ' · ya pasó la hora' : ''}</div>
      <button class="btn sec peq" data-ir="dieta" style="margin-top:8px">Abrir Dieta</button></div>`;
}

// v0.9.0: Pre y post-entreno dentro de la sesión. Toma las comidas cuyo LUGAR del día es pre o post-entreno
// y los suplementos que se toman antes o después de entrenar (primera toma). Se marcan igual que en Dieta.
export async function itemsEntreno() {
  const dieta = await dietaActiva();
  if (!dieta) return [];
  const fecha = hoyLocal();
  const registros = await registroDe(fecha, dieta.id);
  const { orden } = ordenDelDia(dieta, registros);
  const items = [];
  dieta.comidas.forEach((lugar, i) => {
    if (!['pre', 'post'].includes(lugar.momento_entreno)) return;
    const c = dieta.comidas.find((x) => x.orden === orden[i]);
    if (!c) return;
    const r = registros.find((x) => x.tipo === 'comida' && x.clave === c.orden);
    items.push({ momento: lugar.momento_entreno, tipo: 'comida', clave: c.orden, titulo: c.nombre, detalle: lugar.hora || '', hecha: !!r, estado: r?.estado || null });
  });
  for (const s of dieta.suplementos || []) {
    if (!tocaHoy(s, fecha)) continue;
    const m = sinAcento(s.momento);
    const momento = /antes de entren|pre.?entren/.test(m) ? 'pre' : /despues de entren|post.?entren/.test(m) ? 'post' : null;
    if (!momento) continue;
    const clave = `${s.nombre}#1`;
    items.push({ momento, tipo: 'suplemento', clave, titulo: s.nombre, detalle: s.cantidad !== null ? `${numero(Number(s.cantidad))} ${s.unidad}` : '',
      hecha: registros.some((x) => x.tipo === 'suplemento' && x.clave === clave) });
  }
  return items.sort((a, b) => (a.momento === b.momento ? 0 : a.momento === 'pre' ? -1 : 1));
}

export async function alternarItemEntreno(tipo, clave) {
  const dieta = await dietaActiva();
  if (!dieta) return;
  const fecha = hoyLocal();
  const ya = (await registroDe(fecha, dieta.id)).some((x) => x.tipo === tipo && x.clave === clave);
  if (ya) return desmarcar(dieta, fecha, tipo, clave);
  if (tipo === 'comida') {
    const c = dieta.comidas.find((x) => x.orden === clave);
    return marcar(dieta, fecha, 'comida', clave, { estado: 'hecha', opcion: 'A', nombre: c?.nombre || '', hora_real: horaAhora(), nota: '' });
  }
  return marcar(dieta, fecha, tipo, clave, { estado: 'hecha', hora_real: horaAhora() });
}

// Resumen de 8 semanas para Progreso → Dieta: apego, agua y suplementos por semana (lunes a domingo).
export async function semanasDieta(n = 8) {
  const dieta = await dietaActiva();
  if (!dieta) return null;
  const regs = (await todos('registro_comidas')).filter((r) => r.dieta_id === dieta.id);
  const hoy = new Date(`${hoyLocal()}T12:00:00`);
  const lunes = new Date(hoy); lunes.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
  const out = [];
  for (let k = n - 1; k >= 0; k--) {
    const ini = new Date(lunes); ini.setDate(lunes.getDate() - 7 * k);
    const fin = new Date(ini); fin.setDate(ini.getDate() + 6);
    const a = isoDia(ini), b = isoDia(fin);
    const sem = regs.filter((r) => a <= r.fecha && r.fecha <= b);
    const dias = [...new Set(sem.filter((r) => r.tipo === 'comida').map((r) => r.fecha))];
    const com = sem.filter((r) => r.tipo === 'comida');
    const total = dias.length * dieta.comidas.length;
    const pct = total ? Math.round(((com.filter((r) => r.estado === 'hecha').length + com.filter((r) => r.estado === 'cambios').length * 0.5) / total) * 100) : null;
    const aguas = sem.filter((r) => r.tipo === 'agua').map((r) => r.ml || 0);
    out.push({ ini: a, dias: dias.length, pct, agua: aguas.length ? Math.round(aguas.reduce((x, y) => x + y, 0) / aguas.length) : null });
  }
  return { dieta, semanas: out, metaAgua: dieta.objetivos?.agua_ml || null };
}

// Apego del día: comida hecha = 1, hecha con cambios = 0.5, no hecha o sin marcar = 0.
export function apego(dieta, registros) {
  const comidas = registros.filter((r) => r.tipo === 'comida');
  const hechas = comidas.filter((r) => r.estado === 'hecha').length;
  const cambios = comidas.filter((r) => r.estado === 'cambios').length;
  const total = dieta.comidas.length;
  return { hechas, cambios, no: comidas.filter((r) => r.estado === 'no').length, total, pct: total ? Math.round(((hechas + cambios * 0.5) / total) * 100) : 0 };
}

async function marcar(dieta, fecha, tipo, clave, datos) {
  const previos = (await registroDe(fecha, dieta.id)).filter((r) => r.tipo === tipo && r.clave === clave);
  const fila = { ...(previos[0] || {}), fecha, dieta_id: dieta.id, tipo, clave, ...datos, marcada_at: new Date().toISOString() };
  await guardar('registro_comidas', fila);
}

async function desmarcar(dieta, fecha, tipo, clave) {
  for (const r of (await registroDe(fecha, dieta.id)).filter((x) => x.tipo === tipo && x.clave === clave)) await borrar('registro_comidas', r.id);
}

// ---------- pantalla ----------
export async function pantallaAlimentacion(cual) {
  if (cual) pestana = cual;
  if (!fechaSel) fechaSel = hoyLocal();
  const dieta = await dietaActiva();
  if (!dieta && pestana === 'hoy') pestana = 'plan';
  const cab = `<div class="segmentos">
      <button data-pest="hoy" class="${pestana === 'hoy' ? 'sel' : ''}">Hoy</button>
      <button data-pest="plan" class="${pestana === 'plan' ? 'sel' : ''}">Plan</button>
    </div>`;
  if (pestana === 'hoy') await pintarHoy(dieta, cab); else await pintarPlan(dieta, cab);
}

const htmlAlimento = (a, sistema, esc) => `<li>
    <div class="ali-fila"><span class="ej-nombre">${esc(a.alimento)}</span><span class="ali-cant ${a.unidad !== 'libre' && (a.cantidad === null || a.cantidad === undefined) ? 'falta' : ''}">${esc(textoCantidad(a, sistema))}</span></div>
    ${a.nota ? `<div class="ej-detalle">📝 ${esc(a.nota)}</div>` : ''}
    ${(a.sustitutos || []).map((s) => `<div class="ej-detalle">↔ o ${esc(s.alimento)}: ${esc(textoCantidad(s, sistema))}</div>`).join('')}
  </li>`;

const ESTADOS = { hecha: '✓ Hecha', cambios: '≈ Hecha con cambios', no: '✗ No hecha' };

async function pintarHoy(dieta, cab) {
  const { vista, esc } = ctx;
  const fecha = fechaSel;
  const esHoy = fecha === hoyLocal();
  const [registros, sistema] = await Promise.all([registroDe(fecha, dieta.id), leerConfig('unidad_alimentos', 'metrico')]);
  const reg = (tipo, clave) => registros.find((r) => r.tipo === tipo && r.clave === clave);
  const ap = apego(dieta, registros);
  const faltan = pendientes(dieta).length;

  // Orden del día: puedes empezar por otra comida. La hora y el pre/post-entreno son del lugar (1.ª, 2.ª…), no de la comida.
  const { orden, cambiado } = ordenDelDia(dieta, registros);
  const lugarDe = (c) => dieta.comidas[orden.indexOf(c.orden)] || c;
  const agua = reg('agua', 'agua')?.ml || 0;
  const metaAgua = Number(dieta.objetivos?.agua_ml) || 0;
  const [uPeso, medidasDia, medidasTodas] = await Promise.all([leerConfig('unidad_peso', 'kg'), todosPorIndice('medidas', 'fecha', fecha), todos('medidas')]);
  const pesoDia = medidasDia.find((m) => m.tipo === 'peso_kg');
  const pesoPrevio = medidasTodas.filter((m) => m.tipo === 'peso_kg' && m.fecha < fecha).sort((a, b) => a.fecha.localeCompare(b.fecha)).at(-1);
  const pesoTxt = (m) => (m.unidad === uPeso && m.peso_ingresado != null ? m.peso_ingresado : Math.round((uPeso === 'lb' ? m.valor / LB : m.valor) * 10) / 10);
  const aguaTxt = (ml) => (sistema === 'eeuu' ? `${Math.round(ml / 29.5735)} oz` : `${ml} ml`);

  const comidas = orden.map((o, pos) => {
    const c = dieta.comidas.find((x) => x.orden === o);
    const lugar = dieta.comidas[pos];
    const r = reg('comida', c.orden);
    const op = r?.opcion || opcionSel[`${fecha}|${c.orden}`] || c.opciones[0].opcion;
    const opcion = c.opciones.find((o) => o.opcion === op) || c.opciones[0];
    return `<div class="tarjeta comida ${r ? `est-${r.estado}` : ''}" id="comida-${c.orden}">
      <div class="fila entre"><h2 style="margin:0">${esc(c.nombre)}</h2>
        <span class="tenue">${lugar.hora ? esc(lugar.hora) : 'sin hora'}${lugar.momento_entreno ? ` · ${MOMENTOS[lugar.momento_entreno].toLowerCase()}` : ''}</span></div>
      <div class="fila mover">
        <span class="tenue">${pos + 1}.ª del día</span>
        <button class="btn sec peq" data-acc="subir" data-c="${c.orden}" ${pos === 0 ? 'disabled' : ''} aria-label="Mover ${esc(c.nombre)} antes">▲ Antes</button>
        <button class="btn sec peq" data-acc="bajar" data-c="${c.orden}" ${pos === orden.length - 1 ? 'disabled' : ''} aria-label="Mover ${esc(c.nombre)} después">▼ Después</button>
      </div>
      ${c.opciones.length > 1 ? `<div class="unidades" style="margin-top:8px">${c.opciones.map((o) => `<button data-acc="opcion" data-c="${c.orden}" data-o="${esc(o.opcion)}" class="${o.opcion === opcion.opcion ? 'sel' : ''}" ${r ? 'disabled' : ''}>Opción ${esc(o.opcion)}</button>`).join('')}</div>` : ''}
      <ul class="lista">${opcion.alimentos.map((a) => htmlAlimento(a, sistema, esc)).join('')}</ul>
      ${r ? `<div class="marca ${r.estado}">${ESTADOS[r.estado]}${r.estado !== 'no' && r.hora_real ? ` · ${esc(r.hora_real)}` : ''}</div>
        ${r.estado !== 'no' ? `<label for="hora-${c.orden}">Hora en que comiste</label><input type="time" id="hora-${c.orden}" data-campo="hora_real" data-c="${c.orden}" value="${esc(r.hora_real || '')}">` : ''}
        <label for="nota-${c.orden}">${r.estado === 'cambios' ? 'Qué cambiaste' : r.estado === 'no' ? 'Motivo (opcional)' : 'Nota (opcional)'}</label>
        <input id="nota-${c.orden}" data-campo="nota" data-c="${c.orden}" value="${esc(r.nota || '')}" placeholder="${r.estado === 'cambios' ? 'Ej. pollo en vez de bistec' : ''}">
        <button class="btn sec peq" style="margin-top:10px" data-acc="deshacer" data-c="${c.orden}">Quitar la marca</button>`
    : `<div class="fila marcar">
        <button class="btn" data-acc="hecha" data-c="${c.orden}">✓ Hecha</button>
        <button class="btn sec" data-acc="cambios" data-c="${c.orden}">≈ Con cambios</button>
        <button class="btn sec" data-acc="no" data-c="${c.orden}">✗ No</button>
      </div>`}
    </div>`;
  }).join('');

  const tomas = (lista, tipo) => lista.filter((s) => tocaHoy(s, fecha)).map((s) => `<li>
      <div class="ali-fila"><div><div class="ej-nombre">${esc(s.nombre)}</div>
        <div class="ej-detalle">${esc([s.cantidad !== null ? `${numero(Number(s.cantidad))} ${s.unidad}` : '', s.momento, horasDe(s).filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</div></div>
      <div class="tomas">${Array.from({ length: s.veces_al_dia }, (_, k) => {
        const clave = `${s.nombre}#${k + 1}`;
        return `<button data-acc="toma" data-tipo="${tipo}" data-clave="${esc(clave)}" class="${reg(tipo, clave) ? 'sel' : ''}" aria-label="${esc(s.nombre)} toma ${k + 1}">✓</button>`;
      }).join('')}</div></div></li>`).join('');
  const htmlSup = tomas(dieta.suplementos, 'suplemento');

  vista.innerHTML = `${cab}
    <div class="tarjeta">
      <div class="fila entre">
        <button class="btn sec peq" data-acc="dia" data-d="-1" aria-label="Día anterior">◀</button>
        <b>${esHoy ? 'Hoy' : esc(fechaLarga(fecha))}</b>
        <button class="btn sec peq" data-acc="dia" data-d="1" aria-label="Día siguiente" ${esHoy ? 'disabled' : ''}>▶</button>
      </div>
      <div class="kpis">
        <div><b>${ap.hechas + ap.cambios}/${ap.total}</b><span>comidas</span></div>
        <div><b>${ap.pct}%</b><span>apego</span></div>
        <div><b>${ap.cambios}</b><span>con cambios</span></div>
      </div>
      <p class="tenue" style="margin:0">${esc(dieta.nombre)}</p>
      ${faltan ? `<div class="sug mantener">Faltan ${faltan} dato${faltan === 1 ? '' : 's'} del plan (horas o cantidades). <button class="btn peq" data-pest="plan" style="margin-top:6px">Completar en Plan</button></div>` : ''}
      ${cambiado ? `<div class="sug reps">Cambiaste el orden de ${esHoy ? 'hoy' : 'este día'}. <button class="btn sec peq" data-acc="orden-plan" style="margin-top:6px">Volver al orden del plan</button></div>` : ''}
    </div>
    ${comidas}
    <div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Agua</h2>
        <span class="tenue" id="agua-txt">${aguaTxt(agua)}${metaAgua ? ` de ${aguaTxt(metaAgua)}` : ''}</span></div>
      ${metaAgua ? `<div class="avance"><i style="width:${Math.min(100, Math.round((agua / metaAgua) * 100))}%"></i></div>` : '<p class="tenue" style="margin:4px 0 0">Sin meta: ponla en Plan → Meta de agua.</p>'}
      <div class="fila tres">
        <button class="btn sec" data-acc="agua" data-ml="250">+ 250 ml</button>
        <button class="btn sec" data-acc="agua" data-ml="500">+ 500 ml</button>
        <button class="btn sec" data-acc="agua" data-ml="-250" ${agua ? '' : 'disabled'}>− 250</button>
      </div>
    </div>
    <div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Peso corporal</h2>
        <span class="tenue">${pesoPrevio ? `Anterior: ${pesoTxt(pesoPrevio)} ${uPeso} (${esc(pesoPrevio.fecha.slice(8))}/${esc(pesoPrevio.fecha.slice(5, 7))})` : ''}</span></div>
      <div class="fila" style="flex-wrap:nowrap;margin-top:8px">
        <input type="number" inputmode="decimal" step="any" min="0" id="peso-dia" value="${pesoDia ? pesoTxt(pesoDia) : ''}" placeholder="Peso de ${esHoy ? 'hoy' : 'ese día'} en ${uPeso}" aria-label="Peso corporal en ${uPeso}">
        <button class="btn" data-acc="peso" style="flex:none">Guardar</button>
      </div>
    </div>
    ${htmlSup ? `<div class="tarjeta"><h2>Suplementos</h2><ul class="lista">${htmlSup}</ul></div>` : ''}`;

  const comidaDe = (el) => dieta.comidas.find((c) => c.orden === Number(el.dataset.c));
  vista.onclick = async (ev) => {
    const pest = ev.target.closest('[data-pest]');
    if (pest) return pantallaAlimentacion(pest.dataset.pest);
    const b = ev.target.closest('[data-acc]');
    if (!b) return;
    const acc = b.dataset.acc;
    try {
      if (acc === 'dia') {
        const nueva = mover(fecha, Number(b.dataset.d));
        if (nueva > hoyLocal()) return;
        fechaSel = nueva;
        return pantallaAlimentacion();
      }
      if (acc === 'opcion') { opcionSel[`${fecha}|${b.dataset.c}`] = b.dataset.o; return pantallaAlimentacion(); }
      if (acc === 'toma') {
        if (b.classList.contains('sel')) await desmarcar(dieta, fecha, b.dataset.tipo, b.dataset.clave);
        else await marcar(dieta, fecha, b.dataset.tipo, b.dataset.clave, { estado: 'hecha', hora_real: esHoy ? horaAhora() : null });
        b.classList.toggle('sel');
        return;
      }
      if (acc === 'orden-plan') { await desmarcar(dieta, fecha, 'orden', 'orden'); return pantallaAlimentacion(); }
      if (acc === 'agua') {
        const ml = Math.max(0, agua + Number(b.dataset.ml));
        if (ml) await marcar(dieta, fecha, 'agua', 'agua', { ml }); else await desmarcar(dieta, fecha, 'agua', 'agua');
        return pantallaAlimentacion();
      }
      if (acc === 'peso') {
        const txt = ctx.$('#peso-dia').value.trim().replace(',', '.');
        if (txt === '') {
          if (pesoDia) { await borrar('medidas', pesoDia.id); ctx.aviso('Peso borrado.'); return pantallaAlimentacion(); }
          return ctx.aviso('Escribe tu peso.', 'error');
        }
        const v = Number(txt);
        if (!(v > 20 && v < 700)) return ctx.aviso('Revisa el peso: no parece válido.', 'error');
        await guardar('medidas', { ...(pesoDia || {}), fecha, tipo: 'peso_kg', valor: Math.round((uPeso === 'lb' ? v * LB : v) * 100) / 100,
          peso_ingresado: v, unidad: uPeso, fuente: 'manual', capturado_at: new Date().toISOString() });
        ctx.aviso(`Peso guardado: ${v} ${uPeso}.`);
        return pantallaAlimentacion();
      }
      const c = comidaDe(b);
      if (!c) return;
      if (acc === 'subir' || acc === 'bajar') {
        const i = orden.indexOf(c.orden);
        const j = acc === 'subir' ? i - 1 : i + 1;
        if (j < 0 || j >= orden.length) return;
        const nuevo = orden.slice();
        [nuevo[i], nuevo[j]] = [nuevo[j], nuevo[i]];
        const igualAlPlan = nuevo.every((o, k) => o === dieta.comidas[k].orden);
        if (igualAlPlan) await desmarcar(dieta, fecha, 'orden', 'orden'); else await marcar(dieta, fecha, 'orden', 'orden', { valor: nuevo });
        await pantallaAlimentacion();
        document.getElementById(`comida-${c.orden}`)?.scrollIntoView({ block: 'center' });
        return;
      }
      if (acc === 'deshacer') { await desmarcar(dieta, fecha, 'comida', c.orden); return pantallaAlimentacion(); }
      if (['hecha', 'cambios', 'no'].includes(acc)) {
        const op = opcionSel[`${fecha}|${c.orden}`] || c.opciones[0].opcion;
        // En un día pasado no se inventa la hora: se toma la del plan y la puedes corregir.
        await marcar(dieta, fecha, 'comida', c.orden, { estado: acc, opcion: op, nombre: c.nombre, lugar: orden.indexOf(c.orden) + 1, hora_plan: lugarDe(c).hora || null, momento_entreno: lugarDe(c).momento_entreno || null, hora_real: acc === 'no' ? null : (esHoy ? horaAhora() : lugarDe(c).hora || null), nota: '' });
        await pantallaAlimentacion();
        if (acc === 'cambios') ctx.$(`#nota-${c.orden}`)?.focus();
      }
    } catch (e) {
      ctx.aviso(`No se pudo guardar: ${e.message}`, 'error');
      registrarError('alimentacion', e.message, e.stack);
    }
  };
  vista.onchange = async (ev) => {
    const el = ev.target.closest('[data-campo]');
    if (!el) return;
    try {
      const r = (await registroDe(fecha, dieta.id)).find((x) => x.tipo === 'comida' && x.clave === Number(el.dataset.c));
      if (!r) return;
      await guardar('registro_comidas', { ...r, [el.dataset.campo]: el.value.trim() });
      if (el.dataset.campo === 'hora_real') pantallaAlimentacion();
    } catch (e) {
      ctx.aviso(`No se pudo guardar: ${e.message}`, 'error');
      registrarError('alimentacion', e.message, e.stack);
    }
  };
}

// ---------- Plan: importar, elegir y completar ----------
const leerRuta = (obj, ruta) => ruta.split('.').reduce((o, k) => o?.[k], obj);

async function pintarPlan(dieta, cab) {
  const { vista, esc } = ctx;
  const dietas = (await todos('dietas')).sort((a, b) => (b.activa - a.activa) || a.nombre.localeCompare(b.nombre));
  const origen = (o) => `<span class="etiqueta ${esc(String(o).toLowerCase())}">${o === 'IA' ? 'IA' : o === 'coach' ? 'Coach' : 'Propia'}</span>`;
  const selUnidad = (ruta, valor) => `<select data-ruta="${ruta}" aria-label="Unidad">${[...new Set([...UNIDADES, valor].filter(Boolean))].map((u) => `<option ${u === valor ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`;
  const filaAlimento = (a, ruta) => {
    const falta = a.unidad !== 'libre' && (a.cantidad === null || a.cantidad === undefined);
    return `<div class="plan-ali ${falta || a.duda ? 'pend' : ''}">
      <div class="ej-nombre">${esc(a.alimento)}</div>
      <div class="plan-campos">
        <input type="number" inputmode="decimal" step="any" min="0" data-ruta="${ruta}.cantidad" value="${a.cantidad ?? ''}" placeholder="${a.unidad === 'libre' ? 'libre' : 'cantidad'}" aria-label="Cantidad de ${esc(a.alimento)}">
        ${selUnidad(`${ruta}.unidad`, a.unidad)}
      </div>
      ${a.duda ? `<div class="duda">⚠ ${esc(a.duda)} <button class="btn sec peq" data-acc="ok-duda" data-ruta="${ruta}">Está bien así</button></div>` : ''}
    </div>`;
  };
  const filaSup = (s, ruta, conDias) => `<div class="plan-ali ${s.duda ? 'pend' : ''}">
      <div class="ej-nombre">${esc(s.nombre)}</div>
      <div class="ej-detalle">${esc([s.momento, conDias && Array.isArray(s.dias) ? s.dias.join(' y ') : ''].filter(Boolean).join(' · '))}</div>
      <div class="plan-campos">
        <label>Cantidad<input type="number" inputmode="decimal" step="any" min="0" data-ruta="${ruta}.cantidad" value="${s.cantidad ?? ''}"></label>
        <label>Veces al día<input type="number" inputmode="numeric" step="1" min="1" max="6" data-ruta="${ruta}.veces_al_dia" value="${s.veces_al_dia}"></label>
      </div>
      <div class="plan-campos">
        ${s.horas.map((h, k) => `<label>${s.horas.length > 1 ? `Hora de la toma ${k + 1}` : 'Hora'}<input type="time" data-ruta="${ruta}.horas.${k}" value="${esc(h || '')}"></label>`).join('')}
      </div>
      ${s.duda ? `<div class="duda">⚠ ${esc(s.duda)} <button class="btn sec peq" data-acc="ok-duda" data-ruta="${ruta}">Está bien así</button></div>` : ''}
    </div>`;

  let editor = '';
  if (dieta) {
    for (const s of dieta.suplementos) s.horas = horasDe(s);
    const faltan = pendientes(dieta);
    editor = `
    <div class="tarjeta"><div class="fila entre"><h2 style="margin:0">${esc(dieta.nombre)}</h2>${origen(dieta.origen)}</div>
      <p class="tenue" id="pend">${faltan.length ? `Faltan ${faltan.length} datos por completar. Están marcados en naranja.` : '✅ Plan completo.'}</p>
      <p class="tenue">Lo que cambies aquí se guarda al momento y solo afecta a este plan.</p>
      <div class="plan-campos">
        <label>Vigente desde<input type="date" data-ruta="vigente_desde" value="${esc(dieta.vigente_desde || '')}"></label>
        <label>Vigente hasta<input type="date" data-ruta="vigente_hasta" value="${esc(dieta.vigente_hasta || '')}"></label>
        <label>Meta de agua (ml al día)<input type="number" inputmode="numeric" step="50" min="0" data-ruta="objetivos.agua_ml" value="${dieta.objetivos?.agua_ml ?? ''}" placeholder="Ej. 3000"></label>
      </div>
    </div>
    <div class="tarjeta"><h2>Recordatorios en Google Calendar</h2>
      <p class="tenue">La app no puede avisarte sola. Este archivo crea un evento diario con aviso por cada comida con hora${dieta.vigente_hasta ? `, hasta el ${esc(dieta.vigente_hasta)}` : ''}. Si cambias las horas, genera otro: reemplaza a los anteriores.</p>
      <button class="btn ancho" data-acc="ics">Crear archivo de recordatorios</button>
      <p class="tenue" style="margin-bottom:0">Guárdalo en Google Drive → ENTRENAMIENTO → DIETAS. Se importa desde la PC en Google Calendar → Configuración → Importar y exportar.</p>
    </div>
    ${dieta.comidas.map((c, i) => `<div class="tarjeta"><h2>${esc(c.nombre)}</h2>
      <div class="plan-campos ${c.hora ? '' : 'pend'}">
        <label>Hora<input type="time" data-ruta="comidas.${i}.hora" value="${esc(c.hora || '')}"></label>
        <label>Entreno<select data-ruta="comidas.${i}.momento_entreno">${Object.entries(MOMENTOS).map(([k, t]) => `<option value="${k}" ${(c.momento_entreno || '') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      </div>
      ${c.opciones.map((o, j) => `${c.opciones.length > 1 ? `<h3>Opción ${esc(o.opcion)}</h3>` : ''}
        ${o.alimentos.map((a, k) => filaAlimento(a, `comidas.${i}.opciones.${j}.alimentos.${k}`)
          + (a.sustitutos || []).map((s, m) => `<div class="sust"><span class="tenue">o en su lugar</span>${filaAlimento(s, `comidas.${i}.opciones.${j}.alimentos.${k}.sustitutos.${m}`)}</div>`).join('')).join('')}`).join('')}
    </div>`).join('')}
    ${dieta.suplementos.length ? `<div class="tarjeta"><h2>Suplementos</h2>${dieta.suplementos.map((s, i) => filaSup(s, `suplementos.${i}`, false)).join('')}</div>` : ''}`;
  }

  vista.innerHTML = `${cab}
    <div class="tarjeta"><h2>Importar plan</h2>
      <p class="tenue">Elige el archivo <b>dieta_….json</b> desde Archivos → Google Drive → ENTRENAMIENTO → DIETAS → _por_cargar.</p>
      <input type="file" id="archivo-dieta" accept="application/json,.json">
    </div>
    ${dietas.length > 1 ? `<div class="tarjeta"><h2>Planes cargados</h2><ul class="lista">${dietas.map((d) => `<li><div class="ali-fila"><div><div class="ej-nombre">${esc(d.nombre)}</div>
        <div class="ej-detalle">${d.comidas.length} comidas${d.vigente_desde ? ` · desde ${esc(d.vigente_desde)}` : ''}</div></div>
        ${d.activa ? '<span class="etiqueta activa">En uso</span>' : `<button class="btn peq" data-acc="usar" data-id="${d.id}">Usar este plan</button>`}</div></li>`).join('')}</ul></div>` : ''}
    ${dietas.length ? '' : '<p class="tenue">Todavía no hay ningún plan de alimentación.</p>'}
    ${editor}`;

  ctx.$('#archivo-dieta').onchange = async (ev) => {
    try {
      const a = await ctx.leerArchivo(ev.target);
      if (!a) return;
      const r = await importarDieta(JSON.parse(a.texto), a.nombre);
      ctx.aviso(`${r.reemplazada ? 'Actualizado' : 'Importado'}: ${r.comidas} comidas y ${r.suplementos} suplementos${r.pendientes ? `. Faltan ${r.pendientes} datos por completar.` : '.'}`);
      pantallaAlimentacion('plan');
    } catch (e) {
      ctx.aviso(`No se pudo importar: ${e.message}`, 'error');
      registrarError('alimentacion', e.message, e.stack);
      ev.target.value = '';
    }
  };
  vista.onclick = async (ev) => {
    const pest = ev.target.closest('[data-pest]');
    if (pest) return pantallaAlimentacion(pest.dataset.pest);
    const b = ev.target.closest('[data-acc]');
    if (!b) return;
    try {
      if (b.dataset.acc === 'ics' && dieta) {
        // Se arma sin esperas antes de compartir: iOS solo abre Compartir si viene directo del toque.
        const r = armarICS(dieta);
        if (!r.eventos) return ctx.aviso('Primero pon la hora de tus comidas.', 'error');
        if (await entregarArchivo(r.archivo)) ctx.aviso(`Archivo con ${r.eventos} recordatorios diarios${r.sinHora ? ` (${r.sinHora} comidas sin hora quedaron fuera)` : ''}.`);
        return;
      }
      if (b.dataset.acc === 'usar') {
        const d = dietas.find((x) => x.id === Number(b.dataset.id));
        if (await ctx.confirmar(`¿Usar "${d.nombre}"? El registro de los días anteriores se conserva.`, 'Usar')) {
          await activarDieta(d.id);
          ctx.aviso('Plan en uso cambiado.');
          pantallaAlimentacion('plan');
        }
      }
      if (b.dataset.acc === 'ok-duda' && dieta) {
        delete leerRuta(dieta, b.dataset.ruta).duda;
        await guardar('dietas', dieta);
        pantallaAlimentacion('plan');
      }
    } catch (e) {
      ctx.aviso(`No se pudo guardar: ${e.message}`, 'error');
      registrarError('alimentacion', e.message, e.stack);
    }
  };
  vista.onchange = async (ev) => {
    const el = ev.target.closest('[data-ruta]');
    if (!el || !dieta) return;
    try {
      const partes = el.dataset.ruta.split('.');
      const campo = partes.pop();
      const obj = partes.length ? leerRuta(dieta, partes.join('.')) : dieta;
      let v = el.value.trim();
      if (el.type === 'number') {
        v = v === '' ? null : Number(v.replace(',', '.'));
        if (v !== null && !(v >= 0)) { ctx.aviso('Escribe un número válido.', 'error'); return; }
        if (campo === 'veces_al_dia') v = Math.min(6, Math.max(1, Math.round(v || 1)));
        if (campo === 'agua_ml' && !dieta.objetivos) dieta.objetivos = {};
      } else if (v === '') v = null;
      obj[campo] = v;
      // Al corregir un dato a mano, deja de estar en duda.
      if ((campo === 'cantidad' || campo === 'unidad') && obj.duda) delete obj.duda;
      if (campo === 'veces_al_dia') {
        // Cambió el número de tomas: se vuelve a pintar para mostrar una hora por toma.
        obj.horas = horasDe(obj);
        await guardar('dietas', dieta);
        return pantallaAlimentacion('plan');
      }
      if (partes.at(-1) === 'horas') delete leerRuta(dieta, partes.slice(0, -1).join('.')).hora;
      await guardar('dietas', dieta);
      const faltan = pendientes(dieta).length;
      ctx.$('#pend').textContent = faltan ? `Faltan ${faltan} datos por completar. Están marcados en naranja.` : '✅ Plan completo.';
      const caja = el.closest('.plan-ali, .plan-campos');
      if (campo === 'hora' && partes[0] === 'comidas') caja?.classList.toggle('pend', !v);
      if (campo === 'cantidad' || campo === 'unidad') {
        const duda = caja?.closest('.plan-ali')?.querySelector('.duda');
        duda?.remove();
        caja?.closest('.plan-ali')?.classList.toggle('pend', obj.unidad !== 'libre' && obj.cantidad === null);
      }
    } catch (e) {
      ctx.aviso(`No se pudo guardar: ${e.message}`, 'error');
      registrarError('alimentacion', e.message, e.stack);
    }
  };
}

// Preferencia de unidades para los alimentos (Ajustes).
export const leerSistema = () => leerConfig('unidad_alimentos', 'metrico');
export const guardarSistema = (s) => escribirConfig('unidad_alimentos', s === 'eeuu' ? 'eeuu' : 'metrico');
