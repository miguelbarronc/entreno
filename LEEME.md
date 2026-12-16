# Entreno (app web instalable para iPhone)

Versión 0.7.0.
- Fase 1: estructura de la app, base de datos local, catálogo, rutinas, respaldo y diagnóstico.
- Fase 2: registro de la sesión (peso, reps y RIR por serie), temporizador de descanso, «última vez», récords y cierre con notas y molestias. Unidades kg/lb, instalación en Android y resumen para WhatsApp.
- Fase 3: sugerencias de peso y repeticiones por ejercicio, alerta de estancamiento y sugerencias de la IA por archivo.
- Apple Salud (0.4.0): sueño, VFC, FC en reposo y peso mediante el atajo «Entreno Salud» (guía en `ENTRENAMIENTO\SALUD\LEEME atajo Entreno Salud.md`). Con sueño < 6 h, VFC 15 % bajo tu promedio de 7 días o FC en reposo +5 lpm, las sugerencias de subir se cambian a mantener.
- Fase 4 (0.5.0): pantalla Progreso con Historial (cumplimiento semanal contra tu meta, detalle, compartir y borrar sesión), Ejercicios (máximo estimado, peso más alto y volumen por sesión, con tabla), Volumen (series por grupo muscular contra la zona 10-20), Récords y Cuerpo (peso con promedio de 7 días, sueño y VFC).
- 0.5.1: el lector de Salud reconoce cada línea por su forma; el encabezado y las secciones son opcionales.
- Fase 5 (0.6.0): respaldo completo y restauración segura (ver abajo). Botón **Leer Salud** dentro de la sesión abierta.
- 0.7.0:
  - **Catálogo → Sube de:** incremento por ejercicio, editable desde el teléfono. Se guarda en kg (`incremento_kg`); en libras solo hay 2.5, 5 y 10 lb (1.25, 2.5 y 5 kg).
  - **Sesión → Cambiar por hoy:** sustituye un ejercicio solo en esa sesión (mismo esquema de series y reps). Ofrece primero los del mismo grupo, busca en todo el catálogo o crea uno nuevo (origen `sesion`). La rutina no cambia; el plan de la sesión guarda `sustituye` con el original. Solo se puede antes de registrar series de ese ejercicio.
  - **Sesión guardada → Respaldar ahora:** exporta el respaldo con la sesión recién cerrada.

- 0.9.3: **Respaldo automático a Drive** al cerrar cada sesión, por medio de un Apps Script de la cuenta personal
  (guía: `ENTRENAMIENTO\HERRAMIENTAS\LEEME respaldo automatico.md`). Se configura en Ajustes (dirección y clave en
  localStorage, fuera de los respaldos). Si no hay internet, reintenta al abrir la app. El respaldo manual sigue igual.
- 0.9.4: **Catálogo → tocar el nombre** para cambiar nombre, grupo, equipo y tipo. **Borrar** solo si no tiene series, no está
  en una rutina ni en la sesión abierta y no es del catálogo inicial; si no, **Ocultar** (`activo: false`, se conserva el
  historial; «Ejercicios ocultos» al final para mostrarlo otra vez). En la sesión, crear un ejercicio nuevo pide
  confirmación. Quitar un ejercicio que se había cambiado deja marcado el original.
- 0.9.5: **Sesión → ⇅ Mover:** subir, bajar o poner un ejercicio justo después de otro (para biseries). Solo cambia el
  orden en pantalla de esa sesión (`sesion.orden_vista`); el plan, `orden_plan` de las series, el reporte y la rutina no cambian.

## Respaldo y restauración (`js/respaldo.js`)
- **Exportar:** Ajustes → Exportar respaldo → Compartir → Guardar en Archivos → Google Drive → Mi unidad → ENTRENAMIENTO → RESPALDOS. En la PC aparece en `H:\Mi unidad\ENTRENAMIENTO\RESPALDOS`.
- **Archivo:** `entreno_AAAA-MM-DD_HHMM.json`, formato `respaldo_entreno_v1`. Lleva las 10 tablas (ejercicios, rutinas, sesiones, series, medidas, molestias, salud, sugerencias, config, errores), el conteo de filas por tabla y la huella SHA-256 de los datos.
- **Aviso:** Inicio y Ajustes muestran cuántas sesiones terminadas todavía no están en ningún respaldo.
- **Restaurar:** Ajustes → Restaurar desde un respaldo. Antes de tocar la base revisa formato, conteos y huella; rechaza archivos cortados o alterados. La confirmación muestra qué trae el respaldo, qué hay en el teléfono y cuántas sesiones más recientes se perderían. Reemplaza todo.
- **Deshacer:** antes de restaurar guarda en el teléfono una copia de lo que había (base aparte, `entreno_seguridad`). Ajustes → Deshacer la restauración vuelve a ese estado.
- Los respaldos de versiones anteriores (sin huella ni conteo) se siguen aceptando.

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
- `js/respaldo.js`: exporta, verifica y restaura el respaldo `entreno_AAAA-MM-DD_HHMM.json`, con copia previa para deshacer.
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
