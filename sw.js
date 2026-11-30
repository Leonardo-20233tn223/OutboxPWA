/*
 * Service Worker de la PWA Outbox.
 * Precarga el App Shell, sirve la app offline y sincroniza la cola local.
 */

importScripts("./db-helper.js");

const API_URL = "https://jsonplaceholder.typicode.com/posts";
const SYNC_TAG = "sync-outbox";
const CACHE_NAME = "outbox-shell-v4";
const CACHE_PREFIX = "outbox-shell-";
const APP_SHELL = [
  "./index.html",
  "./styles.css",
  "./app.js",
  "./db-helper.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon-180.png"
];
const APP_SHELL_URL = new URL("./index.html", self.location).href;

function respuestaSinConexion(mensaje) {
  return new Response(mensaje, {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8"
    }
  });
}

function enviarRegistro(registro) {
  return fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(registro.payload || {})
  })
    .then(function (respuesta) {
      if (!respuesta.ok) {
        throw new Error(
          "La API respondió con estado " + respuesta.status + "."
        );
      }

      return respuesta.json().catch(function () {
        return null;
      });
    })
    .then(function () {
      return deleteRecord(registro.id);
    })
    .then(function () {
      return { id: registro.id, ok: true };
    })
    .catch(function () {
      return { id: registro.id, ok: false };
    });
}

function notificarClientes(ids) {
  if (!ids || ids.length === 0) {
    return Promise.resolve();
  }

  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(function (clientes) {
      clientes.forEach(function (cliente) {
        cliente.postMessage({
          tipo: "outbox-sincronizado",
          ids: ids
        });
      });
    });
}

function procesarCola() {
  return getAllRecords().then(function (registros) {
    const pendientes = registros.filter(function (registro) {
      return registro.estado === "pendiente";
    });

    if (pendientes.length === 0) {
      return { ids: [], fallos: 0 };
    }

    return Promise.all(pendientes.map(enviarRegistro)).then(function (resultados) {
      const ids = resultados
        .filter(function (resultado) {
          return resultado.ok;
        })
        .map(function (resultado) {
          return resultado.id;
        });
      const fallos = resultados.length - ids.length;

      return notificarClientes(ids).then(function () {
        if (fallos > 0) {
          throw new Error(
            "Quedaron " + fallos + " registro(s) pendiente(s) de sincronizar."
          );
        }

        return { ids: ids, fallos: fallos };
      });
    });
  });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(APP_SHELL);
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (nombres) {
        return Promise.all(
          nombres
            .filter(function (nombre) {
              return (
                nombre.startsWith(CACHE_PREFIX) && nombre !== CACHE_NAME
              );
            })
            .map(function (nombre) {
              return caches.delete(nombre);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") {
    return;
  }

  const url = new URL(event.request.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(
      caches
        .match(event.request)
        .then(function (respuesta) {
          return respuesta || caches.match(APP_SHELL_URL);
        })
        .then(function (respuesta) {
          if (respuesta) {
            return respuesta;
          }

          return fetch(event.request).catch(function () {
            return respuestaSinConexion(
              "La app no está disponible sin conexión. Recarga con red una vez."
            );
          });
        })
    );
    return;
  }

  event.respondWith(
    caches
      .match(event.request)
      .then(function (respuesta) {
        if (respuesta) {
          return respuesta;
        }

        return fetch(event.request)
          .then(function (respuestaRed) {
            if (respuestaRed.ok && respuestaRed.type === "basic") {
              const copia = respuestaRed.clone();
              caches
                .open(CACHE_NAME)
                .then(function (cache) {
                  return cache.put(event.request, copia);
                })
                .catch(function () {});
            }

            return respuestaRed;
          })
          .catch(function () {
            return respuestaSinConexion(
              "Recurso no disponible sin conexión."
            );
          });
      })
  );
});

self.addEventListener("sync", function (event) {
  if (event.tag !== SYNC_TAG) {
    return;
  }

  event.waitUntil(procesarCola());
});

self.addEventListener("message", function (event) {
  const datos = event.data || {};

  if (datos.tipo !== "outbox-solicitar-sync") {
    return;
  }

  event.waitUntil(
    procesarCola()
      .then(function (resultado) {
        if (
          resultado.ids.length === 0 &&
          event.source &&
          event.source.postMessage
        ) {
          event.source.postMessage({
            tipo: "outbox-sincronizado",
            ids: []
          });
        }
      })
      .catch(function () {
        if (event.source && event.source.postMessage) {
          event.source.postMessage({
            tipo: "outbox-sync-error",
            mensaje:
              "No se pudo sincronizar la cola desde el Service Worker."
          });
        }
      })
  );
});
