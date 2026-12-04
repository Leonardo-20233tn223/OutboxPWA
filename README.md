# Outbox Store

PWA **local-first** para gestionar reportes de productos con FakeStoreAPI, IndexedDB, patrón Outbox, Service Worker y Background Sync.

- **Demo:** https://leonardo-20233tn223.github.io/OutboxPWA/
- **Repo:** https://github.com/Leonardo-20233tn223/OutboxPWA
- **API:** https://fakestoreapi.com/products

> FakeStoreAPI es una API de demostración. Las llamadas `POST`, `PUT` y `DELETE` son reales, pero el servidor no conserva las mutaciones. La fuente de verdad del CRUD es IndexedDB.

## Funcionalidad

- Catálogo local de productos/reportes con imagen, precio, categoría y descripción.
- Crear, editar y eliminar productos con actualización optimista.
- Importación del catálogo real de FakeStoreAPI mediante `GET /products`.
- Cola Outbox con operaciones `crear`, `actualizar` y `eliminar`.
- Estados `pendiente` y `sincronizado`.
- Botón **Sincronizar ahora** y **Purgar Enviados**.
- Service Worker con App Shell offline y caché `outbox-shell-v6`.
- Sincronización con `sync-outbox`, `postMessage` y fallback para navegadores sin SyncManager.
- Indicadores de red y de estado de Background Sync.

## Modelo local

Base de datos: `outbox-p5-db`, versión 2.

- **`productos`**: catálogo local. Clave `id` de tipo texto; incluye `serverId`, datos del producto, `syncState` y `updatedAt`.
- **`outbox`**: operaciones pendientes/sincronizadas. Incluye `operacion`, `localId`, `serverId`, `payload`, `estado`, `creadoEn` y `fechaSincronizacion`.

La migración desde la versión 1 crea `productos` y descarta los registros antiguos del outbox de incidencias, que no son compatibles con el nuevo CRUD.

## API

- `GET /products`: importar catálogo.
- `POST /products`: crear.
- `PUT /products/:id`: actualizar.
- `DELETE /products/:id`: eliminar.

IndexedDB conserva el estado visible aunque FakeStoreAPI no persista los cambios.

## Estructura

- `index.html`: interfaz de reportes, catálogo y cola.
- `styles.css`: diseño responsive naranja.
- `db-helper.js`: wrapper de IndexedDB y `actualizarEstadoRegistro`.
- `app.js`: CRUD, coalescencia, `sincronizarPendientes`, SyncManager y fallback.
- `sw.js`: Service Worker, caché y procesamiento de operaciones.
- `manifest.json`: metadatos PWA e iconos.
- `icons/`: iconos 192, 512, maskable y apple-touch-icon.
- `.nojekyll`: compatibilidad con GitHub Pages.

## Desarrollo local

```bash
python -m http.server 5500
```

Abre `http://127.0.0.1:5500/`.

No hay build, dependencias externas ni librerías.

## Verificación y defensa oral

```bash
node --check db-helper.js
node --check app.js
node --check sw.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
```

### 1. Supervivencia offline

1. En DevTools, activa `Network > Offline`.
2. Crea dos reportes con el formulario.
3. Comprueba las dos operaciones `pendiente` en `Application > IndexedDB > outbox-p5-db > outbox` y los dos productos en `productos`.
4. Recarga la URL sin red: el Service Worker sirve el App Shell y `cargarDatosIniciales()` ejecuta `Promise.all([getAllProducts(), getAllRecords()])`.

### 2. Sincronización en lote

Con dos operaciones pendientes:

- `sincronizarPendientes()` lee el outbox, filtra `pendiente`, convierte cada operación con `.map()` en una promesa HTTP y espera el lote con `Promise.all()`.
- Cada éxito llama a `actualizarEstadoRegistro(id, 'sincronizado')`; no borra el registro.
- **Purgar Enviados** elimina únicamente las operaciones `sincronizado`.

### 3. Transacción doble

`actualizarEstadoRegistro(id, nuevoEstado)` en `db-helper.js`:

1. Abre una transacción `readwrite` sobre `outbox`.
2. Ejecuta `store.get(id)`.
3. Modifica `estado` y `fechaSincronizacion`.
4. Ejecuta `store.put(registro)` dentro de la misma transacción.
5. Resuelve en `tx.oncomplete`.

Con una transacción `readonly`, el `put()` no estaría permitido y la escritura fallaría.

### 4. Scope en GitHub Pages

- `register("./sw.js")` resuelve a `https://leonardo-20233tn223.github.io/OutboxPWA/sw.js`.
- El scope resultante es `https://leonardo-20233tn223.github.io/OutboxPWA/`.
- `register("/sw.js")` intentaría `https://leonardo-20233tn223.github.io/sw.js`, que no existe; la app quedaría sin Service Worker y sin soporte offline.

## Limitaciones

- FakeStoreAPI no conserva escrituras; limpiar el almacenamiento del navegador restaura el catálogo original de la API.
- Las imágenes externas usan el icono local como respaldo si no cargan.
- Background Sync es Chromium; Safari/iOS y Firefox usan el fallback desde la interfaz.
