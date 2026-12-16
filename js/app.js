// Entreno - fase 1: estructura, base local, catálogo, rutinas, respaldo y diagnóstico.
import { abrir, todos, guardar, borrar, contar, leerConfig, escribirConfig, normalizar, registrarError, porIndice } from './db.js';
import { sembrarCatalogo, GRUPOS, EQUIPOS } from './catalogo.js';
import { importarRutina, activarRutina, rutinaActiva, textoEsquema } from './rutinas.js';
import { armarRespaldo, compartirRespaldo, leerRespaldo, restaurarRespaldo, estadoLocal, copiaPrevia, deshacerRestauracion, respaldoAutomatico, confAuto, guardarConfAuto } from './respaldo.js';
import { configurar, sesionEnCurso, iniciarSesion, pantallaSesion, reanudar, reiniciarEstado, ultimaSesionCompletada, textoResumen, compartirTexto, avisoCompartir, leerModoAviso, guardarModoAviso, probarAviso } from './sesion.js';

import { importarSugerenciasIA, sugerenciasIAPendientes, extraerSugerencias, estadoBloque } from './progresion.js';
import { pantallaEditor } from './editor.js';
import { importarTextoSalud, disposicion, pareceSalud } from './salud.js';
import { configurarProgreso, pantallaProgreso } from './progreso.js';
import { configurarAlimentacion, pantallaAlimentacion, leerSistema, guardarSistema, tarjetaSiguienteComida } from './alimentacion.js';

export const VERSION = '0.9.4';

// Android (Chrome) avisa cuando la app se puede instalar; se guarda el evento para el botón «Instalar».
let promptInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  promptInstalar = e;
  if (document.body.classList.contains('sin-nav')) pantallaInstalar();
});
window.addEventListener('appinstalled', () => {
  promptInstalar = null;
  if (document.body.classList.contains('sin-nav')) pantallaInstalar(true);
});

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const vista = $('#vista');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let rutaActual = 'inicio';

// ---------- utilidades de interfaz ----------
let temporizadorAviso;
function aviso(texto, tipo = '') {
  const a = $('#aviso');
  a.textContent = texto;
  a.className = `aviso ${tipo}`;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => a.classList.add('oculto'), 4500);
}

function confirmar(texto, si = 'Aceptar') {
  return new Promise((resolver) => {
    const m = $('#modal');
    $('#modal-texto').textContent = texto;
    $('#modal-si').textContent = si;
    m.classList.remove('oculto');
    const cerrar = (v) => { m.classList.add('oculto'); $('#modal-si').onclick = $('#modal-no').onclick = null; resolver(v); };
    $('#modal-si').onclick = () => cerrar(true);
    $('#modal-no').onclick = () => cerrar(false);
  });
}

function leerArchivo(input) {
  return new Promise((resolver, rechazar) => {
    const f = input.files?.[0];
    if (!f) return resolver(null);
    const lector = new FileReader();
    lector.onload = () => resolver({ nombre: f.name, texto: lector.result });
    lector.onerror = () => rechazar(lector.error);
    lector.readAsText(f, 'utf-8');
  });
}

const diasDesde = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);
const etiquetaOrigen = (o) => `<span class="etiqueta ${esc(String(o).toLowerCase())}">${o === 'IA' ? 'IA' : o === 'coach' ? 'Coach' : 'Propia'}</span>`;

// ---------- entorno: iPhone, instalación y almacenamiento ----------
const esIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esAndroid = () => /Android/i.test(navigator.userAgent);
const esCelular = () => esIOS() || esAndroid();
const instalada = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

async function estadoAlmacenamiento() {
  const s = navigator.storage;
  const persistente = s?.persisted ? await s.persisted() : false;
  let usoMB = null;
  if (s?.estimate) { const e = await s.estimate(); usoMB = (e.usage || 0) / 1048576; }
  return { persistente, usoMB, soportado: !!s?.persist };
}

async function pedirPersistencia() {
  if (!navigator.storage?.persist) return false;
  const ok = await navigator.storage.persist();
  await escribirConfig('almacenamiento_persistente', ok);
  return ok;
}

// ---------- pantallas ----------
const PANTALLAS = { inicio, rutinas, catalogo, ajustes, progreso: () => pantallaProgreso(), dieta: () => pantallaAlimentacion() };

async function ir(ruta) {
  rutaActual = ruta;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('activo', b.dataset.ruta === ruta));
  $('#titulo').textContent = { inicio: 'Entreno', progreso: 'Progreso', dieta: 'Alimentación', rutinas: 'Rutinas', catalogo: 'Catálogo', ajustes: 'Ajustes' }[ruta];
  vista.onclick = null;
  vista.oninput = null;
  vista.onchange = null;
  // Al cambiar de menú nunca se queda oculta la barra de abajo.
  document.activeElement?.blur?.();
  document.body.classList.remove('teclado');
  try {
    await PANTALLAS[ruta]();
  } catch (e) {
    vista.innerHTML = `<div class="tarjeta"><h2>Ocurrió un error</h2><p class="tenue">${esc(e.message)}</p><p class="tenue">Quedó en Ajustes → Registro de errores.</p></div>`;
    registrarError(ruta, e.message, e.stack);
  }
  window.scrollTo(0, 0);
}

function pantallaInstalar(yaInstalada = false) {
  document.body.classList.add('sin-nav');
  $('#titulo').textContent = 'Instala Entreno';
  if (esAndroid()) {
    vista.innerHTML = `
    <div class="tarjeta instalar">
      <div class="grande">📲</div>
      <h2>${yaInstalada ? 'Lista: ábrela desde el ícono' : 'Primero instálala en tu teléfono'}</h2>
      <p class="tenue">${yaInstalada
        ? 'Cierra esta pestaña y abre <b>Entreno</b> desde la pantalla principal o el cajón de apps.'
        : 'En una pestaña del navegador, Chrome puede borrar tus registros y sus datos quedan separados de los de la app. Por eso aquí no se registra nada.'}</p>
      ${yaInstalada ? '' : promptInstalar
        ? '<button class="btn ancho" id="instalar-ya">Instalar Entreno</button><p class="tenue">Si el botón no responde, usa los pasos de abajo.</p>'
        : ''}
      ${yaInstalada ? '' : `<ol>
        <li>Abre esta página en <b>Chrome</b>.</li>
        <li>Toca <b>⋮</b> (arriba a la derecha).</li>
        <li>Elige <b>Instalar app</b> o <b>Agregar a pantalla principal</b> y confirma.</li>
        <li>Abre <b>Entreno</b> desde el ícono nuevo.</li>
      </ol>`}
    </div>`;
    $('#instalar-ya')?.addEventListener('click', async () => {
      const p = promptInstalar;
      if (!p) return;
      p.prompt();
      const { outcome } = await p.userChoice;
      promptInstalar = null;
      if (outcome !== 'accepted') pantallaInstalar();
    });
    return;
  }
  vista.innerHTML = `
    <div class="tarjeta instalar">
      <div class="grande">📲</div>
      <h2>Primero instálala en tu pantalla de inicio</h2>
      <p class="tenue">Abierta en Safari, iOS puede borrar tus registros si pasas 7 días sin entrar,
      y sus datos quedan separados de los del ícono. Por eso aquí no se registra nada.</p>
      <ol>
        <li>Toca el botón <b>≡</b> a la izquierda de la dirección, en la barra de abajo
        (si ves el cuadro con la flecha hacia arriba, tócalo directo).</li>
        <li>Elige <b>Compartir</b>; si no aparece, búscalo en <b>Más (···)</b>.</li>
        <li>Toca <b>Agregar a inicio</b> (desliza hacia abajo si no lo ves), deja activado
        <b>Abrir como app web</b> y confirma con <b>Agregar</b>.</li>
        <li>Abre <b>Entreno</b> desde el ícono nuevo.</li>
      </ol>
    </div>`;
}

