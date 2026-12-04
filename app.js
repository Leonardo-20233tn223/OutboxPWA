/*
 * Outbox Store: CRUD local-first de productos/reportes con FakeStoreAPI.
 * La cola vive en IndexedDB y se sincroniza con Background Sync o fallback.
 */

const API_URL = "https://fakestoreapi.com/products";
const SYNC_TAG = "sync-outbox";

const formulario = document.getElementById("formulario-producto");
const campoTitulo = document.getElementById("titulo");
const campoPrecio = document.getElementById("precio");
const campoCategoria = document.getElementById("categoria");
const campoDescripcion = document.getElementById("descripcion");
const campoImagen = document.getElementById("imagen");
const tituloFormulario = document.getElementById("titulo-formulario");
const btnGuardar = document.getElementById("btn-guardar");
const btnCancelar = document.getElementById("btn-cancelar");
const estadoRed = document.getElementById("estado-red");
const estadoSync = document.getElementById("estado-sync");
const estadoApp = document.getElementById("estado-app");
const listaProductos = document.getElementById("lista-productos");
const productosVacio = document.getElementById("productos-vacio");
const contadorProductos = document.getElementById("contador-productos");
const btnImportar = document.getElementById("btn-importar");
const listaOutbox = document.getElementById("lista-outbox");
const outboxVacio = document.getElementById("outbox-vacio");
const contadorOutbox = document.getElementById("contador-outbox");
const btnSincronizar = document.getElementById("btn-sincronizar");
const btnPurgar = document.getElementById("btn-purgar");

let productoEnEdicion = null;
let guardando = false;
let importando = false;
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

function formatearPrecio(valor) {
  const numero = Number(valor);

  if (Number.isNaN(numero)) {
    return "$0.00";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD"
  }).format(numero);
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
    "Background Sync está disponible; se programará al encolar un reporte.";
}

function crearIdLocal() {
  return (
    "local-" +
    Date.now() +
    "-" +
    Math.random().toString(36).slice(2, 8)
  );
}

function normalizarProductoApi(producto) {
  return {
    id: "fs-" + producto.id,
    serverId: Number(producto.id),
    title: producto.title || "Sin título",
    price: Number(producto.price) || 0,
    description: producto.description || "",
    category: producto.category || "general",
    image: producto.image || "./icons/icon-192.png",
    rating: producto.rating || null,
    syncState: "sincronizado",
    updatedAt: new Date().toISOString()
  };
}

function datosDelFormulario() {
  const precioTexto = campoPrecio.value.trim();

  return {
    title: campoTitulo.value.trim(),
    price: precioTexto === "" ? 0 : Number(precioTexto),
    description: campoDescripcion.value.trim(),
    category: campoCategoria.value.trim() || "general",
    image: campoImagen.value.trim() || "./icons/icon-192.png"
  };
}

function payloadDeProducto(producto) {
  return {
    title: producto.title,
    price: producto.price,
    description: producto.description,
    category: producto.category,
    image: producto.image
  };
}

function crearOperacion(operacion, localId, serverId, titulo, payload) {
  return {
    operacion: operacion,
    localId: localId,
    serverId: serverId,
    titulo: titulo,
    payload: payload,
    estado: "pendiente",
    creadoEn: new Date().toISOString(),
    fechaSincronizacion: null
  };
}

