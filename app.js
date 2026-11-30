/*
 * Outbox PWA: captura de envíos fallidos, cola local y sincronización.
 * Fase 2: patrón Outbox con IndexedDB.
 * Fase 3: Service Worker, Background Sync y fallback online.
 */

const API_URL = "https://jsonplaceholder.typicode.com/posts";
const USER_ID = 1;
const SYNC_TAG = "sync-outbox";

const formulario = document.getElementById("formulario-incidencia");
const campoTitulo = document.getElementById("titulo");
const campoDescripcion = document.getElementById("descripcion");
const estadoRed = document.getElementById("estado-red");
const estadoSync = document.getElementById("estado-sync");
const estadoApp = document.getElementById("estado-app");
const listaPendientes = document.getElementById("lista-pendientes");
const colaVacia = document.getElementById("cola-vacia");
const contadorPendientes = document.getElementById("contador-pendientes");
const btnEnviar = document.getElementById("btn-enviar");
const btnSincronizar = document.getElementById("btn-sincronizar");
const btnPurga = document.getElementById("btn-purga");

let enviando = false;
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
    estadoSync.className = "pill pill-sync pill-sync-no";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync no disponible; la cola se sincroniza desde la interfaz"
    );
    estadoSync.title =
      "Este navegador sincroniza la cola desde la interfaz al recuperar la conexión.";
    return;
  }

  if (syncFallido) {
    estadoSync.textContent = "Background Sync: respaldo";
    estadoSync.className = "pill pill-sync pill-sync-respaldo";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync no disponible; respaldo por Service Worker o interfaz"
    );
    estadoSync.title =
      "El registro en segundo plano falló; la cola se reintenta desde el Service Worker o la interfaz.";
    return;
  }

  if (!registroSW) {
    estadoSync.textContent = "Background Sync: preparando…";
    estadoSync.className = "pill pill-sync pill-sync-soportado";
    estadoSync.setAttribute(
      "aria-label",
      "Background Sync disponible; preparando el Service Worker"
    );
    estadoSync.title =
      "Preparando el Service Worker para sincronizar en segundo plano.";
    return;
  }

  if (syncRegistrado) {
    estadoSync.textContent = "Background Sync: activo";
    estadoSync.className = "pill pill-sync pill-sync-soportado";
    estadoSync.setAttribute("aria-label", "Background Sync activo");
    estadoSync.title = "La cola se sincroniza en segundo plano.";
    return;
  }

  estadoSync.textContent = "Background Sync: disponible";
  estadoSync.className = "pill pill-sync pill-sync-soportado";
  estadoSync.setAttribute(
    "aria-label",
    "Background Sync disponible; listo para programar la cola"
  );
  estadoSync.title =
    "Background Sync está disponible; se programará al encolar un registro.";
}

function crearBotonEliminar(registro) {
  const boton = document.createElement("button");
  const datos = registro.payload || {};
  const referencia = datos.title || "ID " + registro.id;

  boton.type = "button";
  boton.className = "btn btn-peligro btn-pequeno";
  boton.textContent = "Eliminar";
  boton.setAttribute("aria-label", "Eliminar el registro " + referencia);

  boton.addEventListener("click", function () {
    boton.disabled = true;
    mostrarEstado("Eliminando el registro local…", "info");

    deleteRecord(registro.id)
      .then(function () {
        mostrarEstado("Registro local eliminado.", "exito");
        return cargarPendientes();
      })
      .catch(function (error) {
        boton.disabled = false;
        mostrarEstado(
          "No se pudo eliminar el registro: " + error.message,
          "error"
        );
      });
  });

  return boton;
}

