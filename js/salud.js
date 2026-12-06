// Datos de Apple Salud mediante un atajo de iOS (una app web no puede leer Salud directo).
// El atajo genera un texto con este formato y lo copia al portapapeles (y lo guarda en Drive):
//
//   ENTRENO_SALUD v1
//   [sueno]
//   2026-12-05T23:40:00-06:00;2026-12-06T01:10:00-06:00;Núcleo
//   [vfc]
//   2026-12-06T05:58:00-06:00;48
//   [fc_reposo]
//   2026-12-06T00:00:00-06:00;56
//   [peso]
//   2026-12-06T07:02:00-06:00;81.4;kg
//
// sueno = inicio;fin;etapa · vfc = fecha;ms · fc_reposo = fecha;lpm · peso = fecha;valor;unidad
import { todos, transaccion, escribirConfig, leerConfig } from './db.js';

const LB = 0.45359237;
export const TIPOS = { sueno_h: 'Sueño (h)', vfc_ms: 'VFC (ms)', fc_reposo: 'FC en reposo (lpm)', peso_kg: 'Peso (kg)' };

const diaLocal = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const hoyLocal = () => diaLocal(new Date());
const num = (v) => Number(String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'));

function fecha(txt) {
  const d = new Date(String(txt).trim());
  return Number.isNaN(d.getTime()) ? null : d;
}

// Etapas que NO cuentan como dormido (en español o inglés, según el idioma del iPhone).
const NO_DORMIDO = /cama|bed|despiert|awake/i;

export function parsearSalud(texto) {
  const lineas = String(texto || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lineas.length || !/^ENTRENO_SALUD/i.test(lineas[0])) {
    throw new Error('El texto no viene del atajo «Entreno Salud» (falta la línea ENTRENO_SALUD).');
  }
  const sueno = new Map(), vfc = new Map(), fc = new Map(), peso = new Map();
  const agregar = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  let seccion = '', malas = 0, leidas = 0;

  for (const l of lineas.slice(1)) {
    const s = l.match(/^\[(\w+)\]$/);
    if (s) { seccion = s[1].toLowerCase(); continue; }
    const c = l.split(';');
    if (seccion === 'sueno') {
      const ini = fecha(c[0]), fin = fecha(c[1]);
      if (!ini || !fin || fin <= ini) { malas++; continue; }
      if (NO_DORMIDO.test(c[2] || '')) { leidas++; continue; }
      // La noche se asigna al día en que despiertas: lo que termina después de las 18:00 cuenta para el día siguiente.
      agregar(sueno, diaLocal(new Date(fin.getTime() + 6 * 3600000)), { ini: ini.getTime(), fin: fin.getTime() });
    } else if (seccion === 'vfc' || seccion === 'fc_reposo' || seccion === 'peso') {
      const d = fecha(c[0]); let v = num(c[1]);
      if (!d || !(v > 0)) { malas++; continue; }
      if (seccion === 'peso' && /lb|libra/i.test(c[2] || '')) v *= LB;
      agregar(seccion === 'vfc' ? vfc : seccion === 'fc_reposo' ? fc : peso, diaLocal(d), { t: d.getTime(), v });
    } else { malas++; continue; }
    leidas++;
  }

  const filas = [];
  for (const [dia, tramos] of sueno) {
    // Une tramos que se enciman (el reloj y el iPhone pueden registrar lo mismo).
    tramos.sort((a, b) => a.ini - b.ini);
    let total = 0, ini = null, fin = null;
    for (const t of tramos) {
      if (fin === null || t.ini > fin) { if (fin !== null) total += fin - ini; ini = t.ini; fin = t.fin; }
      else fin = Math.max(fin, t.fin);
    }
    if (fin !== null) total += fin - ini;
    filas.push({ fecha: dia, tipo: 'sueno_h', valor: Math.round((total / 3600000) * 10) / 10 });
  }
  const prom = (xs) => xs.reduce((s, x) => s + x.v, 0) / xs.length;
  for (const [dia, xs] of vfc) filas.push({ fecha: dia, tipo: 'vfc_ms', valor: Math.round(prom(xs)) });
  for (const [dia, xs] of fc) filas.push({ fecha: dia, tipo: 'fc_reposo', valor: Math.round(Math.min(...xs.map((x) => x.v))) });
  // Peso: la primera medición del día (normalmente en ayunas).
  for (const [dia, xs] of peso) filas.push({ fecha: dia, tipo: 'peso_kg', valor: Math.round(xs.sort((a, b) => a.t - b.t)[0].v * 10) / 10 });
  return { filas, leidas, malas };
}

export async function guardarSalud(filas, fuente = 'Apple Salud') {
  const ahora = new Date().toISOString();
  await transaccion(['salud'], async (tx) => {
    for (const f of filas) {
      const previa = await tx.porIndice('salud', 'fecha_tipo', [f.fecha, f.tipo]);
      await tx.put('salud', { ...(previa || {}), ...f, fuente, importado_at: ahora });
    }
  });
  await escribirConfig('salud_ultima_lectura_at', ahora);
  return filas.length;
}

export async function importarTextoSalud(texto) {
  const { filas, leidas, malas } = parsearSalud(texto);
  if (!filas.length) throw new Error(`No encontré datos válidos (${malas} líneas con formato incorrecto). Revisa que las fechas estén en formato ISO 8601.`);
  await guardarSalud(filas);
  const dias = new Set(filas.map((f) => f.fecha)).size;
  return { dias, registros: filas.length, leidas, malas };
}

// ---------- disposición del día ----------
// Reglas: dormir < 6 h, VFC 15 % por debajo de tu promedio de 7 días, o FC en reposo 5 lpm arriba → no subir hoy.
export async function disposicion(dia = hoyLocal()) {
  const filas = await todos('salud');
  const de = (tipo) => filas.filter((f) => f.tipo === tipo).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const hoy = (tipo) => de(tipo).find((f) => f.fecha === dia)?.valor ?? null;
  const base = (tipo) => {
    const lim = new Date(`${dia}T12:00:00`); lim.setDate(lim.getDate() - 7);
    const desde = diaLocal(lim);
    const xs = de(tipo).filter((f) => f.fecha < dia && f.fecha >= desde).map((f) => f.valor);
    return xs.length >= 3 ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
  };
  const r = {
    dia, sueno: hoy('sueno_h'), vfc: hoy('vfc_ms'), vfcBase: base('vfc_ms'),
    fc: hoy('fc_reposo'), fcBase: base('fc_reposo'),
    peso: de('peso_kg').filter((f) => f.fecha <= dia).at(-1) || null,
    ultimaLectura: await leerConfig('salud_ultima_lectura_at'),
    alertas: [],
  };
  if (r.sueno !== null && r.sueno < 6) r.alertas.push(`dormiste ${r.sueno} h`);
  if (r.vfc !== null && r.vfcBase && r.vfc < r.vfcBase * 0.85) r.alertas.push(`VFC ${r.vfc} ms (tu promedio ${Math.round(r.vfcBase)})`);
  if (r.fc !== null && r.fcBase && r.fc > r.fcBase + 5) r.alertas.push(`FC en reposo ${r.fc} (tu promedio ${Math.round(r.fcBase)})`);
  r.sinDatos = r.sueno === null && r.vfc === null && r.fc === null;
  r.frenar = r.alertas.length > 0;
  return r;
}
