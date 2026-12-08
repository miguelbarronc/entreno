// Fase 3: reglas de progresión y sugerencias de peso.
// Base: la regla del coach («al completar el máximo del rango en todas las series con buena forma, sube»)
// + doble progresión + ajuste por RIR + detección de estancamiento.
// Las sugerencias siempre quedan dentro del rango de repeticiones que marca la rutina.
import { todos, guardar, transaccion, normalizar } from './db.js';

const LB = 0.45359237;
const deKg = (v, u) => (u === 'lb' ? Math.round((v / LB) * 2) / 2 : Math.round(v * 100) / 100);
const pesoEn = (s, u) => (s.unidad === u && s.peso_ingresado != null ? s.peso_ingresado : deKg(s.peso_kg, u));
export const incEn = (incKg, u) => (u === 'kg' ? incKg : incKg <= 1.25 ? 2.5 : incKg <= 2.5 ? 5 : 10);
const redondearA = (v, paso) => Math.max(0, Math.round(Math.round(v / paso) * paso * 100) / 100);
const rirDe = (s) => (s.rir === null || s.rir === undefined ? 2 : s.rir);

const objetivoSerie = (e, j) => (Array.isArray(e.reps_por_serie)
  ? { min: e.reps_por_serie[j] ?? e.reps_por_serie.at(-1), max: e.reps_por_serie[j] ?? e.reps_por_serie.at(-1) }
  : { min: e.reps_min, max: e.reps_max });

// Una sesión «falló» si 2 o más series quedaron al fallo (RIR 0) o por debajo del mínimo del rango.
function fallida(series, e) {
  return series.filter((s, j) => rirDe(s) === 0 || s.reps < objetivoSerie(e, j).min).length >= 2;
}

/**
 * Sugerencia para un ejercicio del plan.
 * @param e        ejercicio del plan (series, reps_min/max o reps_por_serie)
 * @param sesiones series efectivas de sesiones anteriores, la más reciente primero: [[serie...], ...]
 * @param u        unidad de la sesión ('kg' | 'lb')
 * @param incKg    incremento mínimo del ejercicio en kg (catálogo)
 */
export function sugerir(e, sesiones, u, incKg, opciones = {}) {
  if (e.calentamiento || !sesiones.length || !sesiones[0].length) return null;
  const ult = sesiones[0];
  const inc = incEn(incKg, u);
  const n = e.series;
  const pesoUlt = (j) => pesoEn(ult[Math.min(j, ult.length - 1)], u);
  const completas = ult.length >= n;
  const maxRango = Array.isArray(e.reps_por_serie) ? null : e.reps_max;

  const alcanzaMax = completas && ult.slice(0, n).every((s, j) => s.reps >= objetivoSerie(e, j).max && rirDe(s) >= 1);
  const facil = completas && ult.slice(0, n).every((s, j) => rirDe(s) >= 3 && s.reps >= objetivoSerie(e, j).min);
  const falla = fallida(ult, e);
  const fallaPrev = sesiones[1] ? fallida(sesiones[1], e) : false;

  let tipo, motivo, pesos, reps;
  const base = Array.from({ length: n }, (_, j) => pesoUlt(j));
  const repsMin = Array.from({ length: n }, (_, j) => objetivoSerie(e, j).min);

  if (falla && fallaPrev) {
    tipo = 'bajar';
    pesos = base.map((p) => redondearA(p * 0.95, inc));
    reps = repsMin;
    motivo = '2 sesiones seguidas al fallo o bajo el mínimo: baja 5 % y reconstruye.';
  } else if (falla) {
    tipo = 'mantener';
    pesos = base;
    reps = Array.from({ length: n }, (_, j) => Math.max(objetivoSerie(e, j).min, Math.min(objetivoSerie(e, j).max, ult[j]?.reps ?? objetivoSerie(e, j).min)));
    motivo = 'La vez pasada llegaste al fallo o quedaste bajo el mínimo: mismo peso, cuida la técnica.';
  } else if ((alcanzaMax || facil) && opciones.frenar) {
    // Disposición del día baja (sueño, VFC o FC en reposo): te tocaba subir, pero hoy se mantiene.
    tipo = 'mantener';
    pesos = base;
    reps = Array.from({ length: n }, (_, j) => objetivoSerie(e, j).max);
    motivo = `Te tocaba subir, pero hoy ${opciones.motivoFreno || 'tu recuperación está baja'}: mantén el peso y repite las reps.`;
  } else if (alcanzaMax || facil) {
    tipo = 'subir';
    pesos = base.map((p) => redondearA(p + inc, inc));
    reps = repsMin;
    motivo = alcanzaMax
      ? `Completaste ${maxRango ? `${maxRango} reps` : 'las reps objetivo'} en todas las series: sube ${inc} ${u} (regla del coach).`
      : `Todas las series con RIR 3 o más: te sobró fuerza, sube ${inc} ${u}.`;
  } else {
    tipo = 'reps';
    pesos = base;
    reps = Array.from({ length: n }, (_, j) => {
      const o = objetivoSerie(e, j);
      return Math.max(o.min, Math.min(o.max, (ult[j]?.reps ?? o.min) + 1));
    });
    motivo = maxRango
      ? `Mismo peso: busca +1 rep por serie hasta llegar a ${maxRango} en todas.`
      : 'Mismo peso: completa las reps objetivo de cada serie.';
  }
  return { origen: 'App', tipo, motivo, pesos, reps, unidad: u, estancado: estancamiento(sesiones) };
}

