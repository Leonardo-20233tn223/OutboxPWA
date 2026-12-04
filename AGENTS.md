# AGENTS.md

## Contexto y alcance

- PWA **local-first** para CRUD de productos/reportes con IndexedDB, patrón Outbox, Service Worker y Background Sync. No hay `package.json`, build, pruebas automatizadas, lint ni CI: los archivos se sirven tal cual. No agregues herramientas ni dependencias.
- La app vive en la raíz: `index.html`, `styles.css`, `app.js`, `db-helper.js`, `sw.js`, `manifest.json` e `icons/`. Interfaz, textos e identificadores en español (`lang="es"`), mobile-first y sin frameworks CSS.
- API real: `https://fakestoreapi.com/products`. **FakeStoreAPI no persiste `POST`/`PUT`/`DELETE`**; IndexedDB es la fuente de verdad del CRUD. Las llamadas HTTP sí son reales.
- Repo git en `main` con remoto `https://github.com/Leonardo-20233tn223/OutboxPWA`; Pages activo en `https://leonardo-20233tn223.github.io/OutboxPWA/`. No hagas commit/push ni publiques salvo petición.
- `README.md` documenta demo, modelo, verificación y las cuatro pruebas de defensa. `.nojekyll` ya está en la raíz.

## Reglas duras

- CERO las dos palabras clave de asincronía moderna: la que marca una función como asíncrona y la que espera una promesa. También en comentarios y HTML. Este archivo no las deletrea a propósito para que un grep del repo dé 0. Usa solo `new Promise`, `.then()`, `.catch()` y `Promise.all()`; en `<script>` usa `defer`, no el atributo de carga sin bloqueo.
- 100% vanilla: prohibidas librerías, frameworks, CDNs, fuentes externas, `idb`, Dexie, PouchDB y Workbox.
- Rutas locales siempre `./...`; ninguna puede empezar por `/`. Las únicas URLs absolutas permitidas son externas (FakeStoreAPI e imágenes). Aplica a HTML, CSS, manifest, JS y precache del SW.
- La cola vive en IndexedDB, no en `localStorage` ni en memoria. Código completo: sin marcadores de pendientes ni funciones vacías.

## Base de datos y contratos

- `DB_NAME = "outbox-p5-db"`, `DB_VERSION = 2`. Stores: `outbox` (`keyPath: "id"`, autoIncrement) y `productos` (`keyPath: "id"`, texto).
- Migración v1→v2: crea `productos` y limpia los registros antiguos del outbox de incidencias, incompatibles con el CRUD.
- `productos`:
  - `{ id, serverId, title, price, description, category, image, rating, syncState, updatedAt }`
  - `id` local: `"fs-<serverId>"` para productos importados o `"local-<timestamp>-<random>"` para creados en la app.
  - `syncState`: `"pendiente"` o `"sincronizado"`.
- `outbox`:
  - `{ id, operacion, localId, serverId, titulo, payload, estado, creadoEn, fechaSincronizacion }`
  - `operacion`: `"crear"`, `"actualizar"` o `"eliminar"`.
  - `estado`: `"pendiente"` o `"sincronizado"`. No borres el registro al sincronizar.
- Coalescencia: máximo una operación pendiente por `localId`.
  - Crear pendiente + editar → actualizar el payload del `crear`.
  - Crear pendiente + eliminar → borrar producto y `crear`, sin llamada HTTP.
  - Actualizar pendiente + editar → reemplazar payload.
  - Actualizar pendiente + eliminar → eliminar `actualizar` y agregar `eliminar`.
- `db-helper.js` mantiene `openDB`, `addRecord`, `getAllRecords`, `deleteRecord`, `clearStore` y agrega `getRecord`, `putRecord`, `actualizarEstadoRegistro`, `getAllProducts`, `getProduct`, `putProduct`, `deleteProduct`, `clearProducts`.
- `actualizarEstadoRegistro(id, nuevoEstado)` debe usar una única transacción `readwrite` con `store.get(id)`, modificar `estado`/`fechaSincronizacion` y `store.put(registro)`, resolviendo en `tx.oncomplete`.
- `getAllProducts()` devuelve todo el catálogo; `getAllRecords()` devuelve todo el outbox. Filtra `estado === "pendiente"` para sincronizar.

## API

- `GET https://fakestoreapi.com/products` → importar catálogo (`Importar catálogo`).
- `POST https://fakestoreapi.com/products` → `crear`.
- `PUT https://fakestoreapi.com/products/:serverId` → `actualizar`.
- `DELETE https://fakestoreapi.com/products/:serverId` → `eliminar`.
- Envía `Content-Type: application/json`; body `JSON.stringify(payload)` en crear/actualizar. No uses `mode: "no-cors"`; necesitas leer `ok` y el `id` del `POST`.
- FakeStoreAPI no persiste los cambios. No reimportes el catálogo automáticamente después de un CRUD: sobrescribiría el estado local. La importación es manual y solo agrega productos cuyo `serverId` no exista.

## app.js

- Carga `./db-helper.js` antes de `./app.js` (scripts clásicos). No usa `localStorage` para la cola.
- `cargarDatosIniciales()` hace `Promise.all([getAllProducts(), getAllRecords()])` y renderiza catálogo/outbox. Es la promesa de rescate al abrir offline.
- Formulario: crea un producto local con `syncState: "pendiente"` y una operación `crear`; editar/eliminar aplican coalescencia antes de encolar. Muestra el reporte de inmediato.
- `programarSincronizacion()` no intenta red si `navigator.onLine === false`. Con SyncManager registra `sync-outbox`; si el registro falla, usa el fallback de página/SW.
- `sincronizarPendientes()`:
  - Filtra operaciones `pendiente`.
  - Las transforma con `.map(procesarOperacionDesdePagina)` en promesas HTTP.
  - Las espera con `Promise.all()`.
  - Marca cada éxito con `actualizarEstadoRegistro(id, "sincronizado")`; no borra.
  - Se usa en el botón `Sincronizar ahora` y en el fallback (sin SyncManager o si el registro falla).
