// Respaldo completo en JSON: exportar con el menú Compartir del teléfono e importar desde Archivos.
// Fase 5: el respaldo lleva conteos y huella (SHA-256) para detectar archivos incompletos,
// y antes de restaurar se guarda una copia de seguridad en el propio teléfono para poder deshacer.
import { TABLAS, TABLAS_NUEVAS, todos, transaccion, escribirConfig } from './db.js';

export const FORMATO_RESPALDO = 'respaldo_entreno_v1';

const p2 = (n) => String(n).padStart(2, '0');
const sello = () => {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`;
};

async function huella(texto) {
  if (!globalThis.crypto?.subtle) return null; // solo existe en https o localhost
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const contarFilas = (tablas) => Object.fromEntries(Object.keys(TABLAS).map((t) => [t, (tablas[t] || []).length]));

export async function leerTablas() {
  const tablas = {};
  for (const t of Object.keys(TABLAS)) tablas[t] = await todos(t);
  return tablas;
}

async function armarDatos(version) {
  const tablas = await leerTablas();
  return {
    formato: FORMATO_RESPALDO, version_app: version, exportado_at: new Date().toISOString(),
    conteo: contarFilas(tablas), sha256: await huella(JSON.stringify(tablas)), tablas,
  };
}

export async function armarRespaldo(version) {
  const datos = await armarDatos(version);
  // La hora en el nombre evita copias «(1)» en Drive cuando respaldas dos veces el mismo día.
  return new File([JSON.stringify(datos, null, 1)], `entreno_${sello()}.json`, { type: 'application/json' });
}

// Debe llamarse directo desde el toque del botón: iOS exige que Compartir venga de un gesto del usuario.
export async function compartirRespaldo(archivo) {
  // En el celular abre Compartir; en la PC (sin pantalla táctil) descarga el archivo directo.
  const tactil = navigator.maxTouchPoints > 0;
  if (tactil && navigator.canShare && navigator.canShare({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo], title: archivo.name });
    } catch (e) {
      if (e.name === 'AbortError') return false; // lo canceló
      throw e;
    }
  } else {
    const url = URL.createObjectURL(archivo);
    const a = document.createElement('a');
    a.href = url; a.download = archivo.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  await escribirConfig('ultimo_respaldo_at', new Date().toISOString());
  return true;
}

// ---------- respaldo automático a Drive (v0.9.3) ----------
// Manda el respaldo a un Apps Script de tu cuenta de Google, que lo guarda en ENTRENAMIENTO/RESPALDOS.
// La dirección y la clave viven en localStorage (no en la base): así no viajan dentro de los respaldos
// ni se borran al restaurar, y nunca están en el código publicado.
const LS_URL = 'entreno_auto_url';
const LS_CLAVE = 'entreno_auto_clave';
const URL_VALIDA = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

export function confAuto() {
  return { url: localStorage.getItem(LS_URL) || '', clave: localStorage.getItem(LS_CLAVE) || '' };
}

export function guardarConfAuto(url, clave) {
  url = String(url || '').trim();
  clave = String(clave || '').trim();
  if (!url && !clave) { localStorage.removeItem(LS_URL); localStorage.removeItem(LS_CLAVE); return; }
  if (!URL_VALIDA.test(url)) throw new Error('La dirección debe ser la del Apps Script: https://script.google.com/macros/s/…/exec');
  if (clave.length < 20) throw new Error('La clave está incompleta.');
  localStorage.setItem(LS_URL, url);
  localStorage.setItem(LS_CLAVE, clave);
}

let enVuelo = null; // evita dos envíos a la vez (al cerrar la sesión y al abrir la app)

// Devuelve { estado: 'ok' | 'sin_configurar' | 'sin_internet' | 'error', nombre?, mensaje? }. Nunca lanza.
export function respaldoAutomatico(version) {
  if (!enVuelo) enVuelo = enviarAuto(version).finally(() => { enVuelo = null; });
  return enVuelo;
}

async function enviarAuto(version) {
  const { url, clave } = confAuto();
  if (!url || !clave) return { estado: 'sin_configurar' };
  if (navigator.onLine === false) return { estado: 'sin_internet' };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60000);
  try {
    const datos = await armarDatos(version);
    const nombre = `entreno_${sello()}.json`;
    // text/plain evita la consulta previa (CORS) que Apps Script no contesta.
    const r = await fetch(url, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ clave, nombre, contenido: JSON.stringify(datos, null, 1) }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.ok) throw new Error(j?.error || `el servidor respondió ${r.status}`);
    await escribirConfig('ultimo_respaldo_at', datos.exportado_at);
    return { estado: 'ok', nombre: j.nombre };
  } catch (e) {
    const mensaje = e.name === 'AbortError' ? 'tardó demasiado' : e.message;
    return { estado: navigator.onLine === false ? 'sin_internet' : 'error', mensaje };
  } finally { clearTimeout(t); }
}

// Revisa el archivo ANTES de tocar la base: formato, tablas, conteos y huella.
export async function leerRespaldo(texto) {
  let d;
  try { d = JSON.parse(texto); } catch (_) {
    throw new Error('El archivo está incompleto o dañado (no se pudo leer). Vuelve a descargarlo de Drive.');
  }
  if (!d || d.formato !== FORMATO_RESPALDO || !d.tablas || typeof d.tablas !== 'object') throw new Error('El archivo no es un respaldo de Entreno.');
  for (const t of Object.keys(TABLAS)) {
    const filas = d.tablas[t];
    if (filas === undefined) continue; // respaldo de una versión anterior, sin esa tabla
    if (!Array.isArray(filas) || filas.some((f) => !f || typeof f !== 'object')) throw new Error(`El respaldo está dañado (tabla ${t}).`);
  }
  const resumen = contarFilas(d.tablas);
  if (d.conteo) {
    const mal = Object.keys(resumen).filter((t) => d.conteo[t] !== undefined && d.conteo[t] !== resumen[t]);
    if (mal.length) throw new Error(`El respaldo está incompleto (no coinciden: ${mal.join(', ')}).`);
  }
  if (d.sha256) {
    const h = await huella(JSON.stringify(d.tablas));
    if (h && h !== d.sha256) throw new Error('El respaldo fue modificado o está dañado (la huella no coincide).');
  }
  const completadas = (d.tablas.sesiones || []).filter((s) => s.estado === 'completada');
  const fechas = completadas.map((s) => s.fecha).filter(Boolean).sort();
  // Respaldo anterior a la 0.8.0: no trae Alimentación, así que esa parte del teléfono no se toca.
  const sinAlimentacion = TABLAS_NUEVAS.some((t) => d.tablas[t] === undefined);
  return { datos: d, resumen, verificado: !!d.sha256, primera: fechas[0] || null, ultima: fechas.at(-1) || null, completadas: completadas.length, sinAlimentacion };
}

// Lo que hay ahora en el teléfono, para comparar antes de reemplazarlo.
export async function estadoLocal(exportadoAt) {
  const ses = (await todos('sesiones')).filter((s) => s.estado === 'completada');
  const corte = String(exportadoAt || '');
  return {
    sesiones: ses.length,
    // Sesiones terminadas después de que se hizo el respaldo: se perderían al restaurar.
    posteriores: ses.filter((s) => String(s.fin_at || s.inicio_at || '') > corte).length,
  };
}

async function escribirTablas(tablas) {
  const nombres = Object.keys(TABLAS);
  await transaccion(nombres, async (tx) => {
    for (const t of nombres) {
      // Una tabla nueva que el respaldo no trae se conserva tal como está en el teléfono.
      if (tablas[t] === undefined && TABLAS_NUEVAS.includes(t)) continue;
      await tx.clear(t);
      for (const fila of tablas[t] || []) await tx.put(t, fila);
    }
  });
}

export async function restaurarRespaldo(d, version = '') {
  await guardarCopiaPrevia(version); // si falla, no se restaura: nunca se borra sin tener cómo volver
  await escribirTablas(d.tablas);
  // Lo restaurado ya está en ese archivo: el aviso de «sesiones sin respaldar» parte de su fecha.
  if (d.exportado_at) await escribirConfig('ultimo_respaldo_at', d.exportado_at);
  await escribirConfig('ultima_restauracion_at', new Date().toISOString());
}

// ---------- copia de seguridad previa a restaurar ----------
// Vive en una base aparte para que restaurar (que vacía todas las tablas) no la borre.
const DB_COPIA = 'entreno_seguridad';

function abrirCopia() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_COPIA, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('copias');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function operarCopia(modo, fn) {
  const db = await abrirCopia();
  try {
    return await new Promise((res, rej) => {
      const tx = db.transaction('copias', modo);
      const r = fn(tx.objectStore('copias'));
      tx.oncomplete = () => res(r?.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  } finally { db.close(); }
}

async function guardarCopiaPrevia(version) {
  const datos = await armarDatos(version);
  await operarCopia('readwrite', (t) => t.put(datos, 'previa'));
}

export async function copiaPrevia() {
  try {
    const d = await operarCopia('readonly', (t) => t.get('previa'));
    return d ? { guardada_at: d.exportado_at, resumen: contarFilas(d.tablas) } : null;
  } catch (_) { return null; }
}

// Vuelve al estado que había justo antes de la última restauración.
export async function deshacerRestauracion() {
  const d = await operarCopia('readonly', (t) => t.get('previa'));
  if (!d) throw new Error('No hay una copia previa guardada.');
  await escribirTablas(d.tablas);
  await operarCopia('readwrite', (t) => t.delete('previa'));
}