// Estancado: en las últimas 3 sesiones no superó el mejor máximo estimado NI el mejor volumen de antes.
export function estancamiento(sesiones) {
  if (sesiones.length < 4) return false;
  const e1 = (ss) => Math.max(0, ...ss.map((s) => s.e1rm_kg || 0));
  const vol = (ss) => ss.reduce((t, s) => t + s.peso_kg * s.reps, 0);
  const antes = sesiones.slice(3);
  const mejorE1 = Math.max(...antes.map(e1));
  const mejorVol = Math.max(...antes.map(vol));
  return sesiones.slice(0, 3).every((ss) => e1(ss) <= mejorE1 && vol(ss) <= mejorVol);
}

// ---------- sugerencias de la IA (archivo sugerencias_AAAA-MM-DD.json) ----------
// Formato:
// { "formato": "sugerencias_v1", "generado": "2026-12-10", "unidad": "lb",
//   "sugerencias": [ { "ejercicio": "Press militar con mancuernas sentado", "peso": 50, "reps": 9, "motivo": "..." } ] }
// "reps" puede ser un número o una lista por serie; "peso" puede ser número o lista.
export async function importarSugerenciasIA(datos) {
  if (datos?.formato !== 'sugerencias_v1' || !Array.isArray(datos.sugerencias)) throw new Error('El archivo no es de sugerencias (se esperaba "sugerencias_v1").');
  const u = datos.unidad === 'lb' ? 'lb' : 'kg';
  const catalogo = await todos('ejercicios');
  const porNombre = new Map(catalogo.map((c) => [c.nombre_norm, c]));
  const noEncontrados = [];
  let cargadas = 0;
  const ahora = new Date().toISOString();
  await transaccion(['sugerencias'], async (tx) => {
    const previas = await tx.getAll('sugerencias');
    for (const s of datos.sugerencias) {
      const ej = porNombre.get(normalizar(s.ejercicio));
      if (!ej) { noEncontrados.push(s.ejercicio); continue; }
      // Una sugerencia IA nueva reemplaza a la pendiente del mismo ejercicio.
      for (const p of previas.filter((x) => x.origen === 'IA' && x.estado === 'pendiente' && x.ejercicio_id === ej.id)) {
        await tx.put('sugerencias', { ...p, estado: 'reemplazada' });
      }
      await tx.put('sugerencias', {
        fecha: datos.generado || ahora.slice(0, 10), creada_at: ahora, origen: 'IA', estado: 'pendiente',
        ejercicio_id: ej.id, ejercicio: ej.nombre,
        propuesta: { peso: s.peso, reps: s.reps, unidad: s.unidad === 'lb' || s.unidad === 'kg' ? s.unidad : u },
        motivo: s.motivo || 'Sugerencia de la IA',
      });
      cargadas++;
    }
  });
  return { cargadas, noEncontrados };
}