function crearTarjetaProducto(producto) {
  const articulo = document.createElement("article");
  const imagenWrap = document.createElement("div");
  const imagen = document.createElement("img");
  const info = document.createElement("div");
  const top = document.createElement("div");
  const titulo = document.createElement("h3");
  const badge = document.createElement("span");
  const categoria = document.createElement("p");
  const precio = document.createElement("p");
  const descripcion = document.createElement("p");
  const acciones = document.createElement("div");
  const btnEditar = document.createElement("button");
  const btnEliminar = document.createElement("button");

  articulo.className =
    "producto " +
    (producto.syncState === "pendiente"
      ? "producto-pendiente"
      : "producto-sincronizado");
  imagenWrap.className = "producto-imagen-wrap";
  imagen.className = "producto-imagen";
  imagen.loading = "lazy";
  imagen.alt = producto.title || "Producto";
  imagen.src = producto.image || "./icons/icon-192.png";
  imagen.addEventListener("error", function () {
    imagen.onerror = null;
    imagen.src = "./icons/icon-192.png";
  });

  info.className = "producto-info";
  top.className = "producto-top";
  titulo.className = "producto-titulo";
  titulo.textContent = producto.title || "Sin título";
  badge.className =
    "badge " +
    (producto.syncState === "pendiente"
      ? "badge-pendiente"
      : "badge-sincronizado");
  badge.textContent =
    producto.syncState === "pendiente" ? "Pendiente" : "Sincronizado";
  categoria.className = "producto-categoria";
  categoria.textContent = producto.category || "general";
  precio.className = "producto-precio";
  precio.textContent = formatearPrecio(producto.price);
  descripcion.className = "producto-descripcion";
  descripcion.textContent = producto.description || "Sin descripción.";
  acciones.className = "producto-acciones";
  btnEditar.type = "button";
  btnEditar.className = "btn btn-secundario btn-pequeno";
  btnEditar.textContent = "Editar";
  btnEditar.addEventListener("click", function () {
    iniciarEdicion(producto);
  });
  btnEliminar.type = "button";
  btnEliminar.className = "btn btn-peligro btn-pequeno";
  btnEliminar.textContent = "Eliminar";
  btnEliminar.addEventListener("click", function () {
    confirmarEliminar(producto);
  });

  imagenWrap.appendChild(imagen);
  top.append(titulo, badge);
  acciones.append(btnEditar, btnEliminar);
  info.append(top, categoria, precio, descripcion, acciones);
  articulo.append(imagenWrap, info);
  return articulo;
}

function renderizarProductos(productos) {
  const ordenados = productos.slice().sort(function (a, b) {
    if (a.syncState !== b.syncState) {
      return a.syncState === "pendiente" ? -1 : 1;
    }

    return (a.title || "").localeCompare(b.title || "", "es");
  });

  listaProductos.textContent = "";
  productosVacio.hidden = ordenados.length > 0;
  contadorProductos.textContent =
    ordenados.length === 1
      ? "1 reporte"
      : ordenados.length + " reportes";

  ordenados.forEach(function (producto) {
    listaProductos.appendChild(crearTarjetaProducto(producto));
  });
}

function crearItemOperacion(operacion) {
  const item = document.createElement("li");
  const top = document.createElement("div");
  const titulo = document.createElement("p");
  const badge = document.createElement("span");
  const meta = document.createElement("p");
  const etiquetas = {
    crear: "Crear",
    actualizar: "Actualizar",
    eliminar: "Eliminar"
  };

  item.className =
    "operacion " +
    (operacion.estado === "sincronizado" ? "operacion-sincronizada" : "");
  top.className = "operacion-top";
  titulo.className = "operacion-titulo";
  titulo.textContent =
    (etiquetas[operacion.operacion] || "Operación") +
    " · " +
    (operacion.titulo || "Reporte");
  badge.className =
    "badge " +
    (operacion.estado === "sincronizado"
      ? "badge-sincronizado"
      : "badge-pendiente");
  badge.textContent =
    operacion.estado === "sincronizado" ? "Sincronizado" : "Pendiente";
  meta.className = "operacion-meta";
  meta.textContent =
    operacion.estado === "sincronizado" && operacion.fechaSincronizacion
      ? "Sincronizado el " + formatearFecha(operacion.fechaSincronizacion)
      : "Creado el " + formatearFecha(operacion.creadoEn);

  top.append(titulo, badge);
  item.append(top, meta);
  return item;
}

function renderizarOutbox(operaciones) {
  const ordenadas = operaciones.slice().sort(function (a, b) {
    if (a.estado !== b.estado) {
      return a.estado === "pendiente" ? -1 : 1;
    }

    return b.id - a.id;
  });
  const pendientes = ordenadas.filter(function (operacion) {
    return operacion.estado === "pendiente";
  }).length;
  const sincronizadas = ordenadas.length - pendientes;

  listaOutbox.textContent = "";
  outboxVacio.hidden = ordenadas.length > 0;
  btnSincronizar.disabled = pendientes === 0 || sincronizandoPagina;
  btnPurgar.disabled = sincronizadas === 0;
  contadorOutbox.textContent =
    pendientes +
    " pendiente(s) · " +
    sincronizadas +
    " sincronizada(s)";

  ordenadas.forEach(function (operacion) {
    listaOutbox.appendChild(crearItemOperacion(operacion));
  });
}

