/*
 * Capa de acceso a IndexedDB para la PWA de incidencias.
 * Se carga como script clásico en la ventana y con importScripts en el SW.
 * No usa el DOM ni APIs exclusivas de la ventana.
 */
(function (global) {
  "use strict";

  const DB_NAME = "outbox-p5-db";
  const DB_VERSION = 3;
  const STORE_OUTBOX = "outbox";

  function openDB() {
    return new Promise(function (resolve, reject) {
      let peticion;
      let finalizada = false;

      function rechazar(error) {
        if (finalizada) {
          return;
        }

        finalizada = true;
        reject(error);
      }

      try {
        peticion = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        rechazar(error);
        return;
      }

      peticion.onupgradeneeded = function (event) {
        const db = event.target.result;

        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, {
            keyPath: "id",
            autoIncrement: true
          });
        }

        if (db.objectStoreNames.contains("productos")) {
          db.deleteObjectStore("productos");
        }

        if (event.oldVersion > 0 && event.oldVersion < 3) {
          event.target.transaction.objectStore(STORE_OUTBOX).clear();
        }
      };

      peticion.onsuccess = function () {
        const db = peticion.result;

        if (finalizada) {
          db.close();
          return;
        }

        finalizada = true;
        db.onversionchange = function () {
          db.close();
        };
        resolve(db);
      };

      peticion.onerror = function () {
        rechazar(
          peticion.error || new Error("No se pudo abrir la base de datos.")
        );
      };

      peticion.onblocked = function () {
        rechazar(
          new Error(
            "La base de datos está bloqueada. Cierra las demás pestañas de la app."
          )
        );
      };
    });
  }

  function ejecutar(mode, crearPeticion) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        let transaccion;

        try {
          transaccion = db.transaction(STORE_OUTBOX, mode);
        } catch (error) {
          db.close();
          reject(error);
          return;
        }

        const almacen = transaccion.objectStore(STORE_OUTBOX);
        let peticion;
        let resultado;
        let finalizada = false;

        function finalizar(accion, valor) {
          if (finalizada) {
            return;
          }

          finalizada = true;
          db.close();
          accion(valor);
        }

        transaccion.oncomplete = function () {
          finalizar(resolve, resultado);
        };

        transaccion.onerror = function () {
          finalizar(
            reject,
            transaccion.error ||
              (peticion && peticion.error) ||
              new Error("Error en la transacción de IndexedDB.")
          );
        };

        transaccion.onabort = function () {
          finalizar(
            reject,
            transaccion.error ||
              new Error("Transacción de IndexedDB abortada.")
          );
        };

        try {
          peticion = crearPeticion(almacen);
        } catch (error) {
          finalizar(reject, error);

          try {
            transaccion.abort();
          } catch (errorAbort) {
            // La transacción ya pudo haberse cerrado.
          }

          return;
        }

        peticion.onsuccess = function () {
          resultado = peticion.result;
        };
      });
    });
  }

  function addRecord(data) {
    if (!data || typeof data !== "object") {
      return Promise.reject(
        new Error("El registro debe ser un objeto serializable.")
      );
    }

    return ejecutar("readwrite", function (almacen) {
      return almacen.add(data);
    });
  }

  function getAllRecords() {
    return ejecutar("readonly", function (almacen) {
      return almacen.getAll();
    }).then(function (registros) {
      return registros || [];
    });
  }

  function deleteRecord(id) {
    return ejecutar("readwrite", function (almacen) {
      return almacen.delete(id);
    });
  }

  function clearStore() {
    return ejecutar("readwrite", function (almacen) {
      return almacen.clear();
    });
  }

  function actualizarEstadoRegistro(id, nuevoEstado) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        let transaccion;

        try {
          transaccion = db.transaction(STORE_OUTBOX, "readwrite");
        } catch (error) {
          db.close();
          reject(error);
          return;
        }

        const almacen = transaccion.objectStore(STORE_OUTBOX);
        const peticion = almacen.get(id);
        let finalizada = false;

        function finalizar(accion, valor) {
          if (finalizada) {
            return;
          }

          finalizada = true;
          db.close();
          accion(valor);
        }

        peticion.onsuccess = function () {
          const registro = peticion.result;

          if (!registro) {
            try {
              transaccion.abort();
            } catch (errorAbort) {
              // La transacción ya pudo haberse cerrado.
            }

            finalizar(
              reject,
              new Error("No se encontró el registro con ID: " + id)
            );
            return;
          }

          registro.estado = nuevoEstado;
          registro.fechaSincronizacion = Date.now();

          try {
            almacen.put(registro);
          } catch (error) {
            try {
              transaccion.abort();
            } catch (errorAbort) {
              // La transacción ya pudo haberse cerrado.
            }

            finalizar(reject, error);
          }
        };

        transaccion.oncomplete = function () {
          finalizar(resolve, true);
        };

        transaccion.onerror = function () {
          finalizar(
            reject,
            transaccion.error ||
              peticion.error ||
              new Error("Error al actualizar el estado del registro.")
          );
        };

        transaccion.onabort = function () {
          finalizar(
            reject,
            transaccion.error ||
              new Error("Transacción de IndexedDB abortada.")
          );
        };
      });
    });
  }

  global.openDB = openDB;
  global.addRecord = addRecord;
  global.getAllRecords = getAllRecords;
  global.deleteRecord = deleteRecord;
  global.clearStore = clearStore;
  global.actualizarEstadoRegistro = actualizarEstadoRegistro;
})(self);
