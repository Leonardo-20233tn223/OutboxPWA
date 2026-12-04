/*
 * Incidencias PWA: registro offline-first con IndexedDB y patrón Outbox.
 * Las incidencias pendientes se sincronizan con JSONPlaceholder.
 */

const API_URL = "https://jsonplaceholder.typicode.com/posts";
const SYNC_TAG = "sync-outbox";
const USER_ID = 1;

const formulario = document.getElementById("formulario-incidencia");
const campoTitulo = document.getElementById("titulo");
const campoDescripcion = document.getElementById("descripcion");
const btnGuardar = document.getElementById("btn-guardar");
const estadoRed = document.getElementById("estado-red");
const estadoSync = document.getElementById("estado-sync");
const estadoApp = document.getElementById("estado-app");
const listaIncidencias = document.getElementById("lista-incidencias");
const incidenciasVacio = document.getElementById("incidencias-vacio");
const contadorIncidencias = document.getElementById("contador-incidencias");
const btnSincronizar = document.getElementById("btn-sincronizar");
const btnPurgar = document.getElementById("btn-purgar");

let guardando = false;
let sincronizandoPagina = false;
let registroSW = null;
let registroSWFallido = false;
let syncRegistrado = false;
let syncFallido = false;

function mostrarEstado(mensaje, tipo) {
  estadoApp.textContent = mensaje;
  estadoApp.className = "mensaje mensaje-" + (tipo || "info");
}

function formatearFecha(valor) {
  if (!valor) {
    return "fecha no disponible";
  }

  const fecha = new Date(valor);

  if (Number.isNaN(fecha.getTime())) {
    return "fecha no disponible";
  }

  return fecha.toLocaleString("es-MX");
}

function soportaSync() {
  return "serviceWorker" in navigator && "SyncManager" in window;
}

function actualizarRed() {
  const enLinea = navigator.onLine;

  estadoRed.textContent = enLinea ? "Online" : "Offline";
  estadoRed.className = "pill " + (enLinea ? "pill-online" : "pill-offline");
  estadoRed.setAttribute(
    "aria-label",
    enLinea ? "Estado de red: online" : "Estado de red: offline"
  );
}

function actualizarSync() {
  const soportado = soportaSync();
  const disponible = soportado && !registroSWFallido;

  if (!disponible) {
    estadoSync.textContent = "Background Sync: no disponible";
    estadoSync.className = "pill pill-sync-no";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync no disponible; se usa el fallback de la interfaz"
    );
    return;
  }

  if (syncFallido) {
    estadoSync.textContent = "Background Sync: respaldo";
    estadoSync.className = "pill pill-sync-respaldo";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync no disponible; respaldo desde la interfaz"
    );
    return;
  }

  if (!registroSW) {
    estadoSync.textContent = "Background Sync: preparando…";
    estadoSync.className = "pill";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync disponible; preparando el Service Worker"
    );
    return;
  }

  if (syncRegistrado) {
    estadoSync.textContent = "Background Sync: activo";
    estadoSync.className = "pill";
    estadoSync.setAttribute("aria-label", "Background Sync activo");
    return;
  }

  estadoSync.textContent = "Background Sync: disponible";
  estadoSync.className = "pill";
  estadoSync.setAttribute(
    "aria-label",
    "Background Sync disponible; listo para programar"
  );
}

function crearIncidencia(payload) {
  return addRecord({
    payload: payload,
    estado: "pendiente",
    creadoEn: new Date().toISOString(),
    fechaSincronizacion: null
  });
}

function crearItemIncidencia(registro) {
  const item = document.createElement("li");
  const top = document.createElement("div");
  const titulo = document.createElement("h3");
  const badge = document.createElement("span");
  const descripcion = document.createElement("p");
  const meta = document.createElement("p");
  const payload = registro.payload || {};

  item.className =
    "incidencia " +
    (registro.estado === "sincronizado" ? "incidencia-sincronizada" : "");
  top.className = "incidencia-top";
  titulo.className = "incidencia-titulo";
  titulo.textContent = payload.title || "Sin título";
  badge.className =
    "badge " +
    (registro.estado === "sincronizado"
      ? "badge-sincronizado"
      : "badge-pendiente");
  badge.textContent =
    registro.estado === "sincronizado" ? "Sincronizado" : "Pendiente";
  descripcion.className = "incidencia-descripcion";
  descripcion.textContent = payload.body || "Sin descripción.";
  meta.className = "incidencia-meta";
  meta.textContent =
    registro.estado === "sincronizado" && registro.fechaSincronizacion
      ? "Sincronizada el " + formatearFecha(registro.fechaSincronizacion)
      : "Guardada el " + formatearFecha(registro.creadoEn);

  top.append(titulo, badge);
  item.append(top, descripcion, meta);
  return item;
}