function cargarDatosIniciales() {
  return Promise.all([getAllProducts(), getAllRecords()])
    .then(function (resultados) {
      renderizarProductos(resultados[0]);
      renderizarOutbox(resultados[1]);
      return resultados;
    })
    .catch(function (error) {
      mostrarEstado(
        "No se pudo leer IndexedDB: " + error.message,
        "error"
      );
      renderizarProductos([]);
      renderizarOutbox([]);
      return [[], []];
    });
}

function importarCatalogo() {
  if (importando) {
    return Promise.resolve();
  }

  importando = true;
  btnImportar.disabled = true;
  mostrarEstado("Importando catálogo desde FakeStoreAPI…", "info");

  return getAllProducts()
    .then(function (productosLocales) {
      const existentes = productosLocales.map(function (producto) {
        return producto.serverId;
      });

      return fetch(API_URL)
        .then(function (respuesta) {
          if (!respuesta.ok) {
            throw new Error(
              "La API respondió con estado " + respuesta.status + "."
            );
          }

          return respuesta.json();
        })
        .then(function (productosApi) {
          const nuevos = productosApi
            .filter(function (producto) {
              return producto && producto.id && existentes.indexOf(Number(producto.id)) === -1;
            })
            .map(normalizarProductoApi);

          return Promise.all(nuevos.map(putProduct)).then(function () {
            return nuevos.length;
          });
        });
    })
    .then(function (cantidad) {
      return cargarDatosIniciales().then(function () {
        mostrarEstado(
          "Catálogo importado: " + cantidad + " producto(s) nuevo(s).",
          "exito"
        );
      });
    })
    .catch(function (error) {
      mostrarEstado("No se pudo importar el catálogo: " + error.message, "error");
    })
    .then(function () {
      importando = false;
      btnImportar.disabled = false;
    });
}

function iniciarEdicion(producto) {
  productoEnEdicion = producto.id;
  campoTitulo.value = producto.title || "";
  campoPrecio.value = producto.price;
  campoCategoria.value = producto.category || "";
  campoDescripcion.value = producto.description || "";
  campoImagen.value =
    producto.image === "./icons/icon-192.png" ? "" : producto.image || "";
  tituloFormulario.textContent = "Editar reporte de producto";
  btnGuardar.textContent = "Guardar cambios";
  btnCancelar.hidden = false;
  formulario.scrollIntoView({ behavior: "smooth", block: "start" });
  campoTitulo.focus();
}

function resetFormulario() {
  formulario.reset();
  productoEnEdicion = null;
  tituloFormulario.textContent = "Nuevo reporte de producto";
  btnGuardar.textContent = "Guardar reporte";
  btnCancelar.hidden = true;
}

function crearReporte(datos) {
  const localId = crearIdLocal();
  const producto = {
    id: localId,
    serverId: null,
    title: datos.title,
    price: datos.price,
    description: datos.description,
    category: datos.category,
    image: datos.image,
    rating: null,
    syncState: "pendiente",
    updatedAt: new Date().toISOString()
  };
  const operacion = crearOperacion(
    "crear",
    localId,
    null,
    datos.title,
    payloadDeProducto(producto)
  );

  return putProduct(producto).then(function () {
    return addRecord(operacion);
  });
}

