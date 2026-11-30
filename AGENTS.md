# AGENTS.md

## Contexto y alcance

- PWA estática **Offline-First** con IndexedDB, patrón Outbox y Background Sync. No hay `package.json`, build, pruebas automatizadas, lint ni CI: los archivos se sirven tal cual. No agregues herramientas ni dependencias.
- La app vive en la raíz del repo, no en una subcarpeta: `index.html`, `styles.css`, `app.js`, `db-helper.js`, `sw.js`, `manifest.json` e `icons/`. Interfaz, textos e identificadores en español (`lang="es"`), mobile-first y sin frameworks CSS.
- El foco es el flujo outbox/sync, no un CRUD de dominio completo. La API simulada es JSONPlaceholder.
- Entrega por fases: 5.1 = `db-helper.js` + base de `index.html`; 5.2 = `styles.css`, `manifest.json` y primera `app.js`; 5.3 = `sw.js` + `app.js` final. Si piden una fase, no adelantes archivos de las siguientes; si piden las tres, sepáralas en bloques.
- Estado actual: Fase 3 completa, instalable y desplegada en GitHub Pages: `https://leonardo-20233tn223.github.io/OutboxPWA/`. `sw.js` precachea el App Shell y los iconos, procesa `sync-outbox` y notifica por `postMessage`; `app.js` registra el SW y cubre SyncManager, postMessage, fallback y sincronización manual.
- Guías del curso (contrato original): [5.1](https://josenarvaez.notion.site/Tema-5-1-Persistencia-Estructurada-con-IndexedDB-y-Promisificaci-n-en-Vanilla-JS-41661020854e803a9ba4d3334f334b23), [5.2](https://josenarvaez.notion.site/Tema-5-2-Patr-n-Outbox-CRUD-Offline-con-IndexedDB-y-Despliegue-en-GitHub-Pages-41661020854e80fca65fdce57b792fc2), [5.3](https://josenarvaez.notion.site/Tema-5-3-Background-Sync-API-Comunicaci-n-postMessage-y-Degradaci-n-Elegante-41661020854e8006a6b1ff59ae1aac3a).
- Repo git en `main` con remoto `https://github.com/Leonardo-20233tn223/OutboxPWA`; Pages activo. No hagas commit/push ni publiques salvo petición.

## Reglas duras

- CERO las dos palabras clave de asincronía moderna: la que marca una función como asíncrona y la que espera una promesa. También en comentarios y HTML. Este archivo no las deletrea a propósito para que un grep de todo el repo dé 0. Usa solo `new Promise`, `.then`, `.catch` y `Promise.all`; en `<script>` usa `defer`, no el atributo de carga sin bloqueo.
- 100% vanilla: prohibidas librerías, frameworks, CDNs, fuentes externas, `idb`, Dexie, PouchDB y Workbox.
- Rutas locales siempre `./...`; ninguna puede empezar por `/`. Las únicas URLs absolutas permitidas son externas (la API). Aplica a HTML, CSS, manifest, JS y precache del SW.
- La cola vive en IndexedDB, no en `localStorage` ni en memoria. Código completo: sin `TODO`, marcadores ni funciones vacías.

## Contratos que no deben divergir

- `db-helper.js` se carga como script clásico en `index.html` y con `importScripts('./db-helper.js')` en el SW. Sin `import`/`export`, sin `window`, `document` ni DOM; declara las funciones en el ámbito global (o cuélgalas de `self`). El SW no tiene `window` ni `localStorage`.
- BD `outbox-p5-db` (`DB_VERSION = 1`); store `outbox` con `{ keyPath: 'id', autoIncrement: true }`, creado en `onupgradeneeded` solo si no existe (`db.objectStoreNames.contains('outbox')`). Si cambias el esquema, sube la versión: si no, `onupgradeneeded` no corre y DevTools conserva el esquema viejo. En GitHub Pages compartes origen con otras prácticas: usa un nombre de BD y un prefijo de caché propios.
- `db-helper.js` expone solo promesas: `openDB()`, `addRecord(data)`, `getAllRecords()`, `deleteRecord(id)`, `clearStore()`. `getAllRecords()` devuelve todo; filtra `estado === 'pendiente'` en `app.js`/`sw.js`. Resuelve escrituras en `transaction.oncomplete`, no en `request.onsuccess`; rechaza en `onerror`/`onabort`.
- Registro de outbox: `{ id, payload, estado: 'pendiente', creadoEn }`; solo datos serializables (nada de `FormData`, `Blob` ni funciones). Usa exactamente `'pendiente'`, sin variantes. El POST envía `payload`, no el registro completo. `addRecord` resuelve el id generado.
- API: `POST https://jsonplaceholder.typicode.com/posts` con `Content-Type: application/json` y `JSON.stringify(payload)`. La URL y el formato deben ser idénticos en `app.js` y `sw.js`. JSONPlaceholder no persiste los POST: un 201 confirma el circuito, no que el dato quede en el servidor. No uses `mode: 'no-cors'` (respuesta opaca; no puedes leer `ok`).
- Protocolo bidireccional: app → SW `postMessage({ tipo: 'outbox-solicitar-sync' })` para reintentar desde el SW; SW → app `{ tipo: 'outbox-sincronizado', ids }` y `{ tipo: 'outbox-sync-error', mensaje }`. `app.js` re-renderiza desde IndexedDB; no borres nodos del DOM a ciegas.

## app.js

- Estado final: registra `./sw.js`, captura POST fallidos, encola, renderiza, purga y coordina Background Sync, `postMessage` y fallback.
- `index.html` carga `./db-helper.js` antes de `./app.js` (scripts clásicos; `defer` si van en `<head>`). `app.js` no redefine IndexedDB ni usa `localStorage` para la cola.
- Al iniciar: registra `./sw.js`; `getAllRecords()` → renderiza pendientes (la apertura la hace `db-helper.js`). La interfaz muestra Online/Offline (`navigator.onLine` + eventos `online`/`offline`), estado de Background Sync, lista de pendientes, botón `Sincronizar ahora` y purga. Hidrata siempre desde IndexedDB, no solo desde memoria. Con SyncManager y pendientes, solicita `sync-outbox`; sin SyncManager y online, sincroniza desde la página.
- Submit: `preventDefault`; si `navigator.onLine === false`, encola sin intentar `fetch`. Si no, intenta POST: 2xx = éxito; error de red o `!response.ok` = encola. Tras encolar, relee de IndexedDB y renderiza. Deshabilita el botón mientras hay un POST en vuelo.
- SyncManager: detecta `'serviceWorker' in navigator && 'SyncManager' in window`; espera `navigator.serviceWorker.ready` y haz `registration.sync.register('sync-outbox')`. Si `register` falla, conserva la cola, intenta `postMessage({ tipo: 'outbox-solicitar-sync' })` al SW controlador y, si no hay controlador, usa el fallback de página.
- Indicador: `no disponible` sin soporte, `preparando…` mientras falta el SW, `disponible` con soporte listo, `activo` solo después de un `sync.register` exitoso y `respaldo` si el registro falla. No marques activo solo por tener SW.
- `Sincronizar ahora`: si hay SyncManager usa `sync.register` y su respaldo; si no, ejecuta `sincronizarDesdePagina()`. El botón se deshabilita con la cola vacía y durante la operación.
- Fallback: con SyncManager, `online` solicita el sync y no hace POST desde la página. Sin SyncManager (o si el SW no está disponible), `online` y la carga inicial con pendientes ejecutan `sincronizarDesdePagina()`; no dupliques envíos.
- Escucha `navigator.serviceWorker.addEventListener('message', ...)`: con `outbox-sincronizado` actualiza el estado y re-renderiza; con `outbox-sync-error` muestra el aviso y conserva los pendientes.
- `guardarPendiente()` solicita `navigator.storage.persist()` tras guardar (si existe) para reducir el riesgo de desalojo. La purga usa `clearStore()`/`deleteRecord()` y solo afecta IndexedDB local. `navigator.onLine === true` no garantiza internet: intenta el POST igualmente y encola si falla.

## sw.js

- `importScripts('./db-helper.js')` al inicio. Si `db-helper.js` toca `window`/DOM, el SW no instala.
- `install`: precachea el App Shell (`./index.html`, `./styles.css`, `./app.js`, `./db-helper.js`, `./manifest.json`) y los iconos (`./icons/icon-192.png`, `./icons/icon-512.png`, `./icons/icon-512-maskable.png`, `./icons/apple-touch-icon-180.png`). `cache.addAll` es atómico: un 404 aborta toda la instalación; los nombres deben coincidir con los archivos reales. `activate`: borra solo las cachés con tu prefijo (`outbox-shell-`), no todas (GitHub Pages comparte origen), y `clients.claim()`.
- Añade un listener `fetch` aunque el enunciado no lo liste: sin él la Cache API no sirve nada y la app no abre offline. Cache-first para same-origin GET; navegación con fallback a `./index.html` (la URL del directorio puede no estar cacheada); ignora peticiones que no sean GET y la API. No cachees POST.
- `sync` de `'sync-outbox'`: `event.waitUntil(...)`; relee pendientes de IndexedDB en cada evento (el SW puede reiniciarse), POST a la API y borra cada registro solo tras un 2xx. Usa `Promise.all()` para las tareas. Si un POST falla, deja ese registro y rechaza la promesa de `waitUntil` para que el navegador reintente; un HTTP 500 no rechaza `fetch` por sí solo.
- Notifica con `self.clients.matchAll({ type: 'window', includeUncontrolled: true })` y `client.postMessage({ tipo: 'outbox-sincronizado', ids })`, con los ids realmente borrados. Si no hay clientes, igual purga: la UI se hidrata al abrir.
- `message` con `tipo: 'outbox-solicitar-sync'`: ejecuta el mismo `procesarCola()` y responde `outbox-sincronizado` (aunque `ids` esté vacío) o `outbox-sync-error`. Es el respaldo cuando `sync.register` falla o el navegador deshabilita Background Sync.
- `CACHE_NAME` versionado (`outbox-shell-v4`); súbelo al cambiar cualquier archivo precacheado o la lógica del SW. `skipWaiting()`/`clients.claim()` ayudan a probar, pero la pestaña abierta puede seguir con JS viejo hasta recargar.

## Manifest y despliegue

- `manifest.json` (no `.webmanifest`): `start_url`, `scope` e `id` en `"./"`, `display: "standalone"`, `lang: "es"`. Iconos en `./icons/`: 192 y 512 `any`, 512 `maskable` y `apple-touch-icon-180.png`; no referencies archivos inexistentes.
- `sw.js` en la misma carpeta que `index.html`; GitHub Pages no permite `Service-Worker-Allowed`. `./sw.js` da scope a esa carpeta; no lo muevas a un subdirectorio.
- Pages activo en `https://leonardo-20233tn223.github.io/OutboxPWA/`; todo `./` funciona en ese subdirectorio. `.nojekyll` ya está en la raíz. `README.md` documenta demo, estructura y verificación.
- SW y Background Sync requieren HTTPS o `localhost`; `file://` y `http://<IP-LAN>` no sirven. Background Sync es Chromium; Safari/iOS no lo tiene: el fallback `online` solo corre con la pestaña abierta. No prometas sync en segundo plano en iOS.

## Verificación

- Servir por HTTP desde la raíz: `python -m http.server 5500` o Live Server (`http://127.0.0.1:5500`). No abras `file://`.
- Sintaxis: `node --check db-helper.js && node --check app.js && node --check sw.js`.
- Manifest: `node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"`.
- Palabras clave prohibidas (debe salir vacío, incluido este archivo): `grep -RInE '\b(a[s]ync|a[w]ait)\b' . --exclude-dir=.git`. El patrón con corchetes evita escribirlas literalmente; no lo simplifiques.
- Rutas: `grep -RInE '(src|href)="/' --include='*.html' .` debe salir vacío. Revisa a mano strings de JS y manifest: ninguna ruta local empieza por `/`.
- DevTools > Application: Manifest sin errores; IndexedDB (`outbox-p5-db` y store `outbox`; `keyPath: id`, autoIncrement, registros `'pendiente'`); Cache Storage (`outbox-shell-v4` con los cinco archivos y los cuatro iconos); Service Workers (activo y controlando; etiqueta `sync-outbox`; botón Sync si no se dispara solo).
- Iconos: comprueba dimensiones reales `192x192`, `512x512`, `512x512` maskable y `180x180`; deben cargar con 200 y coincidir con el manifest.
- IndexedDB: el formulario debe crear la BD y dejar el registro visible; `getAllRecords().then(console.log)` en consola lo confirma.
- Flujo base: prueba 2xx (no encola), 500/red caída (encola), `navigator.onLine = false` (encola sin `fetch`), recarga (persiste), borra uno y purga todo. Con pendientes, `Sincronizar ahora` debe habilitarse; sin pendientes, quedar deshabilitado.
- Background Sync: con soporte, encola y espera `outbox-sincronizado` / cola 0. Si el navegador deshabilita Background Sync, pulsa `Sincronizar ahora` o prueba `postMessage({ tipo: 'outbox-solicitar-sync' })` desde la consola; el SW debe ejecutar el mismo `procesarCola` y limpiar la cola. El indicador debe pasar a `respaldo`, no a `activo`.
- Fallback sin SyncManager: fuerza `soportaSync = false` (o usa Safari), encola offline, vuelve online; `app.js` debe enviar y borrar desde la página.
- Offline shell: con SW activo, detén el servidor o usa Network Offline y recarga normal (no hard reload); el App Shell debe abrir desde `outbox-shell-v3` sin errores. `navigator.onLine` puede seguir en true si solo cae el servidor.
- Pestaña cerrada/versiones: con SyncManager, cierra la pestaña tras encolar y vuelve a conectar; en Safari/iOS no hay sync en segundo plano. Al cambiar assets, sube `CACHE_NAME`; al cambiar esquema, `DB_VERSION`; recarga si el SW viejo sigue activo.

## Trampas del entorno

- No copies `../pwa-practica-5.1/app.js` ni `../pwa-practica-5.1/sw.js`: usan las palabras clave prohibidas. Tampoco copies su `style.css`; aquí el archivo es `styles.css` y debe coincidir con el precache.
- Los hermanos `../pwa-practica-5.1`, `../GeolocalizaciónPWA` y `../app` son referencia de estilo/estructura, no fuente de código. No los modifiques.
- `cache.addAll` y el manifest deben usar nombres reales; un solo 404 rompe la instalación. Los iconos ya están en `icons/`: si los cambias, actualiza manifest y precache.
- `navigator.onLine` solo descarta conectividad; `true` no garantiza que la API responda. Intenta y encola ante error/`!ok`.
- En Chrome automatizado/headless, `sync.register` puede rechazar con «Background Sync is disabled». No es un bug de la app: debe caer al canal `outbox-solicitar-sync` o al fallback de página; no borres la cola.
- `ignoreCache`/hard reload evita el Service Worker; para probar el shell offline usa recarga normal. Detener el servidor prueba la caché, pero `navigator.onLine` puede seguir en true.