function renderizarIncidencias(registros) {
  const ordenados = registros.slice().sort(function (a, b) {
    if (a.estado !== b.estado) {
      return a.estado === "pendiente" ? -1 : 1;
    }

    return b.id - a.id;
  });
  const pendientes = ordenados.filter(function (registro) {
    return registro.estado === "pendiente";
  }).length;
  const sincronizadas = ordenados.length - pendientes;

  listaIncidencias.textContent = "";
  incidenciasVacio.hidden = ordenados.length > 0;
  btnSincronizar.disabled = pendientes === 0 || sincronizandoPagina;
  btnPurgar.disabled = sincronizadas === 0;
  contadorIncidencias.textContent =
    pendientes +
    " pendiente(s) · " +
    sincronizadas +
    " sincronizada(s)";

  ordenados.forEach(function (registro) {
    listaIncidencias.appendChild(crearItemIncidencia(registro));
  });
}

function cargarIncidenciasIniciales() {
  return getAllRecords()
    .then(function (registros) {
      renderizarIncidencias(registros);
      return registros;
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo leer IndexedDB: " + error.message,
        "error"
      );
      renderizarIncidencias([]);
      return [];
    });
}

function enviarIncidencia(registro) {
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
      return actualizarEstadoRegistro(registro.id, "sincronizado");
    })
    .then(function () {
      return { id: registro.id, ok: true };
    })
    .catch(function (error) {
      return { id: registro.id, ok: false, error: error.message };
    });
}

function sincronizarPendientes() {
  if (sincronizandoPagina) {
    return Promise.resolve([]);
  }

  if (!navigator.onLine) {
    mostrarEstado("Sin conexión: las incidencias siguen pendientes.", "aviso");
    return Promise.resolve([]);
  }

  sincronizandoPagina = true;
  mostrarEstado("Sincronizando incidencias pendientes…", "info");

  return getAllRecords()
    .then(function (registros) {
      const pendientes = registros.filter(function (registro) {
        return registro.estado === "pendiente";
      });

      if (pendientes.length === 0) {
        mostrarEstado("No hay incidencias pendientes por sincronizar.", "info");
        return [];
      }

      return Promise.all(pendientes.map(enviarIncidencia));
    })
    .then(function (resultados) {
      const envios = resultados || [];

      return getAllRecords().then(function (registros) {
        renderizarIncidencias(registros);

        const exitos = envios.filter(function (resultado) {
          return resultado.ok;
        }).length;
        const fallos = envios.length - exitos;

        if (fallos > 0) {
          mostrarEstado(
            "Sincronizadas " +
              exitos +
              "; quedan " +
              fallos +
              " pendiente(s).",
            "aviso"
          );
        } else if (exitos > 0) {
          mostrarEstado(
            "Se sincronizaron " + exitos + " incidencia(s).",
            "exito"
          );
        }

        return envios;
      });
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo sincronizar la cola: " + error.message,
        "error"
      );
      return [];
    })
    .then(function (resultados) {
      sincronizandoPagina = false;
      return getAllRecords()
        .then(function (registros) {
          renderizarIncidencias(registros);
          return resultados;
        })
        .catch(function () {
          return resultados;
        });
    });
}

function solicitarSincronizacion() {
  if (!soportaSync() || !registroSW) {
    return Promise.resolve(false);
  }

  if (!registroSW.sync) {
    syncRegistrado = false;
    syncFallido = true;
    actualizarSync();

    if (navigator.onLine) {
      return sincronizarPendientes().then(function () {
        return false;
      });
    }

    return Promise.resolve(false);
  }

  return registroSW.sync
    .register(SYNC_TAG)
    .then(function () {
      syncRegistrado = true;
      syncFallido = false;
      actualizarSync();
      return true;
    })
    .catch(function (error) {
      syncRegistrado = false;
      syncFallido = true;
      actualizarSync();

      if (navigator.onLine) {
        mostrarEstado(
          "No se pudo programar la sincronización en segundo plano. " +
            (error.message || "Error desconocido.") +
            " Se usará el fallback de la interfaz.",
          "aviso"
        );

        return sincronizarPendientes().then(function () {
          return false;
        });
      }

      return false;
    });
}

function programarSincronizacion() {
  if (soportaSync() && !registroSWFallido) {
    if (registroSW) {
      solicitarSincronizacion();
    }
    return;
  }

  if (navigator.onLine) {
    sincronizarPendientes();
  }
}

function registrarServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    registroSWFallido = true;
    actualizarSync();
    return Promise.resolve(null);
  }

  return navigator.serviceWorker
    .register("./sw.js")
    .then(function () {
      return navigator.serviceWorker.ready;
    })
    .then(function (registro) {
      registroSW = registro;
      registroSWFallido = false;
      syncRegistrado = false;
      syncFallido = false;
      actualizarSync();
      return registro;
    })
    .catch(function (error) {
      registroSWFallido = true;
      syncRegistrado = false;
      syncFallido = false;
      actualizarSync();
      mostrarEstado(
        "No se pudo registrar el Service Worker: " +
          error.message +
          ". Se usará el fallback de la interfaz.",
        "aviso"
      );

      if (navigator.onLine) {
        return sincronizarPendientes().then(function () {
          return null;
        });
      }

      return null;
    });
}