function actualizarReporte(localId, datos) {
  return getProduct(localId).then(function (producto) {
    if (!producto) {
      throw new Error("El reporte ya no existe.");
    }

    const actualizado = Object.assign({}, producto, datos, {
      image: datos.image || "./icons/icon-192.png",
      syncState: "pendiente",
      updatedAt: new Date().toISOString()
    });

    return putProduct(actualizado).then(function () {
      return getAllRecords().then(function (operaciones) {
        const pendientes = operaciones.filter(function (operacion) {
          return (
            operacion.localId === localId &&
            operacion.estado === "pendiente"
          );
        });
        const crear = pendientes.filter(function (operacion) {
          return operacion.operacion === "crear";
        })[0];
        const actualizar = pendientes.filter(function (operacion) {
          return operacion.operacion === "actualizar";
        })[0];

        if (crear) {
          crear.titulo = datos.title;
          crear.payload = payloadDeProducto(actualizado);
          return putRecord(crear);
        }

        if (actualizar) {
          actualizar.titulo = datos.title;
          actualizar.payload = payloadDeProducto(actualizado);
          return putRecord(actualizar);
        }

        return addRecord(
          crearOperacion(
            "actualizar",
            localId,
            actualizado.serverId,
            datos.title,
            payloadDeProducto(actualizado)
          )
        );
      });
    });
  });
}

function eliminarReporte(localId) {
  return Promise.all([getProduct(localId), getAllRecords()]).then(function (resultados) {
    const producto = resultados[0];
    const operaciones = resultados[1];
    const pendientes = operaciones.filter(function (operacion) {
      return (
        operacion.localId === localId &&
        operacion.estado === "pendiente"
      );
    });
    const tieneCrearPendiente = pendientes.some(function (operacion) {
      return operacion.operacion === "crear";
    });
    const tareas = pendientes.map(function (operacion) {
      return deleteRecord(operacion.id);
    });

    tareas.push(deleteProduct(localId));

    if (!tieneCrearPendiente && producto && producto.serverId) {
      tareas.push(
        addRecord(
          crearOperacion(
            "eliminar",
            localId,
            producto.serverId,
            producto.title,
            null
          )
        )
      );
    }

    return Promise.all(tareas);
  });
}