async function inicio() {
  // Con una sesión abierta, Inicio es la pantalla de registro.
  const enCurso = await sesionEnCurso();
  if (enCurso) return pantallaSesion(enCurso);

  const [rutina, alm, ultimoResp, posicion, nRutinas, ultSes] = await Promise.all([
    rutinaActiva(), estadoAlmacenamiento(), leerConfig('ultimo_respaldo_at'),
    leerConfig('posicion_siguiente', 1), contar('rutinas'), ultimaSesionCompletada(),
  ]);
  // El texto se arma ahora: iOS solo abre Compartir si se llama directo desde el toque.
  const textoUlt = ultSes ? await textoResumen(ultSes.id) : '';
  const htmlUlt = ultSes ? `<div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Última sesión</h2>
      <span class="tenue">${esc(new Date(ultSes.inicio_at).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }))}</span></div>
      <p class="tenue">${esc(ultSes.etiqueta)} · ${ultSes.duracion_min} min · ${ultSes.series_efectivas} series${ultSes.records?.length ? ` · 🏆 ${ultSes.records.length}` : ''}</p>
      <button class="btn sec peq" id="compartir-ult">Compartir resumen</button></div>` : '';

  let htmlSesion;
  if (!rutina) {
    htmlSesion = `<div class="tarjeta"><h2>Sin rutina activa</h2>
      <p class="tenue">${nRutinas ? 'Elige cuál usar en Rutinas.' : 'Importa la rutina de tu coach en Rutinas.'}</p>
      <button class="btn" data-ir="rutinas">Ir a Rutinas</button></div>`;
  } else {
    const sec = rutina.secuencia;
    const pos = Math.min(Math.max(1, posicion), sec.length);
    const paso = sec[pos - 1];
    const dia = rutina.dias.find((d) => d.numero === paso.dia);
    const efectivas = dia.ejercicios.filter((e) => !e.calentamiento).reduce((s, e) => s + e.series, 0);
    const bloque = await estadoBloque(new Date().toLocaleDateString('en-CA'));
    htmlSesion = `<div class="tarjeta">
      <div class="fila entre"><span class="tenue">Siguiente sesión · ${pos} de ${sec.length}</span>${etiquetaOrigen(dia.origen || rutina.origen)}</div>
      <h2>${esc(paso.etiqueta || dia.nombre)}</h2>
      ${bloque ? `<p class="${bloque.descarga ? 'sug bajar' : 'tenue'}">${bloque.descarga ? '🔋 ' : ''}Bloque ${bloque.bloque} · semana ${bloque.semana} de ${bloque.de}${bloque.descarga ? ': semana de descarga (una serie menos y 10 % menos peso)' : ''}</p>` : ''}
      <p class="tenue">${dia.ejercicios.length} ejercicios · ${efectivas} series efectivas</p>
      ${listaEjercicios(dia.ejercicios)}
      <div class="fila" style="margin-top:10px">
        <button class="btn sec peq" id="ant">◀ Anterior</button>
        <button class="btn sec peq" id="sig">Siguiente ▶</button>
      </div>
      <button class="btn ancho" style="margin-top:10px" id="iniciar">Iniciar sesión</button>
    </div>`;
  }

  const disp = await disposicion();
  const htmlSalud = tarjetaSalud(disp) + await tarjetaSiguienteComida(esc);

  const dias = diasDesde(ultimoResp);
  // Sesiones terminadas que todavía no están en ningún respaldo: es lo que se perdería si falla el teléfono.
  const sinResp = (await estadoLocal(ultimoResp)).posteriores;
  const claseResp = dias === null ? (sinResp ? 'error' : 'alerta') : dias >= 7 && sinResp ? 'error' : sinResp >= 3 ? 'alerta' : 'ok';
  const textoResp = (dias === null ? 'Nunca has respaldado.' : dias === 0 ? 'Último respaldo: hoy.' : `Último respaldo: hace ${dias} día${dias === 1 ? '' : 's'}.`)
    + (sinResp ? ` ${sinResp} sesi${sinResp === 1 ? 'ón' : 'ones'} sin respaldar.` : '');

  // v0.9.0: aviso arriba si llevas 7 días o más sin respaldar (o nunca y ya hay sesiones). El archivo se arma antes del toque.
  const urgeResp = (dias === null && sinResp > 0) || (dias !== null && dias >= 7);
  let archivoResp = urgeResp ? await armarRespaldo(VERSION) : null;
  const htmlAvisoResp = urgeResp ? `<div class="tarjeta aviso-resp"><div class="sug bajar">💾 ${esc(textoResp)}</div>
      <p class="tenue">En Compartir elige Guardar en Archivos → Google Drive → ENTRENAMIENTO → RESPALDOS.</p>
      <button class="btn ancho" id="resp-ahora">Respaldar ahora</button></div>` : '';

  vista.innerHTML = `${htmlAvisoResp}${htmlSesion}${htmlSalud}${htmlUlt}
    <div class="tarjeta"><h2>Estado</h2>
      <div class="estado"><span class="punto ${alm.persistente ? 'ok' : 'alerta'}"></span>
        <div>${alm.persistente ? 'Almacenamiento persistente activo.' : 'Almacenamiento persistente sin confirmar.'}
        ${alm.persistente ? '' : '<br><button class="btn peq" id="persistir">Pedirlo ahora</button>'}</div></div>
      <div class="estado"><span class="punto ${claseResp}"></span>
        <div>${textoResp}${claseResp !== 'ok' ? '<br><button class="btn peq" data-ir="ajustes">Respaldar</button>' : ''}</div></div>
      <div class="estado"><span class="punto ${instalada() || !esCelular() ? 'ok' : 'error'}"></span>
        <div>${instalada() ? 'Abierta desde el ícono instalado.' : 'Abierta en el navegador (modo de prueba en PC).'}</div></div>
    </div>`;

  vista.querySelectorAll('[data-ir]').forEach((b) => (b.onclick = () => ir(b.dataset.ir)));
  conectarSalud(inicio);
  $('#compartir-ult')?.addEventListener('click', async () => avisoCompartir(await compartirTexto(textoUlt)));
  $('#resp-ahora')?.addEventListener('click', async () => {
    try {
      if (archivoResp && await compartirRespaldo(archivoResp)) { aviso('Respaldo exportado.'); inicio(); }
      else archivoResp = await armarRespaldo(VERSION);
    } catch (e) {
      aviso(`No se pudo exportar: ${e.message}`, 'error');
      registrarError('inicio', e.message, e.stack);
    }
  });
  $('#persistir')?.addEventListener('click', async () => {
    const ok = await pedirPersistencia();
    aviso(ok ? 'Listo: el iPhone no borrará tus datos.' : 'El sistema no lo concedió. Asegúrate de abrirla desde el ícono.', ok ? '' : 'error');
    inicio();
  });
  if (rutina) {
    const total = rutina.secuencia.length;
    $('#ant').onclick = async () => { await escribirConfig('posicion_siguiente', ((posicion - 2 + total) % total) + 1); inicio(); };
    $('#sig').onclick = async () => { await escribirConfig('posicion_siguiente', (posicion % total) + 1); inicio(); };
    $('#iniciar').onclick = async () => {
      const pos = Math.min(Math.max(1, posicion), total);
      const s = await iniciarSesion(rutina, pos);
      await pantallaSesion(s);
      window.scrollTo(0, 0);
    };
  }
}