function renderizarPendientes(registros) {
  const pendientes = registros.filter(function (registro) {
    return registro.estado === "pendiente";
  });

  pendientes.sort(function (a, b) {
    return b.id - a.id;
  });

  listaPendientes.textContent = "";
  colaVacia.hidden = pendientes.length > 0;
  btnSincronizar.disabled = pendientes.length === 0;
  btnPurga.disabled = pendientes.length === 0;
  contadorPendientes.textContent =
    pendientes.length === 1
      ? "1 pendiente"
      : pendientes.length + " pendientes";

  pendientes.forEach(function (registro) {
    const datos = registro.payload || {};
    const item = document.createElement("li");
    const encabezado = document.createElement("div");
    const titulo = document.createElement("h3");
    const badge = document.createElement("span");
    const descripcion = document.createElement("p");
    const meta = document.createElement("p");
    const acciones = document.createElement("div");

    item.className = "pendiente";
    encabezado.className = "pendiente-top";
    titulo.className = "pendiente-titulo";
    badge.className = "badge";
    descripcion.className = "pendiente-descripcion";
    meta.className = "pendiente-meta";
    acciones.className = "pendiente-acciones";

    titulo.textContent = datos.title || "Sin título";
    badge.textContent = "Pendiente";
    descripcion.textContent = datos.body || "Sin descripción.";
    meta.textContent =
      "Guardado el " +
      formatearFecha(registro.creadoEn) +
      " · ID local " +
      registro.id;

    encabezado.append(titulo, badge);
    acciones.appendChild(crearBotonEliminar(registro));
    item.append(encabezado, descripcion, meta, acciones);
    listaPendientes.appendChild(item);
  });

  return pendientes.length;
}

function cargarPendientes() {
  return getAllRecords()
    .then(function (registros) {
      return renderizarPendientes(registros);
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo leer la cola local: " + error.message,
        "error"
      );
      listaPendientes.textContent = "";
      colaVacia.hidden = false;
      contadorPendientes.textContent = "Error de lectura";
      btnSincronizar.disabled = true;
      btnPurga.disabled = true;
      return 0;
    });
}

function solicitarPersistencia() {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }
}

function guardarPendiente(payload) {
  return addRecord({
    payload: payload,
    estado: "pendiente",
    creadoEn: new Date().toISOString()
  }).then(function (id) {
    solicitarPersistencia();
    return id;
  });
}

function enviarPayload(payload) {
  return fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  }).then(function (respuesta) {
    if (!respuesta.ok) {
      throw new Error(
        "La API respondió con estado " + respuesta.status + "."
      );
    }

    return respuesta.json().catch(function () {
      return null;
    });
  });
}

function enviarRegistroDesdePagina(registro) {
  return enviarPayload(registro.payload || {})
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

function sincronizarDesdePagina() {
  if (sincronizandoPagina) {
    return Promise.resolve({ enviados: 0, fallos: 0 });
  }

  if (!navigator.onLine) {
    mostrarEstado("Sin conexión: la cola sigue pendiente.", "aviso");
    return Promise.resolve({ enviados: 0, fallos: 0 });
  }

  sincronizandoPagina = true;
  mostrarEstado("Sincronizando la cola desde la interfaz…", "info");

  return getAllRecords()
    .then(function (registros) {
      const pendientes = registros.filter(function (registro) {
        return registro.estado === "pendiente";
      });

      if (pendientes.length === 0) {
        mostrarEstado("No hay registros pendientes por sincronizar.", "info");
        return { enviados: 0, fallos: 0 };
      }

      return Promise.all(pendientes.map(enviarRegistroDesdePagina)).then(
        function (resultados) {
          const enviados = resultados.filter(function (resultado) {
            return resultado.ok;
          }).length;
          const fallos = resultados.length - enviados;

          return cargarPendientes().then(function () {
            if (fallos > 0) {
              mostrarEstado(
                "Sincronizados " +
                  enviados +
                  " registro(s); quedan " +
                  fallos +
                  " pendiente(s).",
                "aviso"
              );
            } else {
              mostrarEstado(
                "Se sincronizaron " + enviados + " registro(s).",
                "exito"
              );
            }

            return { enviados: enviados, fallos: fallos };
          });
        }
      );
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo sincronizar la cola: " + error.message,
        "error"
      );
      return { enviados: 0, fallos: 0 };
    })
    .then(function (resultado) {
      sincronizandoPagina = false;
      return resultado;
    });
}