function confirmarEliminar(producto) {
  if (
    !window.confirm(
      "¿Eliminar el reporte \"" +
        (producto.title || "sin título") +
        "\"? Se encolará un borrado local si ya estaba sincronizado."
    )
  ) {
    return;
  }

  eliminarReporte(producto.id)
    .then(function () {
      if (productoEnEdicion === producto.id) {
        resetFormulario();
      }
      return cargarDatosIniciales();
    })
    .then(function () {
      mostrarEstado("Reporte eliminado localmente.", "exito");
      programarSincronizacion();
    })
    .catch(function (error) {
      mostrarEstado("No se pudo eliminar el reporte: " + error.message, "error");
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

function procesarOperacionDesdePagina(operacion) {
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

function sincronizarPendientes() {
  if (sincronizandoPagina) {
    return Promise.resolve([]);
  }

  if (!navigator.onLine) {
    mostrarEstado("Sin conexión: los reportes siguen pendientes.", "aviso");
    return Promise.resolve([]);
  }

  sincronizandoPagina = true;
  mostrarEstado("Sincronizando reportes pendientes…", "info");

  return getAllRecords()
    .then(function (registros) {
      const pendientes = registros.filter(function (registro) {
        return registro.estado === "pendiente";
      });

      if (pendientes.length === 0) {
        mostrarEstado("No hay reportes pendientes por sincronizar.", "info");
        return [];
      }

      return Promise.all(pendientes.map(procesarOperacionDesdePagina));
    })
    .then(function (resultados) {
      const envios = resultados || [];

      return cargarDatosIniciales().then(function () {
        const exitos = envios.filter(function (resultado) {
          return resultado.ok;
        }).length;
        const fallos = envios.length - exitos;

        if (fallos > 0) {
          mostrarEstado(
            "Sincronizados " +
              exitos +
              " reporte(s); quedan " +
              fallos +
              " pendiente(s).",
            "aviso"
          );
        } else if (exitos > 0) {
          mostrarEstado(
            "Se sincronizaron " + exitos + " reporte(s).",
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
          renderizarOutbox(registros);
          return resultados;
        })
        .catch(function () {
          return resultados;
        });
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
      mostrarEstado(
        "No se pudo programar la sincronización en segundo plano. " +
          (error.message || "Error desconocido.") +
          " Se intentará desde la interfaz o el Service Worker.",
        "aviso"
      );

      if (navigator.onLine) {
        return sincronizarPendientes().then(function () {
          return false;
        });
      }

      if (solicitarSyncAlServiceWorker()) {
        return false;
      }

      return false;
    });
}

function programarSincronizacion() {
  if (!navigator.onLine) {
    return;
  }

  if (soportaSync() && !registroSWFallido) {
    if (registroSW) {
      solicitarSincronizacion();
    }
    return;
  }

  sincronizarPendientes();
}

function purgarEnviados() {
  if (
    !window.confirm(
      "¿Purgar las operaciones sincronizadas? Los reportes del catálogo se conservan."
    )
  ) {
    return;
  }

  btnPurgar.disabled = true;
  mostrarEstado("Purgando operaciones enviadas…", "info");

  getAllRecords()
    .then(function (operaciones) {
      const sincronizadas = operaciones.filter(function (operacion) {
        return operacion.estado === "sincronizado";
      });

      return Promise.all(
        sincronizadas.map(function (operacion) {
          return deleteRecord(operacion.id);
        })
      );
    })
    .then(function () {
      return cargarDatosIniciales();
    })
    .then(function () {
      mostrarEstado("Operaciones enviadas purgadas.", "exito");
    })
    .catch(function (error) {
      mostrarEstado("No se pudo purgar la cola: " + error.message, "error");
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

  const datos = datosDelFormulario();

  if (
    !datos.title ||
    !datos.description ||
    Number.isNaN(datos.price) ||
    datos.price < 0
  ) {
    mostrarEstado(
      "Completa al menos el título y la descripción.",
      "error"
    );
    return;
  }

  guardando = true;
  btnGuardar.disabled = true;
  mostrarEstado("Guardando el reporte en IndexedDB…", "info");

  const tarea = productoEnEdicion
    ? actualizarReporte(productoEnEdicion, datos)
    : crearReporte(datos);

  tarea
    .then(function () {
      resetFormulario();
      return cargarDatosIniciales();
    })
    .then(function () {
      mostrarEstado("Reporte guardado localmente.", "exito");
      programarSincronizacion();
    })
    .catch(function (error) {
      mostrarEstado("No se pudo guardar el reporte: " + error.message, "error");
    })
    .then(function () {
      guardando = false;
      btnGuardar.disabled = false;
      campoTitulo.focus();
    });
});

btnCancelar.addEventListener("click", function () {
  resetFormulario();
  mostrarEstado("Edición cancelada.", "info");
});

btnImportar.addEventListener("click", function () {
  importarCatalogo();
});

btnSincronizar.addEventListener("click", function () {
  sincronizarPendientes();
});

btnPurgar.addEventListener("click", function () {
  purgarEnviados();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", function (event) {
    const datos = event.data || {};

    if (datos.tipo === "outbox-sync-error") {
      mostrarEstado(
        datos.mensaje || "No se pudo sincronizar la cola.",
        "aviso"
      );
      cargarDatosIniciales();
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
            " reporte(s) enviado(s)."
        : "Sincronización en segundo plano completada.",
      "exito"
    );
    cargarDatosIniciales();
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
    "Sin conexión: los reportes se guardarán en la cola como pendientes.",
    "aviso"
  );
});

actualizarRed();
actualizarSync();
mostrarEstado(
  "Listo. Crea un reporte o importa el catálogo de FakeStoreAPI.",
  "info"
);

cargarDatosIniciales().then(function (resultados) {
  const productos = resultados[0] || [];
  const operaciones = resultados[1] || [];
  const pendientes = operaciones.filter(function (operacion) {
    return operacion.estado === "pendiente";
  });

  if (pendientes.length > 0) {
    mostrarEstado(
      "Hay " +
        pendientes.length +
        " reporte(s) pendiente(s) en la cola local.",
      "aviso"
    );
  } else if (productos.length > 0) {
    mostrarEstado("Catálogo local cargado desde IndexedDB.", "info");
  }

  if (pendientes.length > 0 && !soportaSync() && navigator.onLine) {
    sincronizarPendientes();
  }
});
