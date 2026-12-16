// v0.8.8: Reporte semanal dentro de la app, sin la PC. Es la misma lógica que
// HERRAMIENTAS\reporte_semanal.py (si cambias uno, cambia el otro) y produce los mismos dos textos:
//   coach -> texto para WhatsApp      ia -> archivo .md para la IA
// Lleva entreno, alimentación (apego, agua, suplementos, plan del coach) y Salud. Nunca lleva el ciclo.
const LB = 0.45359237;
const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const DIAS_LARGOS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const VOL_MIN = 10, VOL_MAX = 20;
const FLECHA = { sube: '↑', baja: '↓', igual: '=', nuevo: '•' };
const MOMENTO = { pre: 'pre-entreno', post: 'post-entreno' };
const MEDIDAS = [['cintura_cm', 'cintura'], ['pecho_cm', 'pecho'], ['brazo_cm', 'brazo'], ['muslo_cm', 'muslo'], ['cadera_cm', 'cadera']];

// Igual que progresion.calcularBloque (se repite aquí para que el reporte no dependa de la base).
function calcularBloque(meso, fechaIso) {
  if (!meso?.inicio || !(meso.semanas >= 2)) return null;
  const dias = Math.round((deIso(fechaIso) - deIso(meso.inicio)) / 86400000);
  if (dias < 0) return null;
  const semana = (Math.floor(dias / 7) % meso.semanas) + 1;
  return { semana, de: meso.semanas, descarga: semana === meso.semanas };
}

// Redondeo como el de Python (mitades al par), para que la app y la PC den el mismo número.
function rnd(x, n = 0) {
  const m = 10 ** n;
  const y = x * m;
  const f = Math.floor(y);
  const r = y - f === 0.5 ? (f % 2 === 0 ? f : f + 1) : Math.round(y);
  return r / m;
}
function num(v) {
  if (v === null || v === undefined) return '—';
  const x = rnd(Number(v), 2);
  return Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(6)));
}
const deKg = (v, u) => (u === 'lb' ? rnd((v / LB) * 2) / 2 : rnd(v, 2));
const pesoEn = (s, u) => (s.unidad === u && s.peso_ingresado != null ? s.peso_ingresado : deKg(s.peso_kg, u));
const incEn = (inc, u) => (u === 'kg' ? inc : inc <= 1.25 ? 2.5 : inc <= 2.5 ? 5 : 10);
const sinAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const suma = (xs) => xs.reduce((a, b) => a + b, 0);
const prom = (xs) => (xs.length ? suma(xs) / xs.length : null);

// Fechas en hora local, como texto AAAA-MM-DD.
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const deIso = (s) => new Date(`${s}T12:00:00`);
const mas = (s, dias) => { const d = deIso(s); d.setDate(d.getDate() + dias); return iso(d); };
const diaSem = (s) => (deIso(s).getDay() + 6) % 7; // lunes = 0
const fechaCorta = (s) => { const d = deIso(s); return `${DIAS[diaSem(s)]} ${d.getDate()} ${MESES[d.getMonth()]}`; };

function esquema(e) {
  if (Array.isArray(e.reps_por_serie)) return `${e.series}x${e.reps_por_serie.join('/')}`;
  const a = e.reps_min, b = e.reps_max;
  return a === b ? `${e.series}x${a}` : `${e.series}x${a}-${b}`;
}

function leerNotas(texto) {
  const t = String(texto || '').toLowerCase();
  const r = {};
  let m = t.match(/cardio\s*:?\s*(\d+(?:[.,]\d+)?)/);
  if (m) r.cardio_min = Number(m[1].replace(',', '.'));
  m = t.match(/peso\s*:?\s*(\d+(?:[.,]\d+)?)\s*(kg|lb)?/);
  if (m) { r.peso = Number(m[1].replace(',', '.')); r.peso_unidad = m[2] || null; }
  m = t.match(/dieta\s*:?\s*(\d+)\s*\/\s*(\d+)/);
  if (m && Number(m[2]) > 0) r.dieta = [Number(m[1]), Number(m[2])];
  return r;
}

function resumenSeries(series, u) {
  const partes = [];
  let actual = null, reps = [];
  for (const s of series) {
    const p = pesoEn(s, u);
    if (p !== actual) {
      if (reps.length) partes.push(`${num(actual)}×${reps.join(',')}`);
      actual = p; reps = [];
    }
    reps.push(String(s.reps));
  }
  if (reps.length) partes.push(`${num(actual)}×${reps.join(',')}`);
  return partes.join(' / ');
}

function comparar(hoy, antes) {
  if (!antes) return ['nuevo', 'primera vez'];
  const p1 = Math.max(...hoy.map((s) => s.peso_kg)), p0 = Math.max(...antes.map((s) => s.peso_kg));
  const r1 = suma(hoy.map((s) => s.reps)), r0 = suma(antes.map((s) => s.reps));
  if (p1 > p0 + 0.05) return ['sube', 'más peso'];
  if (p1 < p0 - 0.05) return ['baja', 'menos peso'];
  if (r1 > r0) return ['sube', `+${r1 - r0} reps`];
  if (r1 < r0) return ['baja', `${r1 - r0} reps`];
  return ['igual', 'igual'];
}

