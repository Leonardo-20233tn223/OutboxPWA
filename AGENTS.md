# AGENTS.md

## Contexto y alcance

- PWA **offline-first** para registrar incidencias con IndexedDB, patrón Outbox, Service Worker, Background Sync y JSONPlaceholder. No hay `package.json`, build, pruebas automatizadas, lint ni CI: los archivos se sirven tal cual. No agregues herramientas ni dependencias.
- La app vive en la raíz: `index.html`, `styles.css`, `app.js`, `db-helper.js`, `sw.js`, `manifest.json` e `icons/`. Interfaz, textos e identificadores en español (`lang="es"`), responsive y sin frameworks CSS.
- API: `https://jsonplaceholder.typicode.com/posts`. El `POST` es real, pero JSONPlaceholder no conserva datos; IndexedDB es la fuente de verdad de la cola.
- Repo git en `main` con remoto `https://github.com/Leonardo-20233tn223/OutboxPWA`; Pages activo en `https://leonardo-20233tn223.github.io/OutboxPWA/`. No hagas commit/push ni publiques salvo petición.
- `README.md` documenta demo, modelo y las cuatro pruebas de defensa.

## Reglas duras

- CERO las dos palabras clave de asincronía moderna: la que marca una función como asíncrona y la que espera una promesa. También en comentarios y HTML. Este archivo no las deletrea a propósito para que un grep del repo dé 0. Usa solo `new Promise`, `.then()`, `.catch()` y `Promise.all()`; en `<script>` usa `defer`, no el atributo de carga sin bloqueo.
- 100% vanilla: prohibidas librerías, frameworks, CDNs, fuentes externas, `idb`, Dexie, PouchDB y Workbox.
- Rutas locales siempre `./...`; ninguna puede empezar por `/`. Las únicas URLs absolutas permitidas son externas (JSONPlaceholder). Aplica a HTML, CSS, manifest, JS y precache del SW.
- La cola vive en IndexedDB, no en `localStorage` ni en memoria. Código completo: sin marcadores de pendientes ni funciones vacías.

## Base de datos

- `DB_NAME = "outbox-p5-db"`, `DB_VERSION = 3`, store `outbox` con `keyPath: "id"` y `autoIncrement: true`.
- La migración a v3 elimina el store `productos` de la versión anterior y limpia registros antiguos incompatibles.
- Registro: `{ id, payload: { title, body, userId: 1 }, estado, creadoEn, fechaSincronizacion }`.
- `estado` es exactamente `"pendiente"` o `"sincronizado"`.
- `db-helper.js` expone `openDB`, `addRecord`, `getAllRecords`, `deleteRecord`, `clearStore` y `actualizarEstadoRegistro`.
- `actualizarEstadoRegistro(id, nuevoEstado)` debe usar una transacción `readwrite` sobre `outbox`, `store.get(id)`, modificar `estado`/`fechaSincronizacion` y `store.put(registro)`, resolviendo en `tx.oncomplete`. Es la función de la prueba 3.

## app.js

- `cargarIncidenciasIniciales()` lee `getAllRecords()` y renderiza la lista. Es la promesa que rescata la cola al abrir offline.
- El formulario solo tiene título y descripción. Al guardar crea `{ payload: { title, body, userId: 1 }, estado: "pendiente" }`; nunca pierde el registro si falla la red.
- `sincronizarPendientes()`:
  - Filtra registros `pendiente` de IndexedDB.
  - Los convierte con `.map(enviarIncidencia)` en promesas HTTP.
  - Los espera con `Promise.all()`.
  - Marca cada éxito con `actualizarEstadoRegistro(id, "sincronizado")`; no los borra.
  - Se usa en el botón `Sincronizar ahora` y en el fallback sin SyncManager.
- `Purgar Enviadas` elimina solo registros `sincronizado`; las pendientes se conservan.
- `programarSincronizacion()`: con SyncManager registra `sync-outbox`; si el registro falla o no hay soporte, usa la sincronización de página cuando hay red.
- Indicadores: `no disponible`, `preparando…`, `disponible`, `activo` (solo tras `sync.register` exitoso) y `respaldo` (registro fallido).
- El botón `Sincronizar ahora` ejecuta la función de página, lo que permite demostrar la prueba 2 aunque Background Sync esté deshabilitado.
- SW→app: `postMessage({ tipo: "outbox-sincronizado", ids })` y `{ tipo: "outbox-sync-error", mensaje }`; la app vuelve a leer IndexedDB y renderiza.

