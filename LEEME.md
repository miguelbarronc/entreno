# Entreno (app web instalable para iPhone)

Versión 0.2.0.
- Fase 1: estructura de la app, base de datos local, catálogo, rutinas, respaldo y diagnóstico.
- Fase 2: registro de la sesión (peso, reps y RIR por serie), temporizador de descanso, «última vez», récords y cierre con notas y molestias.

## Estructura
- `index.html`, `css/app.css`: interfaz (pantallas Inicio, Rutinas, Catálogo y Ajustes).
- `js/db.js`: base local en IndexedDB. Ya tiene todas las tablas del diseño.
- `js/catalogo.js`: catálogo inicial (45 ejercicios).
- `js/rutinas.js`: importa rutinas en formato `rutina_v1` (los JSON de `RUTINAS\_por_cargar`).
- `js/sesion.js`: pantalla de la sesión en curso, temporizador (basado en la hora de inicio, sobrevive a que iOS congele la app), pantalla encendida y resumen final.
- `js/respaldo.js`: exporta e importa el respaldo `entreno_AAAA-MM-DD.json`.
- `sw.js`: guarda la app para que funcione sin internet. **Al publicar cambios, sube `VERSION` aquí y en `js/app.js`.**

## Publicación
- La app se publica en GitHub Pages: solo el contenido de esta carpeta APP, sin rutinas ni respaldos.
- Las rutinas y los datos nunca se suben. Viven en el iPhone y en `H:\Mi unidad\ENTRENAMIENTO`.

## Instalación en el iPhone
1. Abre la URL en Safari.
2. Toca ≡ (o el cuadro con la flecha) → Compartir → Agregar a inicio.
3. Abre la app desde el ícono.
4. En Rutinas → Importar, elige los JSON desde Archivos → Google Drive → ENTRENAMIENTO → RUTINAS → _por_cargar.
5. En Inicio, confirma que diga «Almacenamiento persistente activo».

## Prueba en la PC
```
python -m http.server 8765 --directory "H:\Mi unidad\ENTRENAMIENTO\APP"
```
Después abre http://localhost:8765 en Chrome. En la PC no aparece la pantalla de instalación.