function toca(sup, dia) {
  if (!Array.isArray(sup.dias)) return true;
  const nombre = DIAS_LARGOS[diaSem(dia)];
  return sup.dias.some((x) => sinAcento(x) === nombre);
}

function textoAlimento(x) {
  if (x.unidad === 'libre') return `${x.alimento} (libre)`;
  const cant = x.cantidad === null || x.cantidad === undefined ? '¿?' : num(x.cantidad);
  let t = `${cant} ${x.unidad || ''} ${x.alimento}`.replace('  ', ' ');
  if (x.nota) t += ` (${x.nota})`;
  for (const s of x.sustitutos || []) t += ` o ${textoAlimento(s)}`;
  return t;
}

// opciones: { hoy, hasta, salud: 'completo'|'disposicion', notas, mancuernas, origen }
export function armarReporte(tablas, opciones = {}) {
  const a = { salud: 'completo', notas: false, mancuernas: 'por_mano', ...opciones };
  const T = (k) => tablas[k] || [];
  const cfg = Object.fromEntries(T('config').map((c) => [c.clave, c.valor]));
  const u = ['kg', 'lb'].includes(cfg.unidad_peso) ? cfg.unidad_peso : 'kg';
  const meta = Number(cfg.meta_semanal) || 5;
  const cat = new Map(T('ejercicios').map((e) => [e.id, e]));
  const clave = (s) => `${s.fecha}|${s.inicio_at || ''}`;
  const completadas = T('sesiones').filter((s) => s.estado === 'completada').sort((x, y) => cmp(clave(x), clave(y)));
  const porSesion = new Map();
  for (const s of T('series')) { if (!porSesion.has(s.sesion_id)) porSesion.set(s.sesion_id, []); porSesion.get(s.sesion_id).push(s); }

  const hoyIso = a.hoy || iso(new Date());
  const ref = a.hasta || hoyIso;
  let lunes = mas(ref, -diaSem(ref));
  const anterior = mas(lunes, -7);
  if (!a.hasta && !completadas.some((s) => lunes <= s.fecha) && completadas.some((s) => anterior <= s.fecha && s.fecha < lunes)) lunes = anterior;
  const ini = lunes, fin = mas(lunes, 6);
  const semana = completadas.filter((s) => ini <= s.fecha && s.fecha <= fin);

  const efectivas = (sid, { orden = null, ejercicio = null } = {}) => {
    let fs = (porSesion.get(sid) || []).filter((x) => !x.es_calentamiento);
    if (orden !== null) fs = fs.filter((x) => x.orden_plan === orden);
    if (ejercicio !== null) fs = fs.filter((x) => x.ejercicio_id === ejercicio);
    return fs.sort((x, y) => x.num_serie - y.num_serie);
  };
  const previas = (ejercicioId, sesion) => {
    const r = [];
    for (const s of [...completadas].reverse()) {
      if (clave(s) >= clave(sesion)) continue;
      const fs = efectivas(s.id, { ejercicio: ejercicioId });
      if (fs.length) r.push([s, fs]);
    }
    return r;
  };

  // ---------- detalle por sesión ----------
  const detalle = [];
  const volumen = new Map();
  const cuenta = { sube: 0, baja: 0, igual: 0, nuevo: 0 };
  const noHechos = [], cambiados = [], fallo = [], sobrados = [], quitados = [], seriesQuitadas = [];
  for (const s of semana) {
    const ejercicios = [];
    (s.plan || []).forEach((e, i) => {
      if (e.calentamiento) return;
      if (e.omitido && e.agregado) return;
      if (e.omitido) {
        const motivo = String(e.omitido.motivo || '').toLowerCase();
        // Si se había cambiado por otro antes de quitarlo, lo que no se hizo es el de la rutina (v0.9.4).
        quitados.push(`${fechaCorta(s.fecha)}: ${e.sustituye?.nombre || e.nombre}${motivo ? ` (${motivo})` : ''}`);
        return;
      }
      const hechas = efectivas(s.id, { orden: i });
      const c = cat.get(e.ejercicio_id) || {};
      // v0.9.1: series quitadas ese día con «− serie» (extras negativo).
      const quit = Math.max(0, -(Number((s.extras || {})[i]) || 0));
      const fila = { sesion: s, orden: i + 1, e, cat: c, hechas, nombre: e.nombre, prev: previas(e.ejercicio_id, s), quit,
        primera_at: hechas.length ? hechas.map((x) => x.completada_at || '').sort(cmp)[0] : '' };
      if (quit && hechas.length) seriesQuitadas.push(`${fechaCorta(s.fecha)}: ${e.nombre} ${hechas.length} de ${e.series} (${quit} quitada${quit > 1 ? 's' : ''})`);
      if (e.sustituye) cambiados.push(`${fechaCorta(s.fecha)}: ${e.nombre} en lugar de ${e.sustituye.nombre}`);
      if (!hechas.length) noHechos.push(`${fechaCorta(s.fecha)}: ${e.nombre} (${esquema(e)})`);
      else {
        [fila.estado, fila.motivo] = comparar(hechas, fila.prev.length ? fila.prev[0][1] : null);
        cuenta[fila.estado] += 1;
        const grupos = String(c.grupo || e.grupo || 'otro').split('/').map((g) => g.trim()).filter(Boolean);
        for (const g of grupos) volumen.set(g, (volumen.get(g) || 0) + hechas.length / grupos.length);
        const n0 = hechas.filter((x) => x.rir === 0).length;
        if (n0) fallo.push(`${e.nombre} (${n0} de ${hechas.length})`);
        if (hechas.length >= e.series - quit && hechas.every((x) => (x.rir || 0) >= 3)) sobrados.push(e.nombre);
      }
      ejercicios.push(fila);
    });
    const reales = ejercicios.filter((f) => f.hechas.length).sort((x, y) => cmp(x.primera_at, y.primera_at));
    reales.forEach((f, n) => { f.orden_real = n + 1; });
    const notasS = leerNotas(s.notas);
    if (s.cardio?.length) {
      notasS.cardio_min = suma(s.cardio.map((c) => c.min || 0));
      notasS.cardio_txt = s.cardio.map((c) => `${c.tipo} ${c.min} min`).join(', ');
    }
    const ord = reales.map((f) => f.orden);
    detalle.push({ s, ejercicios, orden_cambiado: ord.join() !== [...ord].sort((x, y) => x - y).join(), notas: notasS });
  }

  // ---------- salud ----------
  const salud = {};
  for (const f of T('salud')) { (salud[f.tipo] ||= {})[f.fecha] = f.valor; }
  const S = (tipo) => salud[tipo] || {};
  const deSemana = (tipo, desde = ini, hasta = fin) => Object.keys(S(tipo)).sort(cmp).filter((d) => desde <= d && d <= hasta).map((d) => S(tipo)[d]);
  const iniAnt = mas(lunes, -7), finAnt = mas(lunes, -1);
  const sueno = deSemana('sueno_h');
  const bajas = semana.filter((d) => d.disposicion?.frenar);
  const pesosSalud = deSemana('peso_kg').map((v) => deKg(v, u));
  const pesosNotas = [];
  for (const d of detalle) {
    const n = d.notas;
    if ('peso' in n) {
      const pu = n.peso_unidad || u;
      pesosNotas.push(pu === u ? n.peso : deKg(n.peso * (pu === 'lb' ? LB : 1), u));
    }
  }
  const pesoMedida = (m) => (m.unidad === u && m.peso_ingresado != null ? m.peso_ingresado : deKg(m.valor, u));
  const pesosMano = T('medidas').filter((m) => m.tipo === 'peso_kg' && ini <= (m.fecha || '') && (m.fecha || '') <= fin && !(m.fecha in S('peso_kg'))).map(pesoMedida);
  const pesos = pesosSalud.concat(pesosMano).length ? pesosSalud.concat(pesosMano) : pesosNotas;
  const plan = T('dietas').find((x) => x.activa) || null;
  const comidasReg = T('registro_comidas').filter((r) => ini <= (r.fecha || '') && (r.fecha || '') <= fin && (!plan || r.dieta_id === plan.id));
  const diasDieta = [...new Set(comidasReg.filter((r) => r.tipo === 'comida').map((r) => r.fecha))].sort(cmp);
  let lineaDieta = null;
  if (plan && diasDieta.length) {
    const porDia = plan.comidas.length;
    const com = comidasReg.filter((r) => r.tipo === 'comida');
    const h = com.filter((r) => r.estado === 'hecha').length, c = com.filter((r) => r.estado === 'cambios').length, n = com.filter((r) => r.estado === 'no').length;
    const total = porDia * diasDieta.length;
    lineaDieta = `apego ${rnd(((h + c * 0.5) / total) * 100)} % en ${diasDieta.length} días registrados (${h} comidas hechas, ${c} con cambios, ${n} no hechas, ${total - h - c - n} sin marcar)`;
    const aguas = comidasReg.filter((r) => r.tipo === 'agua').map((r) => r.ml || 0);
    if (aguas.length) lineaDieta += `; agua ${rnd(suma(aguas) / aguas.length)} ml al día en promedio (${aguas.length} días)`;
  }
  const cambiosDieta = comidasReg.filter((r) => r.tipo === 'comida' && ['cambios', 'no'].includes(r.estado) && String(r.nota || '').trim())
    .map((r) => `${fechaCorta(r.fecha)}: ${r.nombre || ''} — ${r.nota}`);

  // Alimentación y salud día por día.
  const porDiaFilas = [];
  for (let k = 0; k < 7; k++) {
    const d = mas(lunes, k);
    const regs = comidasReg.filter((r) => r.fecha === d);
    const com = regs.filter((r) => r.tipo === 'comida');
    const h = com.filter((r) => r.estado === 'hecha').length, c = com.filter((r) => r.estado === 'cambios').length, n = com.filter((r) => r.estado === 'no').length;
    const total = plan ? plan.comidas.length : 0;
    const agua = suma(regs.filter((r) => r.tipo === 'agua').map((r) => r.ml || 0));
    const supT = regs.filter((r) => r.tipo === 'suplemento').length;
    const supE = plan ? suma((plan.suplementos || []).filter((s) => toca(s, d)).map((s) => s.veces_al_dia || 1)) : 0;
    let pesoD = d in S('peso_kg') ? deKg(S('peso_kg')[d], u) : null;
    if (pesoD === null) {
      const mm = T('medidas').filter((m) => m.tipo === 'peso_kg' && m.fecha === d);
      if (mm.length) pesoD = pesoMedida(mm.at(-1));
    }
    const f = { fecha: d, plan: total, h, c, n, sin: com.length ? Math.max(0, total - h - c - n) : null, agua: agua || null, supT, supE, peso: pesoD,
      sueno: S('sueno_h')[d] ?? null, vfc: S('vfc_ms')[d] ?? null, fc: S('fc_reposo')[d] ?? null };
    if (com.length || agua || supT || pesoD !== null || f.sueno !== null || f.vfc !== null || f.fc !== null) porDiaFilas.push(f);
  }

  // v0.9.0: medidas tomadas en la semana (cm), con la anterior de cada una.
  const medidas = [];
  for (const [tipo, nombre] of MEDIDAS) {
    const xs = T('medidas').filter((x) => x.tipo === tipo && (x.fecha || '') <= fin).sort((x, y) => cmp(x.fecha, y.fecha));
    const ult = xs.at(-1);
    if (!ult || ult.fecha < ini) continue;
    const ant = xs.filter((x) => x.fecha < ult.fecha).at(-1);
    medidas.push(`${nombre} ${num(ult.valor)}` + (ant ? ` (antes ${num(ant.valor)})` : ''));
  }
  // v0.9.0: semana del bloque de entrenamiento (la última es de descarga).
  const bloque = calcularBloque(cfg.mesociclo, ini);
  const pesoAnt = deSemana('peso_kg', iniAnt, finAnt).map((v) => deKg(v, u));
  const cardio = detalle.filter((d) => 'cardio_min' in d.notas).map((d) => d.notas.cardio_min);
  const dieta = detalle.filter((d) => 'dieta' in d.notas).map((d) => d.notas.dieta);
  const molestias = T('molestias').filter((m) => ini <= (m.fecha || '') && (m.fecha || '') <= fin);
  const records = semana.flatMap((s) => (s.records || []).map((r) => [s.fecha, r]));
  const ids = new Set(semana.map((s) => s.id));
  const sugerencias = T('sugerencias').filter((g) => ids.has(g.sesion_id));
  const rutina = T('rutinas').find((r) => r.activa);
  const nombreRutina = semana.length ? semana.at(-1).rutina_nombre : (rutina?.nombre || '—');
  const dl = deIso(lunes), dd = deIso(fin);
  const periodo = `${dl.getDate()} ${MESES[dl.getMonth()]} al ${dd.getDate()} ${MESES[dd.getMonth()]} ${dd.getFullYear()}`;

  const bajando = [];
  for (const d of detalle) {
    for (const f of d.ejercicios) {
      if (f.hechas.length && f.estado === 'baja' && f.prev.length >= 2 && comparar(f.prev[0][1], f.prev[1][1])[0] === 'baja' && !bajando.includes(f.nombre)) bajando.push(f.nombre);
    }
  }
  const volOrden = [...volumen.entries()].sort((x, y) => y[1] - x[1]);

  // ================= texto para el coach =================
  const w = [];
  w.push(`*Reporte semanal · ${periodo}*`);
  w.push(`Rutina: ${nombreRutina}`);
  if (bloque) w.push(`Bloque: semana ${bloque.semana} de ${bloque.de}${bloque.descarga ? ' · semana de descarga' : ''}`);
  w.push(`Sesiones: ${semana.length} de ${meta}` + (semana.length ? ` · ${suma(semana.map((s) => s.duracion_min || 0))} min en total` : ''));
  if (!semana.length) w.push('Sin sesiones completadas en la semana.');
  else w.push(`Contra la última vez de cada ejercicio: ↑ ${cuenta.sube} · = ${cuenta.igual} · ↓ ${cuenta.baja}` + (cuenta.nuevo ? ` · nuevos ${cuenta.nuevo}` : ''));
  for (const d of detalle) {
    const s = d.s;
    w.push('');
    w.push(`*${fechaCorta(s.fecha)} · ${s.etiqueta}* (${s.duracion_min ?? '—'} min)`);
    if (s.disposicion?.frenar) w.push(`🛌 Recuperación baja: ${(s.disposicion.alertas || []).join(', ')}`);
    for (const f of d.ejercicios) {
      if (!f.hechas.length) { w.push(`✗ ${f.nombre}: no se hizo`); continue; }
      const rirs = f.hechas.map((x) => (x.rir === null || x.rir === undefined ? '—' : String(x.rir))).join(',');
      w.push(`${FLECHA[f.estado]} ${f.nombre}: ${resumenSeries(f.hechas, u)} ${u} (RIR ${rirs})${f.quit ? ` · ${f.quit} serie${f.quit > 1 ? 's' : ''} quitada${f.quit > 1 ? 's' : ''}` : ''}`);
    }
    if (d.orden_cambiado) w.push(`Orden real: ${d.ejercicios.filter((f) => f.hechas.length).sort((x, y) => x.orden_real - y.orden_real).map((f) => f.nombre).join(' → ')}`);
    if (d.notas.cardio_txt) w.push(`Cardio: ${d.notas.cardio_txt}`);
    if (String(s.notas || '').trim()) w.push(`Notas: ${s.notas.trim()}`);
  }
  if (volOrden.length) {
    w.push('', '*Series por grupo* (objetivo 10 a 20)');
    for (const [g, v] of volOrden) w.push(`${g}: ${num(rnd(v, 1))}${v < VOL_MIN ? ' ⬇ bajo' : v > VOL_MAX ? ' ⬆ alto' : ''}`);
  }
  if (records.length) { w.push('', '*Récords*'); for (const [f, r] of records) w.push(`🏆 ${fechaCorta(f)}: ${r}`); }
  if (cambiados.length) w.push('', '*Cambiados solo por ese día*', ...cambiados);
  if (quitados.length) w.push('', '*Quitados solo por ese día*', ...quitados);
  if (molestias.length) {
    w.push('', '*Molestias*');
    for (const m of molestias) w.push(`${fechaCorta(m.fecha)}: ${m.zona_cuerpo} ${m.intensidad}/10` + (m.descripcion ? ` · ${m.descripcion}` : ''));
  }
  w.push('', '*Recuperación y cuerpo*');
  w.push(sueno.length ? `Sueño: ${num(rnd(prom(sueno), 1))} h en promedio (${sueno.length} de 7 noches con dato; ${sueno.filter((x) => x < 6).length} de menos de 6 h)` : 'Sueño: sin datos');
  const vfc = deSemana('vfc_ms'), fc = deSemana('fc_reposo');
  if (vfc.length) w.push(`VFC: ${num(rnd(prom(vfc)))} ms en promedio`);
  if (fc.length) w.push(`FC en reposo: ${num(rnd(prom(fc)))} lpm en promedio`);
  if (pesos.length) {
    let linea = `Peso: ${num(rnd(prom(pesos), 1))} ${u} en promedio (${pesos.length} registros)`;
    if (pesoAnt.length && pesosSalud.length) linea += `; semana anterior ${num(rnd(prom(pesoAnt), 1))}`;
    w.push(linea);
  } else w.push('Peso: sin registros');
  if (medidas.length) w.push(`Medidas (cm): ${medidas.join(', ')}`);
  w.push(cardio.length ? `Cardio: ${cardio.length} sesiones, ${num(suma(cardio))} min` : 'Cardio: sin registros');
  if (lineaDieta) { w.push(`Dieta: ${lineaDieta}`); for (const c of cambiosDieta) w.push(`  ${c}`); }
  else if (dieta.length) w.push(`Dieta: ${suma(dieta.map((x) => x[0]))} de ${suma(dieta.map((x) => x[1]))} comidas en ${dieta.length} días anotados`);
  if (porDiaFilas.length) {
    w.push('', '*Alimentación y salud por día*');
    for (const f of porDiaFilas) {
      const partes = [];
      if (f.sin !== null) partes.push(`comidas ${f.h + f.c} de ${f.plan}` + (f.c ? ` (${f.c} con cambios)` : ''));
      if (f.agua) partes.push(`agua ${num(f.agua)} ml`);
      if (f.supT) partes.push(`suplementos ${f.supT} de ${f.supE}`);
      if (f.peso !== null) partes.push(`peso ${num(f.peso)} ${u}`);
      if (f.sueno !== null) partes.push(`sueño ${num(f.sueno)} h`);
      if (f.vfc !== null) partes.push(`VFC ${num(f.vfc)}`);
      w.push(`${fechaCorta(f.fecha)}: ${partes.join(' · ')}`);
    }
  }
  const preguntas = [];
  if (bajando.length) preguntas.push(`Van 2 veces seguidas a la baja: ${bajando.join(', ')}. ¿Bajo el peso o cambio el ejercicio?`);
  if (noHechos.length) preguntas.push(`Ejercicios planeados que no hice: ${noHechos.slice(0, 4).join('; ')}${noHechos.length > 4 ? '…' : ''}. ¿Los repongo o los dejo?`);
  const bajos = volOrden.filter(([, v]) => v < VOL_MIN).map(([g]) => g);
  if (bajos.length && semana.length >= meta) preguntas.push(`Grupos con menos de ${VOL_MIN} series: ${bajos.sort(cmp).join(', ')}. ¿Agrego volumen?`);
  if (molestias.length) preguntas.push(`¿Ajusto algo por la molestia de ${[...new Set(molestias.map((m) => String(m.zona_cuerpo || '').toLowerCase()))].sort(cmp).join(', ')}?`);
  if (preguntas.length) { w.push('', '*Preguntas*'); preguntas.forEach((p, n) => w.push(`${n + 1}. ${p}`)); }

  // ================= archivo para la IA =================
  const m = [];
  m.push(`# Reporte semanal de entrenamiento · ${ini} a ${fin}`, '', '## Instrucción');
  m.push('Actúa como analista de entrenamiento de fuerza e hipertrofia.', 'Reglas:');
  m.push('- Respeta la unidad de peso y el incremento mínimo de cada ejercicio (tabla «Ejercicios»).');
  m.push('- Compara cada ejercicio contra sus sesiones previas (tabla «Historial previo»), no contra la semana calendario.');
  m.push('- Usa el máximo estimado solo en series de hasta 12 repeticiones; en las demás compara peso × repeticiones.');
  m.push('- No propongas subir carga en sesiones con recuperación baja ni en zonas con molestia.');
  m.push('- Regla de progresión del coach: al completar el máximo del rango en todas las series con buena técnica, subir un incremento.');
  m.push('- No cambies ejercicios, series ni rangos de la rutina: solo propones peso y repeticiones.');
  m.push('- Alimentación: relaciona el apego, el agua, el sueño y el peso con el rendimiento; no cambies el plan del coach, solo señala qué comentar con él.');
  m.push('', 'Entrega dos bloques:');
  m.push('1. Resumen accionable: progresos reales, estancamientos (2 o 3 sesiones sin mejorar), volumen por grupo y máximo 5 preguntas o ajustes para comentar con el coach.');
  m.push('2. Un bloque JSON con este formato exacto, usando SOLO nombres de la tabla «Ejercicios» y pesos múltiplos de su incremento:');
  m.push('```json');
  m.push(`{\n "formato": "sugerencias_v1",\n "generado": "${hoyIso}",\n "unidad": "${u}",\n "sugerencias": [\n  {\n   "ejercicio": "<nombre exacto>",\n   "peso": 0,\n   "reps": [\n    0,\n    0,\n    0\n   ],\n   "motivo": "<una frase>"\n  }\n ]\n}`);
  m.push('```');
  m.push(`«reps» puede ser un número o una lista por serie. El archivo se guarda como \`sugerencias_${hoyIso}.json\`.`);
  m.push('', '## Metadatos');
  m.push(`- periodo: ${ini} a ${fin}`, `- rutina_activa: ${nombreRutina}`);
  const totalPos = semana.length ? semana.at(-1).total_posiciones : (rutina?.secuencia || []).length;
  m.push(`- rotacion: ${totalPos} días en secuencia; meta de ${meta} sesiones por semana`);
  if (bloque) m.push(`- bloque: semana ${bloque.semana} de ${bloque.de}${bloque.descarga ? ' (descarga: una serie menos y 10 % menos peso; no evalúes progresión esta semana)' : ''}`);
  m.push(`- unidad_peso: ${u}`, `- peso_en_mancuernas: ${a.mancuernas.replace('_', ' ')}`, '- peso_con_barra: total (barra más discos de los dos lados)');
  m.push(`- sesiones_completadas: ${semana.length} de ${meta}`, '- rir: repeticiones en reserva (0 = al fallo)');
  m.push(`- respaldo_origen: ${a.origen || 'app'}`);
  m.push('', '## Sesiones', '| fecha_iso | dia_rutina | duracion_min | series_efectivas | disposicion | orden_cambiado | cardio_min | dieta |', '|---|---|---|---|---|---|---|---|');
  for (const d of detalle) {
    const s = d.s, n = d.notas, disp = s.disposicion;
    let dtx;
    if (!disp || disp.sinDatos) dtx = 'sin_datos';
    else if (disp.frenar) dtx = 'recuperacion_baja' + (a.salud === 'completo' ? ` (${(disp.alertas || []).join('; ')})` : '');
    else dtx = 'normal';
    m.push(`| ${s.fecha} | ${s.etiqueta} | ${s.duracion_min ?? ''} | ${s.series_efectivas ?? ''} | ${dtx} | ${d.orden_cambiado ? 'si' : 'no'} | ${'cardio_min' in n ? num(n.cardio_min) : ''} | ${'dieta' in n ? `${n.dieta[0]}/${n.dieta[1]}` : ''} |`);
  }
  if (!detalle.length) m.push('| (sin sesiones) | | | | | | | |');
  m.push('', '## Ejercicios', '| ejercicio | grupo | tipo | equipo | incremento_minimo | unidad |', '|---|---|---|---|---|---|');
  const vistos = new Map();
  for (const d of detalle) for (const f of d.ejercicios) if (!vistos.has(f.nombre)) vistos.set(f.nombre, f);
  const vistosOrden = [...vistos.entries()].sort((x, y) => cmp(x[0], y[0]));
  for (const [nombre, f] of vistosOrden) {
    const c = f.cat;
    m.push(`| ${nombre} | ${c.grupo || f.e.grupo || ''} | ${c.tipo || ''} | ${c.equipo || ''} | ${num(incEn(c.incremento_kg || 2.5, u))} | ${u} |`);
  }
  m.push('', '## Series de la semana (planeado contra hecho)', 'serie_num 0 = ejercicio planeado que no se hizo. resultado = contra la última vez del mismo ejercicio.', '');
  m.push('| fecha_iso | orden_plan | orden_real | ejercicio | sustituye_a | esquema_planeado | serie_num | peso | unidad | reps | rir | resultado |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const d of detalle) {
    for (const f of d.ejercicios) {
      const s = d.s, e = f.e, sust = e.sustituye?.nombre || '';
      if (!f.hechas.length) m.push(`| ${s.fecha} | ${f.orden} | | ${f.nombre} | ${sust} | ${esquema(e)} | 0 | | ${u} | | | no_hecho |`);
      for (const x of f.hechas) {
        const rir = x.rir === null || x.rir === undefined ? '' : x.rir;
        m.push(`| ${s.fecha} | ${f.orden} | ${f.orden_real} | ${f.nombre} | ${sust} | ${esquema(e)} | ${x.num_serie} | ${num(pesoEn(x, u))} | ${u} | ${x.reps} | ${rir} | ${f.estado} (${f.motivo}) |`);
      }
    }
  }
  m.push('', '## Historial previo (hasta 3 sesiones anteriores por ejercicio)', '| ejercicio | fecha_iso | series (peso×reps) | rir | max_estimado |', '|---|---|---|---|---|');
  let hay = false;
  for (const [nombre, f] of vistosOrden) {
    for (const [s, fs] of f.prev.slice(0, 3)) {
      hay = true;
      const e1 = Math.max(0, ...fs.map((x) => x.e1rm_kg || 0));
      const rirs = fs.map((x) => (x.rir === null || x.rir === undefined ? '' : String(x.rir))).join(',');
      m.push(`| ${nombre} | ${s.fecha} | ${resumenSeries(fs, u)} | ${rirs} | ${e1 ? num(deKg(e1, u)) : ''} |`);
    }
  }
  if (!hay) m.push('| (sin sesiones anteriores: es la primera semana registrada) | | | | |');
  m.push('', '## Volumen por grupo (series efectivas en la semana; objetivo 10 a 20)', '| grupo | series |', '|---|---|');
  for (const [g, v] of volOrden) m.push(`| ${g} | ${num(rnd(v, 1))} |`);
  m.push('', '## Señales');
  m.push(`- series_al_fallo (RIR 0): ${fallo.join('; ') || 'ninguna'}`);
  m.push(`- ejercicios_con_todas_las_series_en_RIR_3_o_mas: ${sobrados.join('; ') || 'ninguno'}`);
  m.push(`- dos_veces_seguidas_a_la_baja: ${bajando.join('; ') || 'ninguno'}`);
  m.push(`- no_hechos: ${noHechos.join('; ') || 'ninguno'}`);
  m.push(`- cambiados_por_ese_dia: ${cambiados.join('; ') || 'ninguno'}`);
  m.push(`- quitados_por_ese_dia (decisión del día, no cuentan como estancamiento): ${quitados.join('; ') || 'ninguno'}`);
  m.push(`- series_quitadas_por_ese_dia (decisión del día, no es fallo): ${seriesQuitadas.join('; ') || 'ninguna'}`);
  m.push(`- records: ${records.map(([, r]) => r).join('; ') || 'ninguno'}`);
  m.push('', '## Sugerencias de la semana y qué pasó con ellas', '| fecha_iso | origen | ejercicio | tipo | propuesta | estado |', '|---|---|---|---|---|---|');
  const corto = (v) => (Array.isArray(v) ? (new Set(v).size === 1 ? num(v[0]) : v.map(num).join(',')) : num(v));
  for (const g of [...sugerencias].sort((x, y) => cmp(x.fecha || '', y.fecha || ''))) {
    const p = g.propuesta || {};
    m.push(`| ${g.fecha || ''} | ${g.origen || ''} | ${g.ejercicio || ''} | ${g.tipo || ''} | ${corto(p.peso)} ${p.unidad || ''} × ${corto(p.reps)} | ${g.estado || ''} |`);
  }
  if (!sugerencias.length) m.push('| (ninguna) | | | | | |');
  m.push('', '## Recuperación y cuerpo');
  m.push(`- sesiones_con_recuperacion_baja: ${bajas.length} de ${semana.length}`);
  const completo = a.salud === 'completo';
  if (completo) {
    m.push(`- sueno_promedio_h: ${sueno.length ? num(rnd(prom(sueno), 1)) : 'sin datos'} (${sueno.length} noches; ${sueno.filter((x) => x < 6).length} de menos de 6 h)`);
    m.push(`- vfc_promedio_ms: ${vfc.length ? num(rnd(prom(vfc))) : 'sin datos'}`);
    m.push(`- fc_reposo_promedio: ${fc.length ? num(rnd(prom(fc))) : 'sin datos'}`);
  } else m.push('- detalle_de_salud: omitido (nivel «solo disposición»)');
  m.push(`- peso_corporal_promedio: ${pesos.length ? `${num(rnd(prom(pesos), 1))} ${u}` : 'sin registros'}` + (pesoAnt.length && pesosSalud.length ? ` (semana anterior ${num(rnd(prom(pesoAnt), 1))})` : ''));
  if (medidas.length) m.push(`- medidas_cm: ${medidas.join('; ')}`);
  m.push(cardio.length ? `- cardio: ${cardio.length} sesiones, ${num(suma(cardio))} min` : '- cardio: sin registros');
  if (lineaDieta) m.push(`- dieta: ${lineaDieta}`);
  else m.push(dieta.length ? `- dieta: ${suma(dieta.map((x) => x[0]))} de ${suma(dieta.map((x) => x[1]))} comidas en ${dieta.length} días anotados` : '- dieta: sin registros');
  m.push(`- comidas_con_cambios_o_no_hechas: ${cambiosDieta.join('; ') || 'ninguna con nota'}`);
  m.push('', '## Alimentación y salud por día');
  m.push('| fecha_iso | comidas_plan | hechas | con_cambios | no_hechas | sin_marcar | agua_ml | suplementos_tomados | suplementos_del_plan | peso | sueno_h | vfc_ms | fc_reposo |');
  m.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const f of porDiaFilas) {
    const reg = f.sin !== null;
    m.push(`| ${f.fecha} | ${f.plan || ''} | ${reg ? f.h : ''} | ${reg ? f.c : ''} | ${reg ? f.n : ''} | ${reg ? f.sin : ''} | ${f.agua ? num(f.agua) : ''} | ${f.supT || ''} | ${f.supE || ''} | ${f.peso !== null ? num(f.peso) : ''} | `
      + `${completo && f.sueno !== null ? num(f.sueno) : ''} | ${completo && f.vfc !== null ? num(f.vfc) : ''} | ${completo && f.fc !== null ? num(f.fc) : ''} |`);
  }
  if (!porDiaFilas.length) m.push('| (sin registros) | | | | | | | | | | | | |');
  m.push('', '## Plan de alimentación activo');
  if (plan) {
    m.push(`- nombre: ${plan.nombre} (origen ${plan.origen}` + (plan.vigencia ? `, vigencia ${plan.vigencia}` : '') + ')');
    const aguaMeta = plan.objetivos?.agua_ml;
    if (aguaMeta) m.push(`- meta_de_agua_ml: ${num(aguaMeta)}`);
    m.push('- unidades: tal como las dio el coach (gramos, ml o piezas)');
    for (const c of plan.comidas || []) {
      const extra = [c.hora, MOMENTO[c.momento_entreno]].filter(Boolean);
      m.push(`- ${c.nombre}` + (extra.length ? ` (${extra.join(', ')})` : ''));
      const ops = c.opciones || [];
      for (const o of ops) m.push(`  - ${ops.length > 1 ? `opción ${o.opcion}: ` : ''}${(o.alimentos || []).map(textoAlimento).join('; ')}`);
    }
    const sups = plan.suplementos || [];
    if (sups.length) {
      m.push('- suplementos:');
      for (const s of sups) {
        const horas = (s.horas || []).filter(Boolean);
        const cant = s.cantidad === null || s.cantidad === undefined ? '' : `${num(s.cantidad)} ${s.unidad || ''}`.trim();
        const dias = Array.isArray(s.dias) ? s.dias.join(', ') : 'diario';
        const veces = s.veces_al_dia || 1;
        let mom = s.momento || '';
        if (sinAcento(mom) === 'diario' || sinAcento(mom).includes('veces al dia')) mom = '';
        m.push(`  - ${s.nombre}: ${cant} · ${veces} ${veces === 1 ? 'vez' : 'veces'} al día · ${dias}` + (mom ? ` · ${mom}` : '') + (horas.length ? ` · horas ${horas.join(', ')}` : ''));
      }
    }
  } else m.push('- sin plan cargado en la app');
  m.push('', '## Molestias');
  if (molestias.length) {
    for (const x of molestias) m.push(`- ${x.fecha}: ${x.zona_cuerpo} · intensidad ${x.intensidad}/10` + (a.notas && x.descripcion ? ` · ${x.descripcion}` : ''));
  } else m.push('- ninguna');
  if (a.notas) {
    m.push('', '## Notas de las sesiones');
    const con = detalle.map((d) => d.s).filter((s) => String(s.notas || '').trim());
    if (con.length) for (const s of con) m.push(`- ${s.fecha}: ${s.notas.trim()}`); else m.push('- sin notas');
  }

  const avisos = [];
  const enCurso = T('sesiones').filter((s) => s.estado === 'en_curso');
  if (enCurso.length) avisos.push(`Hay ${enCurso.length} sesión sin terminar; no entra al reporte.`);
  return { ini, fin, sesiones: semana.length, meta, coach: `${w.join('\n')}\n`, ia: `${m.join('\n')}\n`, avisos, porDia: porDiaFilas.length };
}
