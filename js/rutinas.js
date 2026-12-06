// Importación de rutinas (formato rutina_v1 generado en la PC a partir de lo que manda el coach).
import { todos, transaccion, normalizar, escribirConfig } from './db.js';

const ORIGENES = ['coach', 'IA', 'propia'];

export function validarRutina(r) {
  const errores = [];
  if (!r || typeof r !== 'object') return ['El archivo no contiene una rutina.'];
  if (r.formato !== 'rutina_v1') errores.push('Formato desconocido (se esperaba "rutina_v1").');
  if (!r.nombre) errores.push('Falta el nombre de la rutina.');
  if (!ORIGENES.includes(r.origen)) errores.push(`Origen inválido: ${r.origen}.`);
  if (!Array.isArray(r.dias) || !r.dias.length) errores.push('La rutina no tiene días.');
  const bloques = r.bloques_reutilizables || {};
  for (const d of r.dias || []) {
    for (const e of d.ejercicios || []) {
      if (e.bloque && !bloques[e.bloque]) errores.push(`Día ${d.numero}: el bloque "${e.bloque}" no existe.`);
      if (!e.bloque && !e.nombre) errores.push(`Día ${d.numero}: hay un ejercicio sin nombre.`);
      if (!e.bloque && !(e.series > 0)) errores.push(`Día ${d.numero}: "${e.nombre}" no tiene series.`);
    }
  }
  const numeros = new Set((r.dias || []).map((d) => d.numero));
  for (const s of r.secuencia?.sesiones || []) {
    if (!numeros.has(s.dia)) errores.push(`La secuencia usa el día ${s.dia}, que no existe.`);
  }
  return errores;
}

function descansoDe(nombre, descansos) {
  if (!descansos) return 90;
  const largos = new Set((descansos.ejercicios_120_seg || []).map(normalizar));
  return largos.has(normalizar(nombre)) ? (descansos.press_y_remos_seg || 120) : (descansos.resto_seg_max || 90);
}

// Sustituye los bloques (ej. CORE) por sus ejercicios y deja el orden consecutivo.
function expandirDia(dia, bloques) {
  const salida = [];
  for (const e of dia.ejercicios || []) {
    if (e.bloque) {
      for (const b of bloques[e.bloque]) salida.push({ ...b, bloque: e.bloque });
    } else {
      salida.push({ ...e });
    }
  }
  return salida.map((e, i) => ({ ...e, orden: i + 1 }));
}

export async function importarRutina(r, archivo = '') {
  const errores = validarRutina(r);
  if (errores.length) throw new Error(errores.join('\n'));

  const bloques = r.bloques_reutilizables || {};
  const ahora = new Date().toISOString();

  return transaccion(['ejercicios', 'rutinas'], async (tx) => {
    let nuevos = 0;
    let totalEjercicios = 0;
    const dias = [];

    for (const d of r.dias) {
      const ejercicios = [];
      for (const e of expandirDia(d, bloques)) {
        const norm = normalizar(e.nombre);
        let ej = await tx.porIndice('ejercicios', 'nombre_norm', norm);
        if (!ej) {
          const nuevo = {
            nombre: e.nombre, nombre_norm: norm, grupo: e.grupo || 'otro', equipo: 'otro',
            tipo: 'accesorio', incremento_kg: 2.5, activo: true, origen: 'rutina', creado_at: ahora,
          };
          nuevo.id = await tx.put('ejercicios', nuevo);
          ej = nuevo;
          nuevos++;
        }
        totalEjercicios++;
        ejercicios.push({
          ...e,
          ejercicio_id: ej.id,
          descanso_seg: e.calentamiento ? 60 : descansoDe(e.nombre, r.descansos),
        });
      }
      dias.push({ numero: d.numero, nombre: d.nombre, origen: d.origen || r.origen, ejercicios });
    }

    const secuencia = r.secuencia?.sesiones?.length
      ? r.secuencia.sesiones
      : r.dias.map((d, i) => ({ posicion: i + 1, dia: d.numero, etiqueta: d.nombre }));

    // Si ya existe una rutina con el mismo nombre y origen, se reemplaza (conserva su id y si estaba activa).
    const rutinas = await tx.getAll('rutinas');
    const previa = rutinas.find((x) => x.nombre === r.nombre && x.origen === r.origen);
    const hayActiva = rutinas.some((x) => x.activa);

    const fila = {
      nombre: r.nombre, origen: r.origen, version: r.version || 1, estado: r.estado || '',
      basada_en: r.basada_en || null, cambios_vs_base: r.cambios_vs_base || [],
      vigente_desde: r.vigente_desde || null, vigente_hasta: r.vigente_hasta || null,
      indicaciones: r.indicaciones || {}, cardio: r.cardio || null, descansos: r.descansos || null,
      secuencia, dias, archivo, importada_at: ahora,
      activa: previa ? previa.activa : !hayActiva,
    };
    if (previa) fila.id = previa.id;
    fila.id = await tx.put('rutinas', fila);

    return { rutina: fila, dias: dias.length, ejercicios: totalEjercicios, nuevos, reemplazada: !!previa };
  });
}

export async function activarRutina(id) {
  await transaccion(['rutinas'], async (tx) => {
    for (const r of await tx.getAll('rutinas')) {
      const activa = r.id === id;
      if (r.activa !== activa) await tx.put('rutinas', { ...r, activa });
    }
  });
  await escribirConfig('posicion_siguiente', 1);
}

export async function rutinaActiva() {
  return (await todos('rutinas')).find((r) => r.activa) || null;
}

export function textoEsquema(e) {
  const reps = Array.isArray(e.reps_por_serie)
    ? e.reps_por_serie.join('-')
    : (e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`);
  return `${e.series} × ${reps}`;
}
