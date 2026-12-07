// Base de datos local (IndexedDB). Todas las tablas del diseño se crean desde la versión 1
// para no tener que migrar cuando lleguen las fases 2 y 3.

const DB_NOMBRE = 'entreno';
// Versión 2 (app 0.8.0): agrega dietas y registro_comidas. Las tablas anteriores no se tocan.
const DB_VERSION = 2;

export const TABLAS = {
  ejercicios:  { keyPath: 'id', auto: true, indices: [['nombre_norm', 'nombre_norm', { unique: true }]] },
  rutinas:     { keyPath: 'id', auto: true },
  sesiones:    { keyPath: 'id', auto: true, indices: [['fecha', 'fecha']] },
  series:      { keyPath: 'id', auto: true, indices: [['sesion_id', 'sesion_id'], ['ejercicio_id', 'ejercicio_id']] },
  medidas:     { keyPath: 'id', auto: true, indices: [['fecha', 'fecha']] },
  molestias:   { keyPath: 'id', auto: true, indices: [['fecha', 'fecha']] },
  salud:       { keyPath: 'id', auto: true, indices: [['fecha_tipo', ['fecha', 'tipo'], { unique: true }]] },
  sugerencias: { keyPath: 'id', auto: true },
  config:      { keyPath: 'clave' },
  errores:     { keyPath: 'id', auto: true },
  dietas:      { keyPath: 'id', auto: true },
  registro_comidas: { keyPath: 'id', auto: true, indices: [['fecha', 'fecha']] },
};
// Tablas que no existían en los respaldos anteriores a la 0.8.0: al restaurar uno de esos, se conservan.
export const TABLAS_NUEVAS = ['dietas', 'registro_comidas'];

let promesaDb = null;

export function abrir() {
  if (!promesaDb) {
    promesaDb = new Promise((resolver, rechazar) => {
      const r = indexedDB.open(DB_NOMBRE, DB_VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const [nombre, def] of Object.entries(TABLAS)) {
          if (db.objectStoreNames.contains(nombre)) continue;
          const t = db.createObjectStore(nombre, { keyPath: def.keyPath, autoIncrement: !!def.auto });
          for (const [idx, clave, opc] of def.indices || []) t.createIndex(idx, clave, opc || {});
        }
      };
      r.onsuccess = () => {
        // Si otra ventana abre una versión más nueva de la base, esta se cierra para no bloquearla.
        r.result.onversionchange = () => { r.result.close(); promesaDb = null; };
        resolver(r.result);
      };
      r.onerror = () => { promesaDb = null; rechazar(r.error); };
      r.onblocked = () => { promesaDb = null; rechazar(new Error('Cierra las otras ventanas de Entreno y vuelve a abrirla.')); };
    });
  }
  return promesaDb;
}

const aPromesa = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const finTx = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

export async function todos(tabla) {
  const db = await abrir();
  return aPromesa(db.transaction(tabla).objectStore(tabla).getAll());
}

export async function obtener(tabla, clave) {
  const db = await abrir();
  return aPromesa(db.transaction(tabla).objectStore(tabla).get(clave));
}

export async function guardar(tabla, obj) {
  const db = await abrir();
  const tx = db.transaction(tabla, 'readwrite');
  const id = await aPromesa(tx.objectStore(tabla).put(obj));
  await finTx(tx);
  return id;
}

export async function borrar(tabla, clave) {
  const db = await abrir();
  const tx = db.transaction(tabla, 'readwrite');
  tx.objectStore(tabla).delete(clave);
  await finTx(tx);
}

export async function contar(tabla) {
  const db = await abrir();
  return aPromesa(db.transaction(tabla).objectStore(tabla).count());
}

export async function porIndice(tabla, indice, valor) {
  const db = await abrir();
  return aPromesa(db.transaction(tabla).objectStore(tabla).index(indice).get(valor));
}

export async function todosPorIndice(tabla, indice, valor) {
  const db = await abrir();
  return aPromesa(db.transaction(tabla).objectStore(tabla).index(indice).getAll(valor));
}

// Ejecuta varias operaciones en una sola transacción: si una falla, no se guarda ninguna.
export async function transaccion(tablas, fn) {
  const db = await abrir();
  const tx = db.transaction(tablas, 'readwrite');
  const api = {
    put: (t, o) => aPromesa(tx.objectStore(t).put(o)),
    get: (t, k) => aPromesa(tx.objectStore(t).get(k)),
    getAll: (t) => aPromesa(tx.objectStore(t).getAll()),
    clear: (t) => aPromesa(tx.objectStore(t).clear()),
    del: (t, k) => aPromesa(tx.objectStore(t).delete(k)),
    getAllIdx: (t, i, v) => aPromesa(tx.objectStore(t).index(i).getAll(v)),
    porIndice: (t, i, v) => aPromesa(tx.objectStore(t).index(i).get(v)),
  };
  const fin = finTx(tx);
  try {
    const resultado = await fn(api);
    await fin;
    return resultado;
  } catch (e) {
    try { tx.abort(); } catch (_) { /* ya terminó */ }
    fin.catch(() => {});
    throw e;
  }
}

export async function leerConfig(clave, porDefecto = null) {
  const fila = await obtener('config', clave);
  return fila ? fila.valor : porDefecto;
}

export function escribirConfig(clave, valor) {
  return guardar('config', { clave, valor });
}

export function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9° ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Registro de errores visible en el iPhone (máximo 100).
export async function registrarError(pantalla, mensaje, detalle = '') {
  try {
    const db = await abrir();
    const tx = db.transaction('errores', 'readwrite');
    const t = tx.objectStore('errores');
    t.add({ fecha_hora: new Date().toISOString(), pantalla, mensaje: String(mensaje), detalle: String(detalle || '') });
    const claves = await aPromesa(t.getAllKeys());
    for (const k of claves.slice(0, Math.max(0, claves.length - 100))) t.delete(k);
    await finTx(tx);
  } catch (_) { /* si la base falla, no hay dónde registrar */ }
}