// ---------- Apple Salud ----------
function tarjetaSalud(d) {
  const flecha = (v, base, malo) => (v === null || !base ? '' : malo(v, base) ? ' 🔻' : ' ✅');
  const dl = d.ultimaLectura ? diasDesde(d.ultimaLectura) : null;
  const leida = dl === null ? 'Aún no lees datos de Salud.' : dl === 0 ? 'Leída hoy.' : `Última lectura hace ${dl} día${dl === 1 ? '' : 's'}.`;
  const datos = d.sinDatos ? '<p class="tenue">Sin datos de hoy. Corre el atajo «Entreno Salud» y toca Leer Salud.</p>' : `
    <div class="kpis">
      <div><b>${d.sueno ?? '—'}</b><span>h sueño${d.sueno !== null && d.sueno < 6 ? ' 🔻' : ''}</span></div>
      <div><b>${d.vfc ?? '—'}</b><span>VFC ms${flecha(d.vfc, d.vfcBase, (v, b) => v < b * 0.85)}</span></div>
      <div><b>${d.fc ?? '—'}</b><span>FC reposo${flecha(d.fc, d.fcBase, (v, b) => v > b + 5)}</span></div>
    </div>
    ${d.vfcBase || d.fcBase ? `<p class="tenue">Tu promedio de 7 días: VFC ${d.vfcBase ? Math.round(d.vfcBase) : '—'} ms · FC ${d.fcBase ? Math.round(d.fcBase) : '—'} lpm</p>` : '<p class="tenue">Con 3 días de datos se calcula tu promedio.</p>'}
    ${d.frenar ? `<div class="sug mantener">🛌 Recuperación baja (${esc(d.alertas.join(', '))}): hoy la app no te sugerirá subir peso.</div>` : '<div class="sug subir">💪 Listo para entrenar normal.</div>'}`;
  return `<div class="tarjeta"><div class="fila entre"><h2 style="margin:0">Salud de hoy</h2>
      ${d.peso ? `<span class="tenue">Peso ${d.peso.valor} kg</span>` : ''}</div>
    ${datos}
    <p class="tenue">${leida}</p>
    <button class="btn sec peq" id="leer-salud">Leer Salud</button>
    ${HTML_PEGAR_SALUD}</div>`;
}

// Cuadro para pegar a mano cuando no se pudo leer el portapapeles. Lo usan Inicio y la sesión abierta.
const HTML_PEGAR_SALUD = `<div id="pegar-salud" class="oculto">
      <label for="txt-salud">Pega aquí lo que copió el atajo</label>
      <textarea id="txt-salud" rows="3"></textarea>
      <button class="btn peq" id="guardar-salud" style="margin-top:6px">Guardar</button>
    </div>`;

function conectarSalud(recargar) {
  const procesar = async (texto) => {
    try {
      const r = await importarTextoSalud(texto);
      aviso(`Salud: ${r.dias === 1 ? '1 día leído' : `${r.dias} días leídos`}${r.malas ? `, ${r.malas} líneas ignoradas` : ''}.`);
      recargar();
    } catch (e) {
      aviso(e.message, 'error');
      registrarError('salud', e.message, e.stack);
    }
  };
  $('#leer-salud')?.addEventListener('click', async () => {
    let texto = '';
    try { texto = await navigator.clipboard.readText(); } catch (_) { /* sin permiso: se pega a mano */ }
    if (pareceSalud(texto)) return procesar(texto);
    $('#pegar-salud').classList.remove('oculto');
    $('#txt-salud').focus();
    aviso('No encontré los datos. Corre el atajo «Entreno salud» y, al tocar Leer Salud, toca el globito Pegar. También puedes pegarlos aquí.', 'error');
  });
  $('#guardar-salud')?.addEventListener('click', () => procesar($('#txt-salud').value));
}

function listaEjercicios(ejercicios) {
  return `<ul class="lista">${ejercicios.map((e) => `
    <li class="${e.calentamiento ? 'calent' : ''} ${e.biserie ? 'biserie' : ''}">
      <div class="ej-nombre">${esc(e.nombre)}</div>
      <div class="ej-detalle">${textoEsquema(e)} · descanso ${e.descanso_seg >= 120 ? '2 min' : `${e.descanso_seg} s`}${e.biserie ? ` · biserie ${esc(e.biserie)}` : ''}${e.unilateral === true ? ' · a una pierna/brazo' : ''}</div>
      ${e.notas ? `<div class="ej-detalle">📝 ${esc(e.notas)}</div>` : ''}
      ${e.alternativa ? `<div class="ej-detalle">↔ ${esc(e.alternativa)}</div>` : ''}
    </li>`).join('')}</ul>`;
}

