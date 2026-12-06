// Catálogo inicial: ejercicios de la rutina del coach, del ajuste IA y algunos básicos.
// incremento_kg = lo mínimo que puedes subir en ese equipo (se puede cambiar después).
import { todos, transaccion, normalizar } from './db.js';

const E = (nombre, grupo, equipo, tipo, incremento_kg) => ({ nombre, grupo, equipo, tipo, incremento_kg });

export const CATALOGO_INICIAL = [
  // Hombro
  E('Press militar con mancuernas sentado', 'hombro frontal', 'mancuerna', 'basico', 2),
  E('Elevaciones laterales con mancuerna', 'hombro lateral', 'mancuerna', 'accesorio', 1),
  E('Elevaciones laterales en polea', 'hombro lateral', 'polea', 'accesorio', 2.5),
  E('Pájaros en banco inclinado 30°', 'hombro posterior', 'mancuerna', 'accesorio', 1),
  E('Pájaros en polea o máquina', 'hombro posterior', 'polea', 'accesorio', 2.5),
  E('Face pulls con cuerda', 'hombro posterior', 'polea', 'accesorio', 2.5),
  E('Encogimientos con mancuerna', 'trapecio', 'mancuerna', 'accesorio', 2),
  // Pecho
  E('Press inclinado con barra', 'pecho', 'barra', 'basico', 2.5),
  E('Press plano con mancuernas', 'pecho', 'mancuerna', 'basico', 2),
  E('Press declinado con barra', 'pecho', 'barra', 'basico', 2.5),
  E('Press de banca con barra', 'pecho', 'barra', 'basico', 2.5),
  E('Cruces en polea alta a baja', 'pecho', 'polea', 'accesorio', 2.5),
  E('Fondos', 'pecho/tríceps', 'corporal', 'accesorio', 2.5),
  // Espalda
  E('Jalón al pecho agarre abierto', 'dorsal', 'polea', 'basico', 2.5),
  E('Jalón al pecho agarre neutro cerrado', 'dorsal', 'polea', 'accesorio', 2.5),
  E('Jalón al pecho agarre supino', 'dorsal', 'polea', 'basico', 2.5),
  E('Pullover en polea alta', 'dorsal', 'polea', 'accesorio', 2.5),
  E('Dominadas', 'dorsal', 'corporal', 'basico', 2.5),
  E('Remo con barra inclinado', 'espalda media', 'barra', 'basico', 2.5),
  E('Remo en máquina o mancuerna a 1 brazo', 'espalda media', 'mancuerna', 'basico', 2),
  E('Remo en polea baja agarre neutro', 'espalda media', 'polea', 'basico', 2.5),
  E('Hiperextensión en máquina', 'espalda baja', 'máquina', 'accesorio', 2.5),
  // Brazos
  E('Curl con barra Z', 'bíceps', 'barra', 'accesorio', 2.5),
  E('Curl inclinado con mancuernas', 'bíceps', 'mancuerna', 'accesorio', 1),
  E('Curl martillo en banco inclinado', 'braquial', 'mancuerna', 'accesorio', 1),
  E('Rompecráneos con barra Z', 'tríceps', 'barra', 'accesorio', 2.5),
  E('Extensión en polea con cuerda', 'tríceps', 'polea', 'accesorio', 2.5),
  E('Extensión de tríceps sobre la cabeza en polea', 'tríceps', 'polea', 'accesorio', 2.5),
  // Pierna
  E('Prensa', 'cuádriceps', 'máquina', 'basico', 5),
  E('Hack o péndulo', 'cuádriceps', 'máquina', 'basico', 5),
  E('Extensión de cuádriceps a dos piernas', 'cuádriceps', 'máquina', 'accesorio', 2.5),
  E('Sentadilla con barra', 'cuádriceps', 'barra', 'basico', 2.5),
  E('Sentadilla búlgara con mancuerna', 'glúteo/cuádriceps', 'mancuerna', 'basico', 2),
  E('Sentadilla sumo (máquina o mancuerna)', 'glúteo', 'mancuerna', 'basico', 2),
  E('Hip thrust', 'glúteo', 'barra', 'basico', 5),
  E('Abductor (hacia fuera)', 'glúteo medio', 'máquina', 'accesorio', 2.5),
  E('Aductor (hacia dentro)', 'aductor', 'máquina', 'accesorio', 2.5),
  E('Femoral acostado', 'femoral', 'máquina', 'accesorio', 2.5),
  E('Femoral acostado a una pierna', 'femoral', 'máquina', 'accesorio', 2.5),
  E('Femoral de pie a una pierna', 'femoral', 'máquina', 'accesorio', 2.5),
  E('Femoral sentado', 'femoral', 'máquina', 'accesorio', 2.5),
  E('Peso muerto con mancuerna', 'femoral/glúteo', 'mancuerna', 'basico', 2),
  E('Peso muerto convencional', 'femoral/glúteo', 'barra', 'basico', 5),
  // Core
  E('Elevación de piernas en máquina o banco', 'abdomen', 'corporal', 'accesorio', 2.5),
  E('Laterales con polea', 'oblicuos', 'polea', 'accesorio', 2.5),
];

export const GRUPOS = [
  'pecho', 'hombro frontal', 'hombro lateral', 'hombro posterior', 'trapecio',
  'dorsal', 'espalda media', 'espalda baja', 'bíceps', 'braquial', 'tríceps',
  'cuádriceps', 'femoral', 'glúteo', 'glúteo medio', 'aductor', 'pantorrilla',
  'abdomen', 'oblicuos', 'otro',
];

export const EQUIPOS = ['barra', 'mancuerna', 'máquina', 'polea', 'corporal', 'otro'];

// Agrega los ejercicios del catálogo inicial que falten (no toca los que ya existen).
export async function sembrarCatalogo() {
  const existentes = new Set((await todos('ejercicios')).map((e) => e.nombre_norm));
  const faltan = CATALOGO_INICIAL.filter((e) => !existentes.has(normalizar(e.nombre)));
  if (!faltan.length) return 0;
  await transaccion(['ejercicios'], async (tx) => {
    for (const e of faltan) {
      await tx.put('ejercicios', { ...e, nombre_norm: normalizar(e.nombre), activo: true, origen: 'catalogo', creado_at: new Date().toISOString() });
    }
  });
  return faltan.length;
}