## sw.js

- `importScripts("./db-helper.js")` al inicio.
- `install`: precachea `./index.html`, `./styles.css`, `./app.js`, `./db-helper.js`, `./manifest.json` y los cuatro iconos. `cache.addAll` es atómico; un 404 aborta la instalación.
- `activate`: borra solo cachés con prefijo `outbox-shell-`; no borres cachés de otras prácticas de Pages.
- `fetch`: cache-first para same-origin GET; navegación con fallback a `./index.html`; ignora non-GET y JSONPlaceholder. No cachees POST.
- `sync` de `sync-outbox`: lee pendientes, hace `POST` a JSONPlaceholder con el `payload`, marca `sincronizado`, notifica a clientes con `includeUncontrolled: true` y rechaza el lote si queda algún fallo para que Background Sync reintente.
- Los registros sincronizados permanecen hasta que el usuario use `Purgar Enviadas`.
- `CACHE_NAME` actual: `outbox-shell-v8`. Súbelo al cambiar assets o lógica del SW; `skipWaiting()`/`clients.claim()` ayudan pero la pestaña abierta puede seguir con JS viejo hasta recargar.

## Verificación

- Servir por HTTP desde la raíz: `python -m http.server 5500` o Live Server (`http://127.0.0.1:5500`). No abras `file://`.
- Sintaxis: `node --check db-helper.js && node --check app.js && node --check sw.js`.
- Manifest: `node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"`.
- Palabras clave prohibidas (debe salir vacío, incluido este archivo): `grep -RInE '\b(a[s]ync|a[w]ait)\b' . --exclude-dir=.git`. El patrón con corchetes evita escribirlas literalmente; no lo simplifiques.
- Rutas: `grep -RInE '(src|href)="/' --include='*.html' .` debe salir vacío. Revisa strings de JS y manifest: ninguna ruta local empieza por `/`.
- DevTools > Application: Manifest sin errores; IndexedDB `outbox-p5-db` v3 (`outbox`); Cache Storage `outbox-shell-v8` con App Shell e iconos; Service Worker activo y controlando; scope de Pages `/OutboxPWA/`.
- Iconos: 192×192, 512×512, 512×512 maskable y 180×180; deben cargar 200.

### Pruebas de defensa

1. **Offline total**: Network Offline; crea dos incidencias; verifica dos `pendiente` en IndexedDB; recarga sin red. El SW sirve el shell y `cargarIncidenciasIniciales()` rescata la cola con `getAllRecords()`.
2. **Lote**: con dos pendientes, vuelve a Online y usa `Sincronizar ahora` o el evento online. `sincronizarPendientes()` mapea el arreglo a promesas HTTP y usa `Promise.all()`; cada éxito pasa a `sincronizado`.
3. **Transacción doble**: abre `db-helper.js` → `actualizarEstadoRegistro`; explica `get` + `put` dentro de `readwrite` y que `readonly` prohibiría la escritura.
4. **Subdirectorio**: `register("./sw.js")` da scope a `https://leonardo-20233tn223.github.io/OutboxPWA/`; `register("/sw.js")` intentaría `https://leonardo-20233tn223.github.io/sw.js`, que no existe, y rompería el offline.

## Trampas del entorno

- No copies `../pwa-practica-5.1/app.js` ni `../pwa-practica-5.1/sw.js`: usan las palabras clave prohibidas. Tampoco copies su `style.css`; aquí el archivo es `styles.css`.
- Los hermanos `../pwa-practica-5.1`, `../GeolocalizaciónPWA` y `../app` son referencia de estilo/estructura, no fuente de código. No los modifiques.
- `cache.addAll` y el manifest deben usar nombres reales; un 404 rompe la instalación. Los iconos existen en `icons/`; si los cambias, actualiza manifest y precache.
- `navigator.onLine` solo descarta conectividad; `true` no garantiza que JSONPlaceholder responda. Intenta y encola ante error/`!ok`.
- En Chrome automatizado/headless, `sync.register` puede rechazar con «Background Sync is disabled». No es un bug: la app usa el fallback de página. El botón `Sincronizar ahora` ejecuta `sincronizarPendientes()` directamente.
- `ignoreCache`/hard reload evita el Service Worker; para probar el shell offline usa recarga normal. Detener el servidor prueba la caché, pero `navigator.onLine` puede seguir en true.
- JSONPlaceholder no persiste; limpiar el sitio elimina las incidencias locales.
