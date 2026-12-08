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

  // ---- v0.8.7: más opciones por grupo para cambiar o agregar en la sesión (sin depender del equipo del gimnasio) ----
  // Pecho
  E('Press inclinado con mancuernas', 'pecho', 'mancuerna', 'basico', 2),
  E('Press de banca en Smith', 'pecho', 'smith', 'basico', 2.5),
  E('Press inclinado en Smith', 'pecho', 'smith', 'basico', 2.5),
  E('Press de pecho en máquina', 'pecho', 'máquina', 'basico', 2.5),
  E('Aperturas con mancuernas', 'pecho', 'mancuerna', 'accesorio', 1),
  E('Cruces en polea baja a alta', 'pecho', 'polea', 'accesorio', 2.5),
  E('Lagartijas', 'pecho', 'corporal', 'accesorio', 2.5),
  // Dorsal
  E('Jalón unilateral en polea', 'dorsal', 'polea', 'accesorio', 2.5),
  E('Jalón en máquina', 'dorsal', 'máquina', 'basico', 2.5),
  E('Dominadas asistidas en máquina', 'dorsal', 'máquina', 'basico', 2.5),
  E('Pullover con mancuerna', 'dorsal', 'mancuerna', 'accesorio', 1),
  E('Jalón con brazos rectos en polea', 'dorsal', 'polea', 'accesorio', 2.5),
  // Espalda media
  E('Remo en máquina con pecho apoyado', 'espalda media', 'máquina', 'basico', 2.5),
  E('Remo T', 'espalda media', 'barra', 'basico', 2.5),
  E('Remo en Smith', 'espalda media', 'smith', 'basico', 2.5),
  E('Remo con mancuernas en banco inclinado', 'espalda media', 'mancuerna', 'basico', 2),
  E('Remo invertido (TRX o barra)', 'espalda media', 'corporal', 'accesorio', 2.5),
  E('Remo con liga', 'espalda media', 'liga', 'accesorio', 1),
  // Espalda baja
  E('Hiperextensión en banco 45°', 'espalda baja', 'corporal', 'accesorio', 2.5),
  E('Buenos días con barra', 'espalda baja', 'barra', 'accesorio', 2.5),
  E('Superman en el piso', 'espalda baja', 'corporal', 'accesorio', 2.5),
  // Trapecio
  E('Encogimientos con barra', 'trapecio', 'barra', 'accesorio', 2.5),
  E('Encogimientos en Smith', 'trapecio', 'smith', 'accesorio', 2.5),
  E('Encogimientos en máquina', 'trapecio', 'máquina', 'accesorio', 2.5),
  // Hombro
  E('Press militar con barra de pie', 'hombro frontal', 'barra', 'basico', 2.5),
  E('Press de hombro en máquina', 'hombro frontal', 'máquina', 'basico', 2.5),
  E('Press Arnold con mancuernas', 'hombro frontal', 'mancuerna', 'basico', 2),
  E('Press militar en Smith', 'hombro frontal', 'smith', 'basico', 2.5),
  E('Elevaciones frontales con mancuerna', 'hombro frontal', 'mancuerna', 'accesorio', 1),
  E('Elevaciones frontales en polea', 'hombro frontal', 'polea', 'accesorio', 2.5),
  E('Elevaciones laterales en máquina', 'hombro lateral', 'máquina', 'accesorio', 2.5),
  E('Remo al mentón con barra Z', 'hombro lateral', 'barra', 'accesorio', 2.5),
  E('Elevaciones laterales con liga', 'hombro lateral', 'liga', 'accesorio', 1),
  E('Pájaros con mancuernas de pie', 'hombro posterior', 'mancuerna', 'accesorio', 1),
  E('Aperturas invertidas en máquina (pec deck)', 'hombro posterior', 'máquina', 'accesorio', 2.5),
  E('Face pull con liga', 'hombro posterior', 'liga', 'accesorio', 1),
  // Brazos
  E('Curl alterno con mancuernas', 'bíceps', 'mancuerna', 'accesorio', 1),
  E('Curl en polea baja', 'bíceps', 'polea', 'accesorio', 2.5),
  E('Curl en máquina', 'bíceps', 'máquina', 'accesorio', 2.5),
  E('Curl concentrado con mancuerna', 'bíceps', 'mancuerna', 'accesorio', 1),
  E('Curl con barra recta', 'bíceps', 'barra', 'accesorio', 2.5),
  E('Curl con liga', 'bíceps', 'liga', 'accesorio', 1),
  E('Curl martillo de pie con mancuernas', 'braquial', 'mancuerna', 'accesorio', 1),
  E('Curl martillo en polea con cuerda', 'braquial', 'polea', 'accesorio', 2.5),
  E('Curl de muñeca con barra', 'antebrazo', 'barra', 'accesorio', 1),
  E('Press cerrado con barra', 'tríceps', 'barra', 'basico', 2.5),
  E('Fondos en banco', 'tríceps', 'corporal', 'accesorio', 2.5),
  E('Fondos en máquina', 'tríceps', 'máquina', 'accesorio', 2.5),
  E('Patada de tríceps con mancuerna', 'tríceps', 'mancuerna', 'accesorio', 1),
  E('Extensión de tríceps sobre la cabeza con mancuerna', 'tríceps', 'mancuerna', 'accesorio', 1),
  E('Extensión unilateral en polea', 'tríceps', 'polea', 'accesorio', 2.5),
  E('Extensión de tríceps con liga', 'tríceps', 'liga', 'accesorio', 1),
  // Pierna
  E('Sentadilla en Smith', 'cuádriceps', 'smith', 'basico', 2.5),
  E('Sentadilla goblet', 'cuádriceps', 'mancuerna', 'basico', 2),
  E('Sentadilla frontal con barra', 'cuádriceps', 'barra', 'basico', 2.5),
  E('Prensa a una pierna', 'cuádriceps', 'máquina', 'basico', 5),
  E('Extensión de cuádriceps a una pierna', 'cuádriceps', 'máquina', 'accesorio', 2.5),
  E('Sissy squat', 'cuádriceps', 'corporal', 'accesorio', 2.5),
  E('Zancadas caminando con mancuernas', 'glúteo/cuádriceps', 'mancuerna', 'basico', 2),
  E('Zancada inversa con mancuernas', 'glúteo/cuádriceps', 'mancuerna', 'basico', 2),
  E('Subida al cajón con mancuernas', 'glúteo/cuádriceps', 'mancuerna', 'basico', 2),
  E('Sentadilla búlgara en Smith', 'glúteo/cuádriceps', 'smith', 'basico', 2.5),
  E('Hip thrust en máquina', 'glúteo', 'máquina', 'basico', 5),
  E('Hip thrust en Smith', 'glúteo', 'smith', 'basico', 5),
  E('Puente de glúteo con liga', 'glúteo', 'liga', 'accesorio', 1),
  E('Patada de glúteo en polea', 'glúteo', 'polea', 'accesorio', 2.5),
  E('Patada de glúteo en máquina', 'glúteo', 'máquina', 'accesorio', 2.5),
  E('Abducción de cadera en polea de pie', 'glúteo medio', 'polea', 'accesorio', 2.5),
  E('Caminata lateral con liga', 'glúteo medio', 'liga', 'accesorio', 1),
  E('Aducción de cadera en polea', 'aductor', 'polea', 'accesorio', 2.5),
  E('Sentadilla sumo con kettlebell', 'aductor', 'kettlebell', 'basico', 4),
  E('Curl nórdico', 'femoral', 'corporal', 'accesorio', 2.5),
  E('Curl femoral en polea de pie', 'femoral', 'polea', 'accesorio', 2.5),
  E('Curl femoral con mancuerna acostado', 'femoral', 'mancuerna', 'accesorio', 1),
  E('Peso muerto rumano con barra', 'femoral/glúteo', 'barra', 'basico', 2.5),
  E('Peso muerto rumano con mancuernas', 'femoral/glúteo', 'mancuerna', 'basico', 2),
  E('Peso muerto rumano en Smith', 'femoral/glúteo', 'smith', 'basico', 2.5),
  E('Peso muerto rumano a una pierna con mancuerna', 'femoral/glúteo', 'mancuerna', 'basico', 2),
  E('Peso muerto sumo con barra', 'femoral/glúteo', 'barra', 'basico', 5),
  E('Peso muerto con kettlebell', 'femoral/glúteo', 'kettlebell', 'basico', 4),
  E('Swing con kettlebell', 'femoral/glúteo', 'kettlebell', 'accesorio', 4),
  E('Pantorrilla sentado en máquina', 'pantorrilla', 'máquina', 'accesorio', 2.5),
  E('Pantorrilla en prensa', 'pantorrilla', 'máquina', 'accesorio', 5),
  E('Pantorrilla en Smith', 'pantorrilla', 'smith', 'accesorio', 2.5),
  E('Pantorrilla a una pierna con mancuerna', 'pantorrilla', 'mancuerna', 'accesorio', 2),
  // Core
  E('Crunch en polea alta', 'abdomen', 'polea', 'accesorio', 2.5),
  E('Crunch en máquina', 'abdomen', 'máquina', 'accesorio', 2.5),
  E('Crunch inverso', 'abdomen', 'corporal', 'accesorio', 2.5),
  E('Elevación de rodillas colgado', 'abdomen', 'corporal', 'accesorio', 2.5),
  E('Rueda abdominal', 'abdomen', 'corporal', 'accesorio', 2.5),
  E('Pallof press en polea', 'oblicuos', 'polea', 'accesorio', 2.5),
  E('Leñador en polea', 'oblicuos', 'polea', 'accesorio', 2.5),
  E('Giros rusos con disco', 'oblicuos', 'otro', 'accesorio', 2.5),
];