function solicitarSyncAlServiceWorker() {
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
    return false;
  }

  navigator.serviceWorker.controller.postMessage({
    tipo: "outbox-solicitar-sync"
  });
  return true;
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
      return sincronizarDesdePagina().then(function () {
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
      mostrarEstado(
        "No se pudo programar la sincronización en segundo plano. " +
          (error.message || "Error desconocido.") +
          " Se intentará desde la interfaz o el Service Worker.",
        "aviso"
      );

      if (solicitarSyncAlServiceWorker()) {
        return false;
      }

      if (navigator.onLine) {
        return sincronizarDesdePagina().then(function () {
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
    sincronizarDesdePagina();
  }
}

function procesarEnvio(payload) {
  if (!navigator.onLine) {
    return guardarPendiente(payload).then(function () {
      formulario.reset();
      mostrarEstado(
        "Sin conexión: el registro quedó en la cola local como pendiente.",
        "aviso"
      );
      programarSincronizacion();
    });
  }

  mostrarEstado("Enviando el registro a la API…", "info");

  return enviarPayload(payload)
    .then(function (respuestaApi) {
      const idApi =
        respuestaApi && respuestaApi.id ? " (ID " + respuestaApi.id + ")" : "";

      formulario.reset();
      mostrarEstado("Registro enviado a la API" + idApi + ".", "exito");
    })
    .catch(function (error) {
      return guardarPendiente(payload).then(function () {
        formulario.reset();
        mostrarEstado(
          "No se pudo enviar (" +
            error.message +
            "). Guardado como pendiente.",
          "aviso"
        );
        programarSincronizacion();
      });
    });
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
          ". La cola se sincronizará desde la interfaz.",
        "aviso"
      );

      if (navigator.onLine) {
        return sincronizarDesdePagina().then(function () {
          return null;
        });
      }

      return null;
    });
}

formulario.addEventListener("submit", function (event) {
  event.preventDefault();

  if (enviando) {
    return;
  }

  const titulo = campoTitulo.value.trim();
  const descripcion = campoDescripcion.value.trim();

  if (!titulo || !descripcion) {
    mostrarEstado(
      "Completa el título y la descripción antes de enviar.",
      "error"
    );

    if (!titulo) {
      campoTitulo.focus();
    } else {
      campoDescripcion.focus();
    }

    return;
  }

  const payload = {
    title: titulo,
    body: descripcion,
    userId: USER_ID
  };

  enviando = true;
  btnEnviar.disabled = true;
  btnEnviar.textContent = "Procesando…";

  procesarEnvio(payload)
    .then(function () {
      return cargarPendientes();
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo guardar el registro: " + error.message,
        "error"
      );
    })
    .then(function () {
      enviando = false;
      btnEnviar.disabled = false;
      btnEnviar.textContent = "Enviar registro";
      campoTitulo.focus();
    });
});

btnSincronizar.addEventListener("click", function () {
  if (!navigator.onLine) {
    mostrarEstado("Sin conexión: la cola sigue pendiente.", "aviso");
    return;
  }

  btnSincronizar.disabled = true;
  mostrarEstado("Solicitando la sincronización de la cola…", "info");

  let tarea;

  if (soportaSync() && registroSW && !registroSWFallido) {
    tarea = solicitarSincronizacion();
  } else {
    tarea = sincronizarDesdePagina();
  }

  function finalizar() {
    btnSincronizar.disabled = listaPendientes.children.length === 0;
  }

  tarea.then(finalizar, finalizar);
});

btnPurga.addEventListener("click", function () {
  if (
    !window.confirm(
      "¿Borrar todos los registros de la cola local? Esta acción no se puede deshacer."
    )
  ) {
    return;
  }

  btnPurga.disabled = true;
  btnSincronizar.disabled = true;
  mostrarEstado("Borrando la cola local…", "info");

  clearStore()
    .then(function () {
      mostrarEstado("Cola local vacía.", "exito");
      return cargarPendientes();
    })
    .catch(function (error) {
      btnPurga.disabled = false;
      mostrarEstado("No se pudo borrar la cola: " + error.message, "error");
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
      cargarPendientes();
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
            " registro(s) enviado(s)."
        : "Sincronización en segundo plano completada.",
      "exito"
    );
    cargarPendientes();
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

          if (hayPendientes) {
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

  sincronizarDesdePagina();
});

window.addEventListener("offline", function () {
  actualizarRed();
  mostrarEstado(
    "Sin conexión: los envíos se guardarán en la cola local como pendientes.",
    "aviso"
  );
});

actualizarRed();
actualizarSync();
mostrarEstado(
  "Listo. Si no hay red o la API falla, el registro se guarda en la cola local.",
  "info"
);

cargarPendientes().then(function (total) {
  if (total > 0 && !soportaSync() && navigator.onLine) {
    sincronizarDesdePagina();
  }
});
