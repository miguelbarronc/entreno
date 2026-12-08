// v0.9.0: editor de rutinas en el teléfono. Cambia ejercicios, orden, series, repeticiones y descanso.
// Regla: una rutina del coach o de la IA no se modifica; los cambios se guardan como copia «· mi versión» (Propia).
// Una rutina Propia se actualiza en su lugar.
import { obtener, todos, transaccion, normalizar } from './db.js';
import { areasDe } from './catalogo.js';
import { textoEsquema } from './rutinas.js';

let E = null; // { r, copia, dia, cat, buscando, ctx }
const DESCANSOS = [45, 60, 90, 120, 150, 180];

const textoReps = (e) => (Array.isArray(e.reps_por_serie) ? e.reps_por_serie.join('/') : e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`);

// «10» · «8-12» · «20/15/15/12» (una cifra por serie)
export function leerReps(texto) {
  const t = String(texto || '').replace(/\s/g, '');
  let m = t.match(/^(\d+)$/);
  if (m) return { reps_min: +m[1], reps_max: +m[1] };
  m = t.match(/^(\d+)-(\d+)$/);
  if (m && +m[1] <= +m[2]) return { reps_min: +m[1], reps_max: +m[2] };
  if (/^\d+(\/\d+)+$/.test(t)) { const xs = t.split('/').map(Number); return { reps_por_serie: xs, reps_min: Math.min(...xs), reps_max: Math.max(...xs) }; }
  return null;
}

export async function pantallaEditor(id, ctx) {
  const r = await obtener('rutinas', id);
  if (!r) return ctx.aviso('No encontré la rutina.', 'error');
  E = { r, copia: structuredClone(r), dia: 0, cat: (await todos('ejercicios')).filter((x) => x.activo !== false), buscando: false, ctx };
  pintar();
}

function pintar() {
  const { vista, esc } = E.ctx;
  const c = E.copia;
  const d = c.dias[E.dia];
  const propia = E.r.origen === 'propia';
  vista.innerHTML = `
    <div class="tarjeta"><h2>Editar rutina</h2>
      <p><b>${esc(E.r.nombre)}</b></p>
      <p class="tenue">${propia ? 'Es tu rutina: los cambios se guardan en ella.' : `Es de ${E.r.origen === 'coach' ? 'tu coach' : 'la IA'}: no se modifica. Al guardar se crea <b>${esc(E.r.nombre)} · mi versión</b> (Propia).`}</p>
      <div class="segmentos" id="ed-dias">${c.dias.map((x, k) => `<button data-dia="${k}" class="${k === E.dia ? 'sel' : ''}">Día ${x.numero}</button>`).join('')}</div>
      <label for="ed-nombre-dia">Nombre del día</label>
      <input id="ed-nombre-dia" value="${esc(d.nombre)}">
    </div>
    <div class="tarjeta"><ul class="lista ed-lista">${d.ejercicios.map((e, k) => `
      <li data-k="${k}">
        <div class="fila entre"><div class="ej-nombre">${k + 1}. ${esc(e.nombre)}${e.calentamiento ? ' <span class="tenue">· calentamiento</span>' : ''}</div>
          <div class="fila ed-mover">
            <button class="btn sec peq" data-acc="arriba" data-k="${k}" ${k === 0 ? 'disabled' : ''} aria-label="Subir">▲</button>
            <button class="btn sec peq" data-acc="abajo" data-k="${k}" ${k === d.ejercicios.length - 1 ? 'disabled' : ''} aria-label="Bajar">▼</button>
            <button class="btn sec peq" data-acc="quitar" data-k="${k}" aria-label="Quitar">✕</button></div></div>
        <div class="fila ed-campos">
          <label>Series<input type="number" inputmode="numeric" min="1" max="10" data-campo="series" data-k="${k}" value="${e.series}"></label>
          <label>Reps<input data-campo="reps" data-k="${k}" value="${esc(textoReps(e))}" placeholder="8-12"></label>
          <label>Descanso<select data-campo="descanso" data-k="${k}">${DESCANSOS.map((s) => `<option value="${s}" ${s === (e.descanso_seg || 90) ? 'selected' : ''}>${s >= 120 ? `${s / 60} min` : `${s} s`}</option>`).join('')}</select></label>
        </div>
      </li>`).join('') || '<li class="tenue">Sin ejercicios.</li>'}</ul>
      <button class="btn sec ancho" data-acc="buscar" style="margin-top:10px">${E.buscando ? 'Cerrar búsqueda' : '+ Agregar ejercicio'}</button>
      <div id="ed-agregar"></div>
    </div>
    <div class="tarjeta">
      <p class="tenue">Reps: «10», «8-12» o una cifra por serie, como «20/15/15/12».</p>
      <button class="btn ancho" id="ed-guardar">Guardar cambios</button>
      <button class="btn sec ancho" id="ed-cancelar" style="margin-top:10px">Cancelar</button>
    </div>`;
  pintarAgregar('');
  vista.onclick = alTocar;
  vista.oninput = alEscribir;
  vista.onchange = alEscribir;
  E.ctx.$('#ed-guardar').onclick = guardarEdicion;
  E.ctx.$('#ed-cancelar').onclick = () => { vista.onclick = vista.oninput = vista.onchange = null; E.ctx.volver(); };
}

function opciones(q) {
  const d = E.copia.dias[E.dia];
  const areas = new Set(d.ejercicios.flatMap((e) => areasDe(E.cat.find((x) => x.id === e.ejercicio_id)?.grupo || e.grupo)));
  const n = normalizar(q);
  const ya = new Set(d.ejercicios.map((e) => e.ejercicio_id));
  return E.cat.filter((x) => !ya.has(x.id) && (n ? x.nombre_norm.includes(n) : !areas.size || areasDe(x.grupo).some((a) => areas.has(a))))
    .sort((a, b) => String(a.grupo).localeCompare(String(b.grupo)) || a.nombre.localeCompare(b.nombre)).slice(0, n ? 25 : 60);
}

function pintarAgregar(q) {
  const nodo = document.getElementById('ed-agregar');
  if (!nodo) return;
  const { esc } = E.ctx;
  if (!E.buscando) { nodo.innerHTML = ''; return; }
  const lista = opciones(q);
  const prev = document.getElementById('ed-busca');
  if (prev) { document.getElementById('ed-opciones').innerHTML = htmlOps(lista, esc); return; }
  nodo.innerHTML = `<div class="cambio"><input type="search" id="ed-busca" data-busca="1" placeholder="Buscar en el catálogo" autocomplete="off" value="${esc(q)}">
    <div class="cambio-lista" id="ed-opciones">${htmlOps(lista, esc)}</div></div>`;
}
const htmlOps = (lista, esc) => lista.map((x) => `<button data-acc="agregar" data-ej="${x.id}">${esc(x.nombre)}<small>${esc(x.grupo)} · ${esc(x.equipo || '')}</small></button>`).join('')
  || '<span class="tenue">Sin resultados. Agrega el ejercicio primero en Catálogo.</span>';

function alEscribir(ev) {
  const el = ev.target;
  if (el.id === 'ed-nombre-dia') { E.copia.dias[E.dia].nombre = el.value; return; }
  // Solo al escribir: el «change» llega al tocar una opción y repintar ahí haría perder ese toque.
  if (el.dataset.busca) return ev.type === 'input' ? pintarAgregar(el.value) : undefined;
  const k = Number(el.dataset.k);
  const e = E.copia.dias[E.dia].ejercicios[k];
  if (!e || !el.dataset.campo) return;
  if (el.dataset.campo === 'series') { const v = parseInt(el.value, 10); if (v > 0 && v <= 10) e.series = v; }
  if (el.dataset.campo === 'descanso') e.descanso_seg = Number(el.value);
  if (el.dataset.campo === 'reps') {
    const r = leerReps(el.value);
    el.classList.toggle('mal', !r);
    if (r) {
      delete e.reps_por_serie;
      Object.assign(e, r);
      if (r.reps_por_serie) e.series = r.reps_por_serie.length;
    }
  }
}

function alTocar(ev) {
  const el = ev.target.closest('[data-acc],[data-dia]');
  if (!el) return;
  if (el.dataset.dia !== undefined) { E.dia = Number(el.dataset.dia); E.buscando = false; return pintar(); }
  const lista = E.copia.dias[E.dia].ejercicios;
  const k = Number(el.dataset.k);
  const acc = el.dataset.acc;
  if (acc === 'arriba' && k > 0) [lista[k - 1], lista[k]] = [lista[k], lista[k - 1]];
  if (acc === 'abajo' && k < lista.length - 1) [lista[k + 1], lista[k]] = [lista[k], lista[k + 1]];
  if (acc === 'quitar') lista.splice(k, 1);
  if (acc === 'buscar') E.buscando = !E.buscando;
  if (acc === 'agregar') {
    const x = E.cat.find((c) => c.id === Number(el.dataset.ej));
    if (x) lista.push({ nombre: x.nombre, grupo: x.grupo, ejercicio_id: x.id, series: 3, reps_min: 8, reps_max: 12, descanso_seg: x.tipo === 'basico' ? 120 : 90 });
    E.buscando = false;
  }
  pintar();
}

// Lista legible de lo que cambió contra la rutina original (se guarda en «cambios_vs_base»).
function cambios(orig, nueva) {
  const out = [];
  for (const d of nueva.dias) {
    const o = orig.dias.find((x) => x.numero === d.numero);
    if (!o) continue;
    const p = `Día ${d.numero}`;
    if (o.nombre !== d.nombre) out.push(`${p}: nombre «${d.nombre}»`);
    // Un mismo ejercicio puede ir como calentamiento y como trabajo: se distinguen por esa marca.
    const clave = (e) => `${e.ejercicio_id}|${e.calentamiento ? 'c' : 't'}`;
    const ids = (xs) => xs.map(clave);
    for (const e of d.ejercicios) {
      const a = o.ejercicios.find((x) => clave(x) === clave(e));
      if (!a) out.push(`${p}: agrega ${e.nombre} (${textoEsquema(e)})`);
      else if (textoEsquema(a) !== textoEsquema(e) || (a.descanso_seg || 90) !== (e.descanso_seg || 90)) out.push(`${p}: ${e.nombre} ${textoEsquema(a)} → ${textoEsquema(e)}${(a.descanso_seg || 90) !== (e.descanso_seg || 90) ? `, descanso ${e.descanso_seg} s` : ''}`);
    }
    for (const a of o.ejercicios) if (!d.ejercicios.some((e) => clave(e) === clave(a))) out.push(`${p}: quita ${a.nombre}`);
    const comunes = ids(d.ejercicios).filter((x) => ids(o.ejercicios).includes(x));
    if (comunes.join() !== ids(o.ejercicios).filter((x) => comunes.includes(x)).join()) out.push(`${p}: cambia el orden`);
  }
  return out;
}

async function guardarEdicion() {
  const { aviso, confirmar } = E.ctx;
  const c = E.copia;
  if (document.querySelector('.ed-campos input.mal')) return aviso('Revisa las repeticiones marcadas en rojo.', 'error');
  if (c.dias.some((d) => !d.ejercicios.length)) return aviso('Cada día necesita al menos un ejercicio.', 'error');
  for (const d of c.dias) d.ejercicios = d.ejercicios.map((e, k) => ({ ...e, orden: k + 1 }));
  const lista = cambios(E.r, c);
  if (!lista.length) return aviso('No hay cambios que guardar.');
  // La secuencia muestra el nombre del día; si lo cambiaste, se actualiza también ahí.
  c.secuencia = c.secuencia.map((s) => {
    const o = E.r.dias.find((x) => x.numero === s.dia), n = c.dias.find((x) => x.numero === s.dia);
    return o && n && s.etiqueta === o.nombre ? { ...s, etiqueta: n.nombre } : s;
  });
  const ahora = new Date().toISOString();
  let guardada;
  if (E.r.origen === 'propia') {
    guardada = { ...c, editada_at: ahora, cambios_vs_base: [...(E.r.cambios_vs_base || []), ...lista] };
    await transaccion(['rutinas'], async (tx) => { await tx.put('rutinas', guardada); });
  } else {
    const nombre = `${E.r.nombre} · mi versión`;
    const { id, ...sinId } = c;
    guardada = { ...sinId, nombre, origen: 'propia', basada_en: E.r.nombre, cambios_vs_base: lista, editada_at: ahora, importada_at: ahora, archivo: '', activa: false,
      dias: c.dias.map((d) => ({ ...d, origen: 'propia' })) };
    await transaccion(['rutinas'], async (tx) => {
      const previa = (await tx.getAll('rutinas')).find((x) => x.nombre === nombre && x.origen === 'propia');
      if (previa) { guardada.id = previa.id; guardada.activa = previa.activa; }
      guardada.id = await tx.put('rutinas', guardada);
    });
    // Si la original estaba en uso, se ofrece usar la nueva sin perder la posición de la rotación.
    if (E.r.activa && !guardada.activa && await confirmar(`Guardada como «${nombre}». ¿Usarla desde la siguiente sesión? Se conserva en qué sesión de la rotación vas.`, 'Usar')) {
      await transaccion(['rutinas'], async (tx) => {
        for (const x of await tx.getAll('rutinas')) {
          const activa = x.id === guardada.id;
          if (x.activa !== activa) await tx.put('rutinas', { ...x, activa });
        }
      });
    }
  }
  aviso(`Rutina guardada (${lista.length} cambio${lista.length === 1 ? '' : 's'}).`);
  E.ctx.vista.onclick = E.ctx.vista.oninput = E.ctx.vista.onchange = null;
  E.ctx.volver();
}
