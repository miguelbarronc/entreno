// Respaldo completo en JSON: exportar con el menú Compartir de iOS e importar desde Archivos.
import { TABLAS, todos, transaccion, escribirConfig } from './db.js';

export const FORMATO_RESPALDO = 'respaldo_entreno_v1';

const hoy = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export async function armarRespaldo(version) {
  const tablas = {};
  for (const t of Object.keys(TABLAS)) tablas[t] = await todos(t);
  const datos = { formato: FORMATO_RESPALDO, version_app: version, exportado_at: new Date().toISOString(), tablas };
  const nombre = `entreno_${hoy()}.json`;
  return new File([JSON.stringify(datos, null, 1)], nombre, { type: 'application/json' });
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

export function leerRespaldo(texto) {
  const d = JSON.parse(texto);
  if (d.formato !== FORMATO_RESPALDO || !d.tablas) throw new Error('El archivo no es un respaldo de Entreno.');
  const resumen = Object.fromEntries(Object.keys(TABLAS).map((t) => [t, (d.tablas[t] || []).length]));
  return { datos: d, resumen };
}

export async function restaurarRespaldo(d) {
  const nombres = Object.keys(TABLAS);
  await transaccion(nombres, async (tx) => {
    for (const t of nombres) {
      await tx.clear(t);
      for (const fila of d.tablas[t] || []) await tx.put(t, fila);
    }
  });
}