formulario.addEventListener("submit", function (event) {
  event.preventDefault();

  if (guardando) {
    return;
  }

  const titulo = campoTitulo.value.trim();
  const descripcion = campoDescripcion.value.trim();

  if (!titulo || !descripcion) {
    mostrarEstado("Completa el título y la descripción.", "error");
    return;
  }

  const payload = {
    title: titulo,
    body: descripcion,
    userId: USER_ID
  };

  guardando = true;
  btnGuardar.disabled = true;
  mostrarEstado("Guardando la incidencia en IndexedDB…", "info");

  crearIncidencia(payload)
    .then(function () {
      formulario.reset();
      return cargarIncidenciasIniciales();
    })
    .then(function () {
      mostrarEstado("Incidencia guardada localmente.", "exito");
      programarSincronizacion();
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo guardar la incidencia: " + error.message,
        "error"
      );
    })
    .then(function () {
      guardando = false;
      btnGuardar.disabled = false;
      campoTitulo.focus();
    });
});

btnSincronizar.addEventListener("click", function () {
  sincronizarPendientes();
});

btnPurgar.addEventListener("click", function () {
  if (
    !window.confirm(
      "¿Purgar las incidencias sincronizadas? Las pendientes se conservan."
    )
  ) {
    return;
  }

  btnPurgar.disabled = true;
  mostrarEstado("Purgando incidencias enviadas…", "info");

  getAllRecords()
    .then(function (registros) {
      const sincronizadas = registros.filter(function (registro) {
        return registro.estado === "sincronizado";
      });

      return Promise.all(
        sincronizadas.map(function (registro) {
          return deleteRecord(registro.id);
        })
      );
    })
    .then(function () {
      return cargarIncidenciasIniciales();
    })
    .then(function () {
      mostrarEstado("Incidencias enviadas purgadas.", "exito");
    })
    .catch(function (error) {
      mostrarEstado("No se pudo purgar la cola: " + error.message, "error");
    });
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", function (event) {
    const datos = event.data || {};

    if (datos.tipo === "outbox-sync-error") {
      mostrarEstado(
        datos.mensaje || "No se pudo sincronizar la cola.",
        "aviso"
      );
      cargarIncidenciasIniciales();
      return;
    }

    if (datos.tipo !== "outbox-sincronizado") {
      return;
    }

    const ids = Array.isArray(datos.ids) ? datos.ids : [];

    mostrarEstado(
      ids.length > 0
        ? "Sincronización en segundo plano: " +
            ids.length +
            " incidencia(s) enviada(s)."
        : "Sincronización en segundo plano completada.",
      "exito"
    );
    cargarIncidenciasIniciales();
  });

  window.addEventListener("load", function () {
    registrarServiceWorker()
      .then(function (registro) {
        if (!registro) {
          return;
        }

        return getAllRecords().then(function (registros) {
          const hayPendientes = registros.some(function (registro) {
            return registro.estado === "pendiente";
          });

          if (hayPendientes && navigator.onLine) {
            return solicitarSincronizacion();
          }
        });
      })
      .catch(function (error) {
        mostrarEstado(
          "No se pudo preparar la sincronización: " + error.message,
          "error"
        );
      });
  });
}

window.addEventListener("online", function () {
  actualizarRed();

  if (soportaSync() && !registroSWFallido) {
    if (registroSW) {
      mostrarEstado(
        "Conexión restablecida. Sincronización en segundo plano solicitada.",
        "info"
      );
      solicitarSincronizacion();
    } else {
      mostrarEstado(
        "Conexión restablecida. Preparando el Service Worker para sincronizar…",
        "info"
      );
    }
    return;
  }

  sincronizarPendientes();
});

window.addEventListener("offline", function () {
  actualizarRed();
  mostrarEstado(
    "Sin conexión: las incidencias se guardarán como pendientes.",
    "aviso"
  );
});

actualizarRed();
actualizarSync();
mostrarEstado("Preparando la cola local…", "info");

cargarIncidenciasIniciales().then(function (registros) {
  const pendientes = registros.filter(function (registro) {
    return registro.estado === "pendiente";
  });

  if (pendientes.length > 0) {
    mostrarEstado(
      "Hay " + pendientes.length + " incidencia(s) pendiente(s).",
      "aviso"
    );
  } else if (registros.length > 0) {
    mostrarEstado("Incidencias cargadas desde IndexedDB.", "info");
  } else {
    mostrarEstado("No hay incidencias locales. Crea la primera.", "info");
  }

  if (pendientes.length > 0 && !soportaSync() && navigator.onLine) {
    sincronizarPendientes();
  }
});