export const GRUPOS = [
  'pecho', 'hombro frontal', 'hombro lateral', 'hombro posterior', 'trapecio',
  'dorsal', 'espalda media', 'espalda baja', 'bíceps', 'braquial', 'antebrazo', 'tríceps',
  'cuádriceps', 'femoral', 'glúteo', 'glúteo medio', 'aductor', 'pantorrilla',
  'abdomen', 'oblicuos', 'otro',
];

export const EQUIPOS = ['barra', 'mancuerna', 'máquina', 'polea', 'smith', 'kettlebell', 'liga', 'corporal', 'otro'];

// Área del cuerpo de cada grupo: sirve para proponer, en la sesión, ejercicios del área que toca ese día.
// Un grupo compuesto («femoral/glúteo») pertenece al área de cualquiera de sus partes.
export const AREAS = {
  pierna: ['cuádriceps', 'femoral', 'glúteo', 'glúteo medio', 'aductor', 'pantorrilla'],
  pecho: ['pecho'],
  espalda: ['dorsal', 'espalda media', 'espalda baja', 'trapecio'],
  hombro: ['hombro frontal', 'hombro lateral', 'hombro posterior'],
  brazo: ['bíceps', 'braquial', 'antebrazo', 'tríceps'],
  core: ['abdomen', 'oblicuos'],
};
export function areasDe(grupo) {
  const partes = String(grupo || '').split('/').map((g) => g.trim()).filter(Boolean);
  return Object.keys(AREAS).filter((a) => partes.some((g) => AREAS[a].includes(g)));
}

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
