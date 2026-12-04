# Incidencias PWA

PWA **offline-first** para registrar incidencias con IndexedDB, patrón Outbox, Service Worker, Background Sync y JSONPlaceholder.

- **Demo:** https://leonardo-20233tn223.github.io/OutboxPWA/
- **Repo:** https://github.com/Leonardo-20233tn223/OutboxPWA
- **API:** https://jsonplaceholder.typicode.com/posts

> JSONPlaceholder es una API de ejemplo. Las peticiones `POST` son reales, pero el servidor no conserva los datos. La cola y las incidencias visibles viven en IndexedDB.

## Funcionalidad

- Formulario simple de incidencia: título y descripción.
- Indicadores de red y de estado de Background Sync.
- Guardado local inmediato en la cola Outbox.
- Estados `pendiente` y `sincronizado`.
- Botón **Sincronizar ahora** y **Purgar Enviadas**.
- Service Worker con App Shell offline y caché `outbox-shell-v8`.
- Background Sync con `sync-outbox`.
- Fallback por el evento `online` para navegadores sin SyncManager.
- Interfaz simple en gris, blanco y un acento naranja.

## Modelo local

Base de datos: `outbox-p5-db`, versión 3.

- Store `outbox` con `keyPath: "id"` y `autoIncrement: true`.
- Registro:
  ```js
  {
    id,
    payload: { title, body, userId: 1 },
    estado: "pendiente" | "sincronizado",
    creadoEn,
    fechaSincronizacion
  }
  ```

La migración a la versión 3 elimina el store de productos de la versión anterior y limpia los registros incompatibles.

## API

- `POST https://jsonplaceholder.typicode.com/posts`
- Body: `{ title, body, userId: 1 }`.
- Un `2xx` marca la incidencia como `sincronizado`; un fallo la deja `pendiente`.
- La API no persiste; la fuente de verdad es IndexedDB.

## Estructura

- `index.html`: formulario y lista de incidencias.
- `styles.css`: diseño simple y responsive.
- `db-helper.js`: wrapper de IndexedDB y `actualizarEstadoRegistro`.
- `app.js`: cola, `sincronizarPendientes`, SyncManager y fallback.
- `sw.js`: Service Worker, caché y POST de pendientes.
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

1. Activa `Network > Offline` en DevTools.
2. Crea dos incidencias.
3. Comprueba dos registros `pendiente` en `Application > IndexedDB > outbox-p5-db > outbox`.
4. Recarga la URL sin red: el Service Worker sirve el App Shell y `cargarIncidenciasIniciales()` rescata la cola con `getAllRecords()`.

### 2. Sincronización en lote

Con dos incidencias pendientes:

- `sincronizarPendientes()` lee el outbox, filtra `pendiente`, convierte cada registro con `.map()` en una promesa HTTP y espera el lote con `Promise.all()`.
- Cada éxito llama a `actualizarEstadoRegistro(id, "sincronizado")`; no borra el registro.
- **Purgar Enviadas** elimina únicamente las incidencias `sincronizado`.

### 3. Transacción doble

`actualizarEstadoRegistro(id, nuevoEstado)` en `db-helper.js`:

1. Abre una transacción `readwrite` sobre `outbox`.
2. Ejecuta `store.get(id)`.
3. Modifica `estado` y `fechaSincronizacion`.
4. Ejecuta `store.put(registro)` dentro de la misma transacción.
5. Resuelve en `tx.oncomplete`.

Con una transacción `readonly`, `put()` no estaría permitido y la escritura fallaría.

### 4. Scope en GitHub Pages

- `register("./sw.js")` resuelve a `https://leonardo-20233tn223.github.io/OutboxPWA/sw.js`.
- El scope es `https://leonardo-20233tn223.github.io/OutboxPWA/`.
- `register("/sw.js")` intentaría `https://leonardo-20233tn223.github.io/sw.js`, que no existe; no habría Service Worker y se perdería el offline.

## Limitaciones

- JSONPlaceholder no conserva escrituras; limpiar el almacenamiento del navegador elimina las incidencias locales.
- Background Sync es Chromium; Safari/iOS y Firefox usan el fallback por `online` o el botón de sincronización.