- `Sincronizar ahora` fuerza la sincronización desde la página; sirve para la prueba oral aunque Background Sync esté deshabilitado.
- `Purgar Enviados` elimina solo operaciones `sincronizado`; los productos del catálogo se conservan.
- Indicadores: `no disponible`, `preparando…`, `disponible`, `activo` (solo tras `sync.register` exitoso) y `respaldo` (registro fallido).
- SW→app: `postMessage({ tipo: "outbox-sincronizado", ids })` y `{ tipo: "outbox-sync-error", mensaje }`. app→SW: `{ tipo: "outbox-solicitar-sync" }`.

## sw.js

- `importScripts("./db-helper.js")` al inicio.
- `install`: precachea `./index.html`, `./styles.css`, `./app.js`, `./db-helper.js`, `./manifest.json` y los cuatro iconos. `cache.addAll` es atómico; un 404 aborta la instalación.
- `activate`: borra solo cachés con prefijo `outbox-shell-`; no borres cachés de otros proyectos de Pages.
- `fetch`: cache-first para same-origin GET; navegación con fallback a `./index.html`; ignora non-GET y la API externa. No cachees POST.
- `sync` de `sync-outbox` y `message` de `outbox-solicitar-sync`: procesan el outbox con `Promise.all`, hacen POST/PUT/DELETE, actualizan producto y `actualizarEstadoRegistro`, notifican a clientes con `includeUncontrolled: true`.
- Si una operación falla, queda `pendiente`; notifica éxitos y rechaza el lote para que Background Sync reintente.
- `CACHE_NAME` actual: `outbox-shell-v6`. Súbelo al cambiar assets o lógica del SW; `skipWaiting()`/`clients.claim()` ayudan pero la pestaña abierta puede seguir con JS viejo hasta recargar.

## Verificación

- Servir por HTTP desde la raíz: `python -m http.server 5500` o Live Server (`http://127.0.0.1:5500`). No abras `file://`.
- Sintaxis: `node --check db-helper.js && node --check app.js && node --check sw.js`.
- Manifest: `node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"`.
- Palabras clave prohibidas (debe salir vacío, incluido este archivo): `grep -RInE '\b(a[s]ync|a[w]ait)\b' . --exclude-dir=.git`. El patrón con corchetes evita escribirlas literalmente; no lo simplifiques.
- Rutas: `grep -RInE '(src|href)="/' --include='*.html' .` debe salir vacío. Revisa strings de JS y manifest: ninguna ruta local empieza por `/`.
- DevTools > Application: Manifest sin errores; IndexedDB `outbox-p5-db` v2 (`productos` y `outbox`); Cache Storage `outbox-shell-v6` con App Shell e iconos; Service Workers activo y controlando; scope de Pages `/OutboxPWA/`.
- Íconos: 192×192, 512×512, 512×512 maskable y 180×180; deben cargar 200 y coincidir con el manifest.

### Pruebas de defensa

1. **Offline total**: activa Network Offline; crea dos reportes; verifica dos operaciones `pendiente` en `outbox` y dos productos `pendiente`; cierre/recarga sin red. El SW sirve el shell y `cargarDatosIniciales()` rescata ambos stores con `Promise.all`.
2. **Lote**: con dos pendientes, vuelve a Online y usa `Sincronizar ahora` o el evento online. `sincronizarPendientes()` mapea el arreglo a promesas HTTP y usa `Promise.all`; los dos registros pasan a `sincronizado` y `Purgar Enviados` los limpia después.
3. **Transacción doble**: abre `db-helper.js` → `actualizarEstadoRegistro`; explica `get` + `put` dentro de `readwrite` y que `readonly` prohibiría el `put`.
4. **Subdirectorio**: `register("./sw.js")` da scope a `https://leonardo-20233tn223.github.io/OutboxPWA/`. `register("/sw.js")` descargaría `https://leonardo-20233tn223.github.io/sw.js`, que no existe, y rompería el offline.

## Trampas del entorno

- No copies `../pwa-practica-5.1/app.js` ni `../pwa-practica-5.1/sw.js`: usan las palabras clave prohibidas. Tampoco copies su `style.css`; aquí el archivo es `styles.css`.
- Los hermanos `../pwa-practica-5.1`, `../GeolocalizaciónPWA` y `../app` son referencia de estilo/estructura, no fuente de código. No los modifiques.
- `cache.addAll` y el manifest deben usar nombres reales; un 404 rompe la instalación. Los iconos existen en `icons/`; si los cambias, actualiza manifest y precache.
- `navigator.onLine` solo descarta conectividad; `true` no garantiza que FakeStoreAPI responda. Intenta y encola ante error/`!ok`.
- En Chrome automatizado/headless, `sync.register` puede rechazar con «Background Sync is disabled». No es un bug: la app debe usar el fallback de página/SW. El botón `Sincronizar ahora` ejecuta `sincronizarPendientes()` directamente.
- `ignoreCache`/hard reload evita el Service Worker; para probar el shell offline usa recarga normal. Detener el servidor prueba la caché, pero `navigator.onLine` puede seguir en true.
- FakeStoreAPI no persiste; limpiar el sitio restaura el catálogo original. No presentes el borrado remoto como persistente.
