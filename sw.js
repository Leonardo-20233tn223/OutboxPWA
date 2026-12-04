/*
 * Service Worker de Outbox Store.
 * Precarga el App Shell, sirve la app offline y sincroniza la cola CRUD.
 */

importScripts("./db-helper.js");

const API_URL = "https://fakestoreapi.com/products";
const SYNC_TAG = "sync-outbox";
const CACHE_NAME = "outbox-shell-v6";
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

function enviarOperacionApi(operacion) {
  const opciones = {
    method: "",
    headers: {
      "Content-Type": "application/json"
    }
  };
  let url = API_URL;

  if (operacion.operacion === "crear") {
    opciones.method = "POST";
    opciones.body = JSON.stringify(operacion.payload || {});
  } else if (operacion.operacion === "actualizar") {
    if (!operacion.serverId) {
      return Promise.reject(
        new Error("La operación de actualizar no tiene serverId.")
      );
    }

    opciones.method = "PUT";
    url = API_URL + "/" + operacion.serverId;
    opciones.body = JSON.stringify(operacion.payload || {});
  } else if (operacion.operacion === "eliminar") {
    if (!operacion.serverId) {
      return Promise.reject(
        new Error("La operación de eliminar no tiene serverId.")
      );
    }

    opciones.method = "DELETE";
    url = API_URL + "/" + operacion.serverId;
  } else {
    return Promise.reject(new Error("Operación desconocida."));
  }

  return fetch(url, opciones).then(function (respuesta) {
    if (!respuesta.ok) {
      throw new Error(
        "La API respondió con estado " + respuesta.status + "."
      );
    }

    if (operacion.operacion === "eliminar") {
      return null;
    }

    return respuesta.json().catch(function () {
      return null;
    });
  });
}

function aplicarResultadoOperacion(operacion, respuesta) {
  const tareas = [];

  if (operacion.operacion === "crear") {
    const serverId = respuesta && respuesta.id;

    if (!serverId) {
      return Promise.reject(
        new Error("La API no devolvió el ID del producto creado.")
      );
    }

    tareas.push(
      getProduct(operacion.localId).then(function (producto) {
        if (producto) {
          producto.serverId = Number(serverId);
          producto.syncState = "sincronizado";
          producto.updatedAt = new Date().toISOString();
          return putProduct(producto);
        }
      })
    );
  } else if (operacion.operacion === "actualizar") {
    tareas.push(
      getProduct(operacion.localId).then(function (producto) {
        if (producto) {
          producto.syncState = "sincronizado";
          producto.updatedAt = new Date().toISOString();
          return putProduct(producto);
        }
      })
    );
  } else if (operacion.operacion === "eliminar") {
    tareas.push(deleteProduct(operacion.localId));
  }

  tareas.push(actualizarEstadoRegistro(operacion.id, "sincronizado"));
  return Promise.all(tareas);
}

function procesarOperacion(operacion) {
  return enviarOperacionApi(operacion)
    .then(function (respuesta) {
      return aplicarResultadoOperacion(operacion, respuesta);
    })
    .then(function () {
      return { id: operacion.id, ok: true };
    })
    .catch(function (error) {
      return { id: operacion.id, ok: false, error: error.message };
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

    return Promise.all(pendientes.map(procesarOperacion)).then(function (resultados) {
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
            "Quedaron " + fallos + " operación(es) pendiente(s) de sincronizar."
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
