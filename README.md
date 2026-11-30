# OutboxPWA

PWA **Offline-First** para registrar incidencias. Los envíos que no llegan a la API se guardan en una cola local dentro de IndexedDB y se sincronizan con Background Sync o con el fallback de la interfaz.

## Demo

https://leonardo-20233tn223.github.io/OutboxPWA/

## Funcionalidad

- Formulario de incidencias con título y descripción.
- Indicadores de red y de soporte de Background Sync.
- Envío directo a JSONPlaceholder cuando hay conexión.
- Cola local `pendiente` cuando falla la red o la API.
- Persistencia en IndexedDB (`outbox-p5-db` → `outbox`).
- Service Worker con precache del App Shell y soporte offline.
- Sincronización con `sync-outbox`, `postMessage` y fallback al evento `online`.
- Botón "Sincronizar ahora" y purga local.
- Instalable: manifest con iconos 192/512, maskable y apple-touch-icon.
- Interfaz responsive con tema naranja.

## Estructura

- `index.html`: interfaz.
- `styles.css`: estilos.
- `db-helper.js`: capa promisificada de IndexedDB.
- `app.js`: lógica de la cola, API, SyncManager y fallback.
- `sw.js`: Service Worker, caché y sincronización.
- `manifest.json`: metadatos PWA e iconos.
- `icons/`: iconos 192, 512, maskable y apple-touch-icon.
- `.nojekyll`: compatibilidad con GitHub Pages.

## Desarrollo local

```bash
python -m http.server 5500
```

Abre `http://127.0.0.1:5500/`.

No hay build ni dependencias externas.

## Verificación rápida

```bash
node --check db-helper.js
node --check app.js
node --check sw.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
```

En DevTools:

- `Application > Storage > IndexedDB > outbox-p5-db > outbox`.
- `Application > Cache Storage > outbox-shell-v4`.
- `Application > Service Workers`: activo y controlando.

## Notas

- JSONPlaceholder no persiste los POST; un 201 confirma el circuito, no el almacenamiento remoto.
- El manifest incluye iconos `any`, `maskable` y `apple-touch-icon` para la instalación.
- Todas las rutas locales son relativas (`./`) para funcionar en un subdirectorio de GitHub Pages.
