# Entreno (app web instalable para iPhone)

Versión 0.5.0.
- Fase 1: estructura de la app, base de datos local, catálogo, rutinas, respaldo y diagnóstico.
- Fase 2: registro de la sesión (peso, reps y RIR por serie), temporizador de descanso, «última vez», récords y cierre con notas y molestias. Unidades kg/lb, instalación en Android y resumen para WhatsApp.
- Fase 3: sugerencias de peso y repeticiones por ejercicio, alerta de estancamiento y sugerencias de la IA por archivo.
- Apple Salud (0.4.0): sueño, VFC, FC en reposo y peso mediante el atajo «Entreno Salud» (guía en `ENTRENAMIENTO\SALUD\LEEME atajo Entreno Salud.md`). Con sueño < 6 h, VFC 15 % bajo tu promedio de 7 días o FC en reposo +5 lpm, las sugerencias de subir se cambian a mantener.
- Fase 4 (0.5.0): pantalla Progreso con Historial (cumplimiento semanal contra tu meta, detalle, compartir y borrar sesión), Ejercicios (máximo estimado, peso más alto y volumen por sesión, con tabla), Volumen (series por grupo muscular contra la zona 10-20), Récords y Cuerpo (peso con promedio de 7 días, sueño y VFC).

## Reglas de progresión (`js/progresion.js`)
Se calculan al abrir la sesión, con la última vez de cada ejercicio, siempre dentro del rango de la rutina:
1. **Sube** el incremento del ejercicio (kg del catálogo; en lb, 5 lb o 2.5 lb) y vuelve al mínimo del rango si completaste el máximo en todas las series con RIR ≥ 1 (regla del coach), o si todas quedaron con RIR ≥ 3.
2. **+1 rep por serie** con el mismo peso si todavía no llegas al máximo.
3. **Mantén** el peso si 2 o más series quedaron al fallo (RIR 0) o bajo el mínimo.
4. **Baja 5 %** si eso pasó 2 sesiones seguidas.
5. **Pirámides** (ej. prensa 20-15-15-12-10): cada serie conserva su peso y sube cuando cumples todas.
6. **Estancamiento**: aviso si en 3 sesiones no superas tu mejor máximo estimado ni tu mejor volumen.
Cada sugerencia queda registrada como aceptada, modificada u omitida.

## Sugerencias de la IA
Archivo `ENTRENAMIENTO\SUGERENCIAS\sugerencias_AAAA-MM-DD.json`, se carga en Rutinas → Sugerencias de la IA:
```json
{ "formato": "sugerencias_v1", "generado": "2026-12-10", "unidad": "lb",
  "sugerencias": [ { "ejercicio": "Press militar con mancuernas sentado", "peso": 50, "reps": [10, 10, 9, 9], "motivo": "..." } ] }
```
Sustituye a la sugerencia automática en la siguiente sesión de ese ejercicio.

## Estructura
- `index.html`, `css/app.css`: interfaz (pantallas Inicio, Rutinas, Catálogo y Ajustes).
- `js/db.js`: base local en IndexedDB. Ya tiene todas las tablas del diseño.
- `js/catalogo.js`: catálogo inicial (45 ejercicios).
- `js/rutinas.js`: importa rutinas en formato `rutina_v1` (los JSON de `RUTINAS\_por_cargar`).
- `js/sesion.js`: pantalla de la sesión en curso, temporizador (basado en la hora de inicio, sobrevive a que iOS congele la app), pantalla encendida y resumen final.
- `js/progresion.js`: reglas de progresión, estancamiento e importación de sugerencias de la IA.
- `js/salud.js`: lee el texto del atajo de Apple Salud y calcula la disposición del día.
- `js/progreso.js` y `js/graficas.js`: pantalla Progreso y gráficas SVG sin librerías (funcionan sin internet).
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