// v0.9.0: sugerencias pegadas desde el chat de la IA. Acepta la respuesta completa: busca el bloque JSON
// (con o sin ```json) que traiga "sugerencias_v1" y lo lee.
export function extraerSugerencias(texto) {
  const t = String(texto || '');
  const candidatos = [];
  for (const m of t.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidatos.push(m[1]);
  const ini = t.indexOf('{'), fin = t.lastIndexOf('}');
  if (ini >= 0 && fin > ini) candidatos.push(t.slice(ini, fin + 1));
  for (const c of candidatos) {
    try {
      const d = JSON.parse(c.trim());
      if (d?.formato === 'sugerencias_v1') return d;
    } catch (_) { /* sigue con el siguiente */ }
  }
  throw new Error('No encontré el bloque de sugerencias (formato "sugerencias_v1") en lo que pegaste.');
}

// v0.9.0: bloque de entrenamiento (mesociclo). config 'mesociclo' = { inicio: lunes AAAA-MM-DD, semanas: N }.
// La última semana de cada bloque es de descarga; al terminarla empieza otro bloque igual.
export function calcularBloque(meso, fechaIso) {
  if (!meso?.inicio || !(meso.semanas >= 2)) return null;
  const d0 = new Date(`${meso.inicio}T12:00:00`), d = new Date(`${fechaIso}T12:00:00`);
  const dias = Math.round((d - d0) / 86400000);
  if (dias < 0) return null;
  const semana = (Math.floor(dias / 7) % meso.semanas) + 1;
  return { semana, de: meso.semanas, descarga: semana === meso.semanas, bloque: Math.floor(dias / 7 / meso.semanas) + 1 };
}

export async function estadoBloque(fechaIso) {
  const fila = (await todos('config')).find((c) => c.clave === 'mesociclo');
  return calcularBloque(fila?.valor, fechaIso);
}

export async function sugerenciasIAPendientes() {
  return (await todos('sugerencias')).filter((s) => s.origen === 'IA' && s.estado === 'pendiente');
}

// Convierte una sugerencia IA guardada al formato de sugerir(), en la unidad de la sesión.
export function desdeIA(sIA, e, u) {
  const p = sIA.propuesta;
  const conv = (v) => (p.unidad === u ? Number(v) : deKg(p.unidad === 'lb' ? Number(v) * LB : Number(v), u));
  const lista = (v) => Array.from({ length: e.series }, (_, j) => (Array.isArray(v) ? v[Math.min(j, v.length - 1)] : v));
  return {
    origen: 'IA', tipo: 'ia', motivo: sIA.motivo, sugerencia_id: sIA.id, unidad: u, estancado: false,
    pesos: lista(p.peso).map(conv), reps: lista(p.reps).map(Number),
  };
}

// Al cerrar la sesión: deja registro de cada sugerencia y si la seguiste.
export async function registrarResultado(sesion, sugerencias, seriesPorPlan) {
  const ahora = new Date().toISOString();
  for (const [i, sg] of Object.entries(sugerencias || {})) {
    if (!sg) continue;
    const hechas = seriesPorPlan[i] || [];
    let estado = 'omitida';
    if (hechas.length) {
      const p0 = hechas[0].unidad === sg.unidad ? hechas[0].peso_ingresado : deKg(hechas[0].peso_kg, sg.unidad);
      estado = Math.abs(p0 - sg.pesos[0]) < 0.01 ? 'aceptada' : 'modificada';
    }
    if (sg.origen === 'IA' && sg.sugerencia_id) {
      const todas = await todos('sugerencias');
      const fila = todas.find((x) => x.id === sg.sugerencia_id);
      if (fila && hechas.length) await guardar('sugerencias', { ...fila, estado, sesion_id: sesion.id, resuelta_at: ahora });
    } else {
      await guardar('sugerencias', {
        fecha: sesion.fecha, creada_at: ahora, origen: 'App', estado, sesion_id: sesion.id,
        ejercicio_id: sesion.plan[i].ejercicio_id, ejercicio: sesion.plan[i].nombre,
        propuesta: { peso: sg.pesos, reps: sg.reps, unidad: sg.unidad }, motivo: sg.motivo, tipo: sg.tipo,
      });
    }
  }
}