async function rutinas() {
  const lista = (await todos('rutinas')).sort((a, b) => (b.activa - a.activa) || a.nombre.localeCompare(b.nombre));
  const pendIA = await sugerenciasIAPendientes();
  vista.innerHTML = `
    <div class="tarjeta"><h2>Importar rutina</h2>
      <p class="tenue">Elige el archivo .json desde Archivos → Google Drive → ENTRENAMIENTO → RUTINAS → _por_cargar.</p>
      <input type="file" id="archivo-rutina" accept="application/json,.json">
    </div>
    <div class="tarjeta"><h2>Sugerencias de la IA</h2>
      <p class="tenue">Archivo <b>sugerencias_AAAA-MM-DD.json</b> de ENTRENAMIENTO → SUGERENCIAS. Se aplican en la siguiente sesión de cada ejercicio, en lugar de la sugerencia automática.</p>
      ${pendIA.length ? `<ul class="tenue">${pendIA.map((s) => `<li>${esc(s.ejercicio)}: ${esc(Array.isArray(s.propuesta.peso) ? s.propuesta.peso.join('/') : s.propuesta.peso)} ${esc(s.propuesta.unidad)} × ${esc(Array.isArray(s.propuesta.reps) ? s.propuesta.reps.join('-') : s.propuesta.reps)}</li>`).join('')}</ul>` : '<p class="tenue">Sin sugerencias pendientes.</p>'}
      <button class="btn ancho" id="pegar-sug">Pegar sugerencias de la IA</button>
      <p class="tenue">Copia la respuesta completa de la IA (o solo el bloque JSON) y toca el botón. También puedes elegir el archivo:</p>
      <div id="caja-sug" class="oculto"><label for="txt-sug">Pega aquí la respuesta de la IA</label>
        <textarea id="txt-sug" rows="4"></textarea><button class="btn peq" id="guardar-sug" style="margin-top:6px">Cargar</button></div>
      <input type="file" id="archivo-sug" accept="application/json,.json">
    </div>
    ${lista.length ? '' : '<p class="tenue">Todavía no hay rutinas.</p>'}
    ${lista.map((r) => `
      <div class="tarjeta">
        <div class="fila entre"><div class="fila">${etiquetaOrigen(r.origen)}${r.activa ? '<span class="etiqueta activa">En uso</span>' : ''}</div>
          <span class="tenue">v${esc(r.version)}</span></div>
        <h2 style="margin-top:8px">${esc(r.nombre)}</h2>
        <p class="tenue">${r.dias.length} días · rotación de ${r.secuencia.length} sesiones${r.estado ? ` · ${esc(r.estado.replaceAll('_', ' '))}` : ''}</p>
        ${r.cambios_vs_base?.length ? `<ul class="tenue">${r.cambios_vs_base.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
        <div class="fila">${r.activa ? '' : `<button class="btn peq" data-activar="${r.id}">Usar esta rutina</button>`}
          <button class="btn sec peq" data-editar="${r.id}">Editar</button></div>
        <details><summary>Ver sesiones</summary>
          ${r.secuencia.map((s) => {
            const d = r.dias.find((x) => x.numero === s.dia);
            return `<h3>${s.posicion}. ${esc(s.etiqueta || d.nombre)}</h3>${listaEjercicios(d.ejercicios)}`;
          }).join('')}
          ${r.indicaciones ? `<h3>Indicaciones</h3><ul class="tenue">${Object.entries(r.indicaciones).filter(([k]) => k !== 'notas').map(([, v]) => `<li>${esc(v)}</li>`).join('')}${(r.indicaciones.notas || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
        </details>
      </div>`).join('')}`;

  $('#archivo-rutina').onchange = async (ev) => {
    try {
      const a = await leerArchivo(ev.target);
      if (!a) return;
      const res = await importarRutina(JSON.parse(a.texto), a.nombre);
      aviso(`${res.reemplazada ? 'Actualizada' : 'Importada'}: ${res.dias} días, ${res.ejercicios} ejercicios${res.nuevos ? `, ${res.nuevos} nuevos en el catálogo` : ''}.`);
      rutinas();
    } catch (e) {
      aviso(`No se pudo importar: ${e.message}`, 'error');
      registrarError('rutinas', e.message, e.stack);
      ev.target.value = '';
    }
  };
  $('#archivo-sug').onchange = async (ev) => {
    try {
      const a = await leerArchivo(ev.target);
      if (!a) return;
      const res = await importarSugerenciasIA(JSON.parse(a.texto));
      aviso(`${res.cargadas} sugerencias cargadas${res.noEncontrados.length ? `. No encontré: ${res.noEncontrados.join(', ')}` : '.'}`, res.noEncontrados.length ? 'error' : '');
      rutinas();
    } catch (e) {
      aviso(`No se pudieron cargar: ${e.message}`, 'error');
      registrarError('rutinas', e.message, e.stack);
      ev.target.value = '';
    }
  };
  const cargarSug = async (texto) => {
    try {
      const res = await importarSugerenciasIA(extraerSugerencias(texto));
      aviso(`${res.cargadas} sugerencias cargadas${res.noEncontrados.length ? `. No encontré: ${res.noEncontrados.join(', ')}` : '.'}`, res.noEncontrados.length ? 'error' : '');
      rutinas();
    } catch (e) {
      aviso(e.message, 'error');
      registrarError('rutinas', e.message, e.stack);
    }
  };
  $('#pegar-sug').onclick = async () => {
    let texto = '';
    try { texto = await navigator.clipboard.readText(); } catch (_) { /* sin permiso: se pega a mano */ }
    if (texto.includes('sugerencias_v1')) return cargarSug(texto);
    $('#caja-sug').classList.remove('oculto');
    $('#txt-sug').focus();
    aviso('No encontré sugerencias en lo copiado. Pégalas en el cuadro.', 'error');
  };
  $('#guardar-sug').onclick = () => cargarSug($('#txt-sug').value);
  vista.querySelectorAll('[data-editar]').forEach((b) => (b.onclick = () => pantallaEditor(Number(b.dataset.editar), { vista, $, esc, aviso, confirmar, volver: rutinas })));
  vista.querySelectorAll('[data-activar]').forEach((b) => (b.onclick = async () => {
    const r = lista.find((x) => x.id === Number(b.dataset.activar));
    if (await confirmar(`¿Usar "${r.nombre}"? La siguiente sesión vuelve a la 1 de su rotación.`, 'Usar')) {
      await activarRutina(r.id);
      aviso('Rutina activa cambiada.');
      rutinas();
    }
  }));
}

let catEditando = null; // id del ejercicio abierto para editar en Catálogo
async function catalogo() {
  const todosEj = await todos('ejercicios');
  const ejercicios = todosEj.filter((e) => e.activo !== false);
  const ocultos = todosEj.filter((e) => e.activo === false);
  // v0.9.4: para decidir si un ejercicio se puede borrar o solo ocultar.
  const [seriesTodas, rutinasTodas, enCurso] = await Promise.all([todos('series'), todos('rutinas'), sesionEnCurso()]);
  const conSeries = new Set(seriesTodas.map((s) => s.ejercicio_id));
  const enRutina = new Set(rutinasTodas.flatMap((r) => r.dias.flatMap((d) => d.ejercicios.map((e) => e.ejercicio_id))));
  const enSesion = new Set((enCurso?.plan || []).map((e) => e.ejercicio_id));
  const usoDe = (e) => [conSeries.has(e.id) && 'tiene series registradas', enRutina.has(e.id) && 'está en una rutina', enSesion.has(e.id) && 'está en la sesión abierta'].filter(Boolean);
  // Los del catálogo inicial volverían a aparecer al abrir la app: esos solo se ocultan.
  const borrable = (e) => e.origen !== 'catalogo' && !usoDe(e).length;
  const grupos = [...new Set(ejercicios.map((e) => e.grupo))].sort();
  // El incremento se guarda en kg. En libras solo hay tres pasos prácticos, los mismos que usa la sesión.
  const unidad = await leerConfig('unidad_peso', 'kg');
  const PASOS_LB = [[2.5, 1.25], [5, 2.5], [10, 5]]; // [lb que ves, kg que se guardan]
  const PASOS_KG = [0.5, 1, 1.25, 2, 2.5, 5, 10];
  const opcionesInc = (e) => {
    if (unidad === 'lb') {
      const actual = e.incremento_kg <= 1.25 ? 1.25 : e.incremento_kg <= 2.5 ? 2.5 : 5;
      return PASOS_LB.map(([lb, k]) => `<option value="${k}" ${k === actual ? 'selected' : ''}>${lb} lb</option>`).join('');
    }
    const lista = PASOS_KG.includes(e.incremento_kg) ? PASOS_KG : [...PASOS_KG, e.incremento_kg].sort((a, b) => a - b);
    return lista.map((k) => `<option value="${k}" ${k === e.incremento_kg ? 'selected' : ''}>${k} kg</option>`).join('');
  };
  vista.innerHTML = `
    <div class="tarjeta">
      <input type="search" id="buscar" placeholder="Buscar ejercicio">
      <select id="grupo" style="margin-top:8px"><option value="">Todos los grupos (${ejercicios.length})</option>
        ${grupos.map((g) => `<option>${esc(g)}</option>`).join('')}</select>
      <p class="tenue" style="margin-bottom:0"><b>Sube de:</b> lo que aumentan los botones − / + y las sugerencias en ese ejercicio. Ajústalo a los discos o mancuernas de tu gimnasio.
      Toca el nombre de un ejercicio para cambiarlo, borrarlo u ocultarlo.</p>
    </div>
    <div class="tarjeta"><ul class="lista" id="lista-ej"></ul></div>
    ${ocultos.length ? `<div class="tarjeta"><details><summary>Ejercicios ocultos (${ocultos.length})</summary><ul class="lista">${ocultos
    .sort((a, b) => a.nombre.localeCompare(b.nombre)).map((e) => `<li><div class="ej-fila"><div><div class="ej-nombre">${esc(e.nombre)}</div><div class="ej-detalle">${esc(e.grupo)}</div></div>
      <button class="btn sec peq" data-mostrar="${e.id}">Mostrar</button></div></li>`).join('')}</ul></details></div>` : ''}
    <div class="tarjeta"><details><summary>Agregar ejercicio</summary>
      <label for="n-nombre">Nombre</label><input id="n-nombre">
      <label for="n-grupo">Grupo muscular</label><select id="n-grupo">${GRUPOS.map((g) => `<option>${g}</option>`).join('')}</select>
      <label for="n-equipo">Equipo</label><select id="n-equipo">${EQUIPOS.map((g) => `<option>${g}</option>`).join('')}</select>
      <label for="n-tipo">Tipo</label><select id="n-tipo"><option value="basico">Básico</option><option value="accesorio" selected>Accesorio</option></select>
      <label for="n-inc">Sube de</label><select id="n-inc">${opcionesInc({ incremento_kg: 2.5 })}</select>
      <button class="btn ancho" id="n-guardar" style="margin-top:12px">Guardar</button>
    </details></div>`;

  const pintar = () => {
    const q = normalizar($('#buscar').value);
    const g = $('#grupo').value;
    const filtrados = ejercicios
      .filter((e) => (!g || e.grupo === g) && (!q || e.nombre_norm.includes(q)))
      .sort((a, b) => a.grupo.localeCompare(b.grupo) || a.nombre.localeCompare(b.nombre));
    $('#lista-ej').innerHTML = filtrados.map((e) => `
      <li><div class="ej-fila"><div><button class="ej-nombre ej-boton" data-edit="${e.id}">${esc(e.nombre)} <span class="tenue">${catEditando === e.id ? '▴' : '✎'}</span></button>
      <div class="ej-detalle">${esc(e.grupo)} · ${esc(e.equipo)} · ${e.tipo === 'basico' ? 'básico' : 'accesorio'}${e.origen === 'rutina' ? ' · agregado por una rutina' : e.origen === 'sesion' ? ' · agregado en una sesión' : e.origen === 'propio' ? ' · agregado por ti' : ''}</div></div>
      <label class="inc-ej"><span class="tenue">Sube de</span><select data-inc="${e.id}" aria-label="Incremento de ${esc(e.nombre)}">${opcionesInc(e)}</select></label></div>
      ${catEditando === e.id ? formEditar(e) : ''}</li>`).join('')
      || '<li class="tenue">Sin resultados.</li>';
  };
  const formEditar = (e) => {
    const uso = usoDe(e);
    return `<div class="cambio" id="ed-ej">
      <label for="e-nombre">Nombre</label><input id="e-nombre" value="${esc(e.nombre)}">
      <label for="e-grupo">Grupo muscular</label><select id="e-grupo">${[...new Set([...GRUPOS, e.grupo])].map((g) => `<option ${g === e.grupo ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
      <label for="e-equipo">Equipo</label><select id="e-equipo">${[...new Set([...EQUIPOS, e.equipo])].map((g) => `<option ${g === e.equipo ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
      <label for="e-tipo">Tipo</label><select id="e-tipo"><option value="basico" ${e.tipo === 'basico' ? 'selected' : ''}>Básico</option><option value="accesorio" ${e.tipo !== 'basico' ? 'selected' : ''}>Accesorio</option></select>
      <div class="fila" style="margin-top:10px"><button class="btn peq" data-acc-ej="guardar">Guardar</button>
        ${borrable(e) ? '<button class="btn sec peq" data-acc-ej="borrar">Borrar</button>' : '<button class="btn sec peq" data-acc-ej="ocultar">Ocultar</button>'}
        <button class="btn sec peq" data-acc-ej="cerrar">Cerrar</button></div>
      <p class="tenue">${borrable(e) ? 'No tiene series ni está en ninguna rutina: se puede borrar.'
    : `No se puede borrar porque ${uso.length ? uso.join(' y ') : 'es del catálogo inicial'}. «Ocultar» lo quita de las listas y conserva tu historial.`}</p>
    </div>`;
  };
  $('#buscar').oninput = pintar;
  $('#grupo').onchange = pintar;
  pintar();
  $('#lista-ej').onchange = async (ev) => {
    const sel = ev.target.closest('[data-inc]');
    if (!sel) return;
    const e = ejercicios.find((x) => x.id === Number(sel.dataset.inc));
    if (!e) return;
    try {
      e.incremento_kg = Number(sel.value);
      await guardar('ejercicios', e);
      aviso(`${e.nombre}: ahora sube de ${sel.options[sel.selectedIndex].text}.`);
    } catch (err) {
      aviso(`No se pudo guardar: ${err.message}`, 'error');
      registrarError('catalogo', err.message, err.stack);
    }
  };

  $('#lista-ej').onclick = async (ev) => {
    const ed = ev.target.closest('[data-edit]');
    if (ed) { catEditando = catEditando === Number(ed.dataset.edit) ? null : Number(ed.dataset.edit); return pintar(); }
    const acc = ev.target.closest('[data-acc-ej]')?.dataset.accEj;
    const e = ejercicios.find((x) => x.id === catEditando);
    if (!acc || !e) return;
    try {
      if (acc === 'cerrar') { catEditando = null; return pintar(); }
      if (acc === 'guardar') {
        const nombre = $('#e-nombre').value.trim();
        if (nombre.length < 3) return aviso('Escribe el nombre completo.', 'error');
        const norm = normalizar(nombre);
        const otro = todosEj.find((x) => x.nombre_norm === norm && x.id !== e.id);
        if (otro) return aviso(`Ya existe «${otro.nombre}»${otro.activo === false ? ' (oculto)' : ''}.`, 'error');
        Object.assign(e, { nombre, nombre_norm: norm, grupo: $('#e-grupo').value, equipo: $('#e-equipo').value, tipo: $('#e-tipo').value });
        await guardar('ejercicios', e);
        aviso(`Guardado: ${nombre}. Tu historial se conserva.`);
      }
      if (acc === 'borrar') {
        if (!borrable(e)) return;
        if (!(await confirmar(`¿Borrar «${e.nombre}» del catálogo? No tiene series ni está en ninguna rutina. No se puede deshacer.`, 'Borrar'))) return;
        await borrar('ejercicios', e.id);
        aviso(`Borrado: ${e.nombre}.`);
      }
      if (acc === 'ocultar') {
        if (!(await confirmar(`¿Ocultar «${e.nombre}»? Ya no saldrá en las listas para cambiar o agregar; tu historial se conserva y puedes mostrarlo otra vez al final del Catálogo.`, 'Ocultar'))) return;
        await guardar('ejercicios', { ...e, activo: false });
        aviso(`Oculto: ${e.nombre}.`);
      }
      catEditando = null;
      catalogo();
    } catch (err) {
      aviso(`No se pudo guardar: ${err.message}`, 'error');
      registrarError('catalogo', err.message, err.stack);
    }
  };
  vista.querySelectorAll('[data-mostrar]').forEach((b) => (b.onclick = async () => {
    const e = ocultos.find((x) => x.id === Number(b.dataset.mostrar));
    if (!e) return;
    await guardar('ejercicios', { ...e, activo: true });
    aviso(`${e.nombre} vuelve a aparecer.`);
    catalogo();
  }));

  $('#n-guardar').onclick = async () => {
    const nombre = $('#n-nombre').value.trim();
    if (!nombre) return aviso('Escribe el nombre.', 'error');
    const norm = normalizar(nombre);
    if (await porIndice('ejercicios', 'nombre_norm', norm)) return aviso('Ese ejercicio ya existe.', 'error');
    await guardar('ejercicios', {
      nombre, nombre_norm: norm, grupo: $('#n-grupo').value, equipo: $('#n-equipo').value,
      tipo: $('#n-tipo').value, incremento_kg: Number($('#n-inc').value) || 2.5,
      activo: true, origen: 'propio', creado_at: new Date().toISOString(),
    });
    aviso('Ejercicio agregado.');
    catalogo();
  };
}

async function ajustes() {
  const [alm, errores, ultimoResp, unidad, previa, sistema] = await Promise.all([estadoAlmacenamiento(), todos('errores'), leerConfig('ultimo_respaldo_at'), leerConfig('unidad_peso', 'kg'), copiaPrevia(), leerSistema()]);
  const sinResp = (await estadoLocal(ultimoResp)).posteriores;
  const modoAviso = await leerModoAviso();
  const [barra, aprox, meso] = await Promise.all([leerConfig('barra', { kg: 20, lb: 45 }), leerConfig('calentamiento_auto', true), leerConfig('mesociclo', null)]);
  const hoyIso = new Date().toLocaleDateString('en-CA');
  const bloque = await estadoBloque(hoyIso);
  const BARRAS = unidad === 'lb' ? [45, 35, 25, 20, 15] : [20, 15, 10, 7];
  // El archivo se arma antes del toque: iOS solo abre Compartir si se llama directo desde el gesto.
  let respaldo = await armarRespaldo(VERSION);
  const auto = confAuto();
  const textoErrores = errores.slice().reverse().map((e) => `${e.fecha_hora} [${e.pantalla}] ${e.mensaje}${e.detalle ? `\n  ${e.detalle.split('\n').slice(0, 3).join('\n  ')}` : ''}`).join('\n');

  vista.innerHTML = `
    <div class="tarjeta"><h2>Unidad de peso</h2>
      <p class="tenue">Con la que capturas en el gimnasio. También puedes cambiarla dentro de la sesión; el historial se convierte solo.</p>
      <div class="unidades grande" id="unidad-pref">
        <button data-u="kg" class="${unidad === 'kg' ? 'sel' : ''}">Kilogramos (kg)</button>
        <button data-u="lb" class="${unidad === 'lb' ? 'sel' : ''}">Libras (lb)</button>
      </div>
    </div>
    <div class="tarjeta"><h2>Aviso de descanso</h2>
      <p class="tenue"><b>Fuerte:</b> suena aunque el iPhone esté en silencio o con la pantalla bloqueada, pero pausa la música de otras apps.
      <b>Normal:</b> suena encima de tu música sin detenerla; no suena en silencio ni bloqueado. El iPhone no permite vibrar a esta app.</p>
      <div class="unidades grande" id="aviso-pref">
        <button data-m="fuerte" class="${modoAviso === 'fuerte' ? 'sel' : ''}">Fuerte</button>
        <button data-m="normal" class="${modoAviso === 'normal' ? 'sel' : ''}">Normal</button>
      </div>
      <button class="btn sec peq" id="probar-aviso" style="margin-top:10px">Probar: suena en 5 segundos</button>
    </div>
    <div class="tarjeta"><h2>Barra y discos</h2>
      <p class="tenue">Con barra anotas el peso total; en la sesión verás qué discos poner por lado. Elige cuánto pesa la barra que usas.</p>
      <label for="barra">Peso de la barra (${unidad})</label>
      <select id="barra">${BARRAS.map((b) => `<option value="${b}" ${Number(barra[unidad]) === b ? 'selected' : ''}>${b} ${unidad}</option>`).join('')}</select>
      <label class="fila" style="margin-top:12px;gap:8px"><input type="checkbox" id="aprox" ${aprox ? 'checked' : ''} style="width:auto">
        Mostrar series de aproximación (calentamiento) en los ejercicios básicos</label>
    </div>
    <div class="tarjeta"><h2>Bloques y descarga</h2>
      <p class="tenue">Un bloque dura varias semanas; la última es de <b>descarga</b>: la app quita una serie por ejercicio y sugiere 10 % menos peso. Al terminar empieza otro bloque igual.</p>
      ${bloque ? `<p>Bloque ${bloque.bloque} · semana <b>${bloque.semana} de ${bloque.de}</b>${bloque.descarga ? ' · <b>descarga</b>' : ''}</p>` : '<p class="tenue">Sin bloque activo.</p>'}
      <label for="meso-sem">Semanas por bloque (incluida la de descarga)</label>
      <select id="meso-sem">${[4, 5, 6, 8].map((n) => `<option ${n === (meso?.semanas || 5) ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div class="fila" style="margin-top:10px"><button class="btn peq" id="meso-ini">${meso ? 'Reiniciar: empieza esta semana' : 'Empezar bloque esta semana'}</button>
        ${meso ? '<button class="btn sec peq" id="meso-quitar">Quitar bloques</button>' : ''}</div>
    </div>
    <div class="tarjeta"><h2>Unidad de alimentos</h2>
      <p class="tenue">Cómo ves las cantidades del plan. Solo se convierten gramos y mililitros; piezas, tazas y rebanadas se quedan igual.</p>
      <div class="unidades grande" id="sistema-pref">
        <button data-s="metrico" class="${sistema === 'metrico' ? 'sel' : ''}">Gramos y ml</button>
        <button data-s="eeuu" class="${sistema === 'eeuu' ? 'sel' : ''}">Onzas</button>
      </div>
    </div>
    <div class="tarjeta"><h2>Apple Salud</h2>
      <p class="tenue">Lo normal es correr el atajo y tocar <b>Leer Salud</b> en Inicio (o dentro de la sesión). Aquí puedes cargar un archivo
      <b>salud_AAAA-MM-DD</b> de los que el atajo guarda en Archivos → iCloud Drive → Shortcuts.</p>
      <input type="file" id="archivo-salud" accept=".txt,text/plain">
    </div>
    <div class="tarjeta"><h2>Respaldo</h2>
      <p class="tenue">${ultimoResp ? `Último: ${new Date(ultimoResp).toLocaleString('es-MX')}` : 'Nunca has respaldado.'}${sinResp ? ` <b>${sinResp} sesi${sinResp === 1 ? 'ón' : 'ones'} sin respaldar.</b>` : ''}</p>
      <p class="tenue">Incluye todo: sesiones, series, rutinas, catálogo, Salud, sugerencias, alimentación y ajustes. En Compartir elige
      <b>Guardar en Archivos → Google Drive → Mi unidad → ENTRENAMIENTO → RESPALDOS</b>.</p>
      <button class="btn ancho" id="exportar">Exportar respaldo (${(respaldo.size / 1024).toFixed(0)} KB)</button>
      <h3>Respaldo automático a Drive</h3>
      <p class="tenue">${auto.url ? '✅ Activo: al cerrar cada sesión se guarda solo en ENTRENAMIENTO → RESPALDOS.' : 'Apagado. Pega la dirección y la clave de tu Apps Script (guía: ENTRENAMIENTO → HERRAMIENTAS → LEEME respaldo automatico).'}</p>
      <label for="auto-url">Dirección del Apps Script (termina en /exec)</label>
      <input type="url" id="auto-url" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(auto.url)}" placeholder="https://script.google.com/macros/s/…/exec">
      <label for="auto-clave">Clave</label>
      <input type="password" id="auto-clave" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(auto.clave)}">
      <div class="fila" style="margin-top:10px">
        <button class="btn peq" id="auto-guardar">Guardar y probar</button>
        ${auto.url ? '<button class="btn sec peq" id="auto-quitar">Apagar</button>' : ''}
      </div>
      <h3>Restaurar</h3>
      <p class="tenue">Para un teléfono nuevo o si se perdieron los datos. Elige el archivo <b>entreno_AAAA-MM-DD_HHMM.json</b> más reciente
      de Archivos → Google Drive → ENTRENAMIENTO → RESPALDOS. Reemplaza todo lo que hay en este teléfono.</p>
      <label for="archivo-resp">Restaurar desde un respaldo</label>
      <input type="file" id="archivo-resp" accept="application/json,.json">
      ${previa ? `<p class="tenue" style="margin-top:12px">Antes de la última restauración se guardó una copia de lo que tenías
        (${esc(new Date(previa.guardada_at).toLocaleString('es-MX'))}: ${previa.resumen.sesiones} sesiones, ${previa.resumen.series} series).</p>
        <button class="btn sec peq" id="deshacer-rest">Deshacer la restauración</button>` : ''}
    </div>
    <div class="tarjeta"><h2>Almacenamiento</h2>
      <p>${alm.persistente ? '✅ Persistente: iOS no borrará los datos.' : '⚠️ Sin almacenamiento persistente.'}</p>
      <p class="tenue">Uso: ${alm.usoMB === null ? 'sin dato' : `${alm.usoMB.toFixed(2)} MB`} · Instalada: ${instalada() ? 'sí' : 'no'}</p>
      ${alm.persistente ? '' : '<button class="btn peq" id="persistir">Pedir almacenamiento persistente</button>'}
    </div>
    <div class="tarjeta"><h2>Registro de errores (${errores.length})</h2>
      ${errores.length ? `<pre class="errores">${esc(textoErrores)}</pre>
        <div class="fila"><button class="btn sec peq" id="copiar-err">Copiar</button></div>` : '<p class="tenue">Sin errores.</p>'}
    </div>
    <p class="tenue" style="text-align:center">Entreno v${VERSION}</p>`;

  $('#archivo-salud').onchange = async (ev) => {
    try {
      const a = await leerArchivo(ev.target);
      if (!a) return;
      const r = await importarTextoSalud(a.texto);
      aviso(`Salud: ${r.dias === 1 ? '1 día leído' : `${r.dias} días leídos`}${r.malas ? `, ${r.malas} líneas ignoradas` : ''}.`);
    } catch (e) {
      aviso(e.message, 'error');
      registrarError('salud', e.message, e.stack);
    }
    ev.target.value = '';
  };
  $('#unidad-pref').onclick = async (ev) => {
    const u = ev.target.closest('[data-u]')?.dataset.u;
    if (!u) return;
    await escribirConfig('unidad_peso', u);
    aviso(u === 'lb' ? 'Capturarás en libras.' : 'Capturarás en kilogramos.');
    ajustes();
  };
  $('#aviso-pref').onclick = async (ev) => {
    const m = ev.target.closest('[data-m]')?.dataset.m;
    if (!m) return;
    await guardarModoAviso(m);
    aviso(m === 'fuerte' ? 'Aviso fuerte: suena en silencio y con la pantalla bloqueada.' : 'Aviso normal: no interrumpe tu música.');
    ajustes();
  };
  // Sin esperas antes de probarAviso: el iPhone solo deja iniciar el sonido directo desde el toque.
  $('#probar-aviso').onclick = () => {
    probarAviso().then((m) => aviso(m === 'fuerte'
      ? 'En 5 segundos suenan los pitidos. Pon el iPhone en silencio o bloquea la pantalla para comprobarlo.'
      : 'En 5 segundos suenan los pitidos (deja la app abierta y el iPhone con sonido).'));
  };
  $('#barra').onchange = async (ev) => {
    await escribirConfig('barra', { ...barra, [unidad]: Number(ev.target.value) });
    aviso(`Barra de ${ev.target.value} ${unidad}.`);
  };
  $('#aprox').onchange = async (ev) => {
    await escribirConfig('calentamiento_auto', ev.target.checked);
    aviso(ev.target.checked ? 'Verás las series de aproximación.' : 'Sin series de aproximación.');
  };
  $('#meso-sem').onchange = async (ev) => {
    if (!meso) return;
    await escribirConfig('mesociclo', { ...meso, semanas: Number(ev.target.value) });
    aviso(`Bloques de ${ev.target.value} semanas.`);
    ajustes();
  };
  $('#meso-ini').onclick = async () => {
    const d = new Date(`${hoyIso}T12:00:00`);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    await escribirConfig('mesociclo', { inicio: d.toLocaleDateString('en-CA'), semanas: Number($('#meso-sem').value) });
    aviso(`Bloque iniciado: esta es la semana 1 de ${$('#meso-sem').value}.`);
    ajustes();
  };
  $('#meso-quitar')?.addEventListener('click', async () => {
    await escribirConfig('mesociclo', null);
    aviso('Sin bloques: no habrá semanas de descarga automáticas.');
    ajustes();
  });
  $('#sistema-pref').onclick = async (ev) => {
    const s = ev.target.closest('[data-s]')?.dataset.s;
    if (!s) return;
    await guardarSistema(s);
    aviso(s === 'eeuu' ? 'Verás los alimentos en onzas.' : 'Verás los alimentos en gramos y mililitros.');
    ajustes();
  };
  $('#exportar').onclick = async () => {
    try {
      if (await compartirRespaldo(respaldo)) aviso('Respaldo exportado.');
      respaldo = await armarRespaldo(VERSION);
    } catch (e) {
      aviso(`No se pudo exportar: ${e.message}`, 'error');
      registrarError('ajustes', e.message, e.stack);
    }
  };
  $('#auto-guardar').onclick = async () => {
    try {
      guardarConfAuto($('#auto-url').value, $('#auto-clave').value);
    } catch (e) { aviso(e.message, 'error'); return; }
    if (!confAuto().url) { aviso('Respaldo automático apagado.'); ajustes(); return; }
    aviso('Probando: enviando un respaldo a Drive…');
    const r = await respaldoAutomatico(VERSION);
    if (r.estado === 'ok') aviso(`Listo: ${r.nombre} quedó en Drive. Desde ahora se respalda solo.`);
    else {
      aviso(`Guardado, pero la prueba falló: ${r.estado === 'sin_internet' ? 'sin internet' : r.mensaje}.`, 'error');
      if (r.estado === 'error') registrarError('ajustes', `Respaldo automático: ${r.mensaje}`);
    }
    ajustes();
  };
  $('#auto-quitar')?.addEventListener('click', async () => {
    if (!(await confirmar('Se apagará el respaldo automático (el manual sigue disponible). ¿Apagar?', 'Apagar'))) return;
    guardarConfAuto('', '');
    aviso('Respaldo automático apagado.');
    ajustes();
  });
  $('#archivo-resp').onchange = async (ev) => {
    try {
      const a = await leerArchivo(ev.target);
      if (!a) return;
      // Primero se revisa el archivo completo; la base no se toca hasta que confirmes.
      const { datos, resumen, verificado, ultima, sinAlimentacion } = await leerRespaldo(a.texto);
      const local = await estadoLocal(datos.exportado_at);
      const fecha = new Date(datos.exportado_at).toLocaleString('es-MX');
      const perder = local.posteriores
        ? ` ATENCIÓN: en este teléfono hay ${local.posteriores} sesi${local.posteriores === 1 ? 'ón más reciente' : 'ones más recientes'} que el respaldo y se quitará${local.posteriores === 1 ? '' : 'n'}.`
        : '';
      const ok = await confirmar(`Respaldo del ${fecha}${verificado ? ' (verificado)' : ''}: ${resumen.sesiones} sesiones${ultima ? ` (la última, del ${ultima})` : ''}, ${resumen.series} series, ${resumen.rutinas} rutinas, ${resumen.salud} registros de Salud. Se reemplazará TODO lo que hay en este teléfono (${local.sesiones} sesiones).${perder}${sinAlimentacion ? ' Este respaldo no trae Alimentación: el plan y el registro de comidas del teléfono se conservan.' : ` Incluye ${resumen.dietas} plan${resumen.dietas === 1 ? '' : 'es'} de alimentación y ${resumen.registro_comidas} marcas de comidas.`} ¿Restaurar?`, 'Restaurar');
      if (ok) {
        await restaurarRespaldo(datos, VERSION);
        await reiniciarEstado();
        aviso('Respaldo restaurado. Si te equivocaste, aquí mismo puedes deshacerlo.');
        ajustes();
      } else ev.target.value = '';
    } catch (e) {
      aviso(`No se pudo restaurar: ${e.message}`, 'error');
      registrarError('ajustes', e.message, e.stack);
      ev.target.value = '';
    }
  };
  $('#deshacer-rest')?.addEventListener('click', async () => {
    if (!(await confirmar('Se quitará lo restaurado y volverá lo que tenías antes de restaurar. ¿Deshacer?', 'Deshacer'))) return;
    try {
      await deshacerRestauracion();
      await reiniciarEstado();
      aviso('Listo: volvió lo que tenías antes de restaurar.');
      ajustes();
    } catch (e) {
      aviso(`No se pudo deshacer: ${e.message}`, 'error');
      registrarError('ajustes', e.message, e.stack);
    }
  });
  $('#persistir')?.addEventListener('click', async () => { await pedirPersistencia(); ajustes(); });
  $('#copiar-err')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(textoErrores); aviso('Copiado.'); } catch (_) { aviso('No se pudo copiar.', 'error'); }
  });
}

// ---------- teclado del iPhone (v0.9.1) ----------
// Al escribir en un cuadro se ocultan la barra inferior y el descanso (que el iPhone deja encima del teclado)
// y, ya abierto el teclado, se acomoda la pantalla para que la serie o el campo queden completos a la vista.
const escribe = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'file', 'button'].includes(el.type)));
let tTeclado = null;
function acomodar(el) {
  if (document.activeElement !== el) return;
  const caja = el.closest('.serie, .plan-ali, .plan-campos, .ed-lista li, .med-campos, .ali-fila') || el;
  const r = caja.getBoundingClientRect();
  const vv = window.visualViewport;
  const arriba = vv ? vv.offsetTop : 0;
  const alto = vv ? vv.height : window.innerHeight;
  // Si no cabe completa entre el borde de arriba y el teclado, se sube o baja lo justo (12 px de margen).
  if (r.top < arriba + 12 || r.bottom > arriba + alto - 12) window.scrollBy(0, r.top - arriba - 12);
}
document.addEventListener('focusin', (ev) => {
  if (!escribe(ev.target)) return;
  clearTimeout(tTeclado);
  document.body.classList.add('teclado');
  const el = ev.target;
  // El teclado tarda en abrir: se acomoda al terminar (resize del visualViewport) y, por si no llega, a los 400 ms.
  const vv = window.visualViewport;
  const una = () => { vv?.removeEventListener('resize', una); acomodar(el); };
  vv?.addEventListener('resize', una);
  setTimeout(una, 400);
});
document.addEventListener('focusout', () => {
  clearTimeout(tTeclado);
  // Espera un poco: si pasas de peso a reps no se quita y vuelve a poner (sin parpadeo).
  tTeclado = setTimeout(revisarTeclado, 150);
});
// v0.9.2: el iPhone NO avisa (focusout) cuando el cuadro enfocado desaparece porque la pantalla se volvió a dibujar
// (p. ej. al tocar ✓ o al cambiar de menú). Por eso se revisa también cada medio segundo, al tocar y al cerrar el
// teclado: si ya no hay un cuadro activo y visible, se quita el modo teclado y vuelven la barra y el descanso.
function revisarTeclado() {
  if (!document.body.classList.contains('teclado')) return;
  const el = document.activeElement;
  if (!escribe(el) || !el.isConnected || !el.offsetParent) document.body.classList.remove('teclado');
}
setInterval(revisarTeclado, 500);
document.addEventListener('touchend', () => setTimeout(revisarTeclado, 300), { passive: true });
document.addEventListener('click', () => setTimeout(revisarTeclado, 300));
window.visualViewport?.addEventListener('resize', () => {
  // Teclado cerrado: el área visible vuelve casi al alto completo de la ventana.
  if (window.visualViewport.height > window.innerHeight * 0.85) setTimeout(revisarTeclado, 100);
});

// ---------- arranque ----------
window.addEventListener('error', (e) => registrarError(rutaActual, e.message, `${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => registrarError(rutaActual, e.reason?.message || e.reason, e.reason?.stack));

async function arrancar() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => registrarError('arranque', 'Service worker: ' + e.message));
  }
  if (esCelular() && !instalada()) return pantallaInstalar();

  await abrir();
  await sembrarCatalogo();
  if (!(await leerConfig('primer_uso_at'))) {
    await escribirConfig('primer_uso_at', new Date().toISOString());
    await escribirConfig('version_esquema', 1);
    await pedirPersistencia();
  }
  configurar({
    vista, $, esc, aviso, confirmar, ir, conectarSalud, htmlPegarSalud: HTML_PEGAR_SALUD,
    armarRespaldo: () => armarRespaldo(VERSION), compartirRespaldo,
    respaldoAutomatico: () => respaldoAutomatico(VERSION),
  });
  configurarProgreso({ vista, $, esc, aviso, confirmar, ir });
  configurarAlimentacion({ vista, $, esc, aviso, confirmar, leerArchivo });
  document.querySelectorAll('#nav button').forEach((b) => (b.onclick = () => ir(b.dataset.ruta)));
  await leerModoAviso();
  await reanudar();
  ir('inicio');
  reintentarRespaldo();
}

// v0.9.3: si quedaron sesiones sin respaldar (p. ej. sin internet en el gimnasio), se reintenta al abrir la app.
async function reintentarRespaldo() {
  try {
    if (!confAuto().url) return;
    const pendientes = (await estadoLocal(await leerConfig('ultimo_respaldo_at'))).posteriores;
    if (!pendientes) return;
    const r = await respaldoAutomatico(VERSION);
    if (r.estado === 'ok') {
      aviso('Respaldo automático guardado en Drive.');
      if (rutaActual === 'inicio' && !(await sesionEnCurso())) inicio();
    } else if (r.estado === 'error') registrarError('arranque', `Respaldo automático: ${r.mensaje}`);
  } catch (e) { registrarError('arranque', e.message, e.stack); }
}

arrancar().catch((e) => {
  vista.innerHTML = `<div class="tarjeta"><h2>No se pudo iniciar</h2><p class="tenue">${esc(e.message)}</p></div>`;
  registrarError('arranque', e.message, e.stack);
});
