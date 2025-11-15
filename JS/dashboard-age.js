// [RESTORE 2025-10] Recuperado flujo facial original
// dashboard-age.js
import { CFG, supabase } from "../config.js";
console.log("✅ Supabase cargado en dashboard-age:", supabase);

// 🎉 Toast Notifications
function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) {
    console.warn("⚠️ No existe #toastContainer en el HTML");
    return;
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

document.addEventListener("DOMContentLoaded", () => {
  console.log("📌 DOM cargado, iniciando dashboard-age");

  // Refs DOM
  const btnIngreso = document.getElementById("btnIngreso");
  const btnSalida = document.getElementById("btnSalida");
  const localSelect = document.getElementById("local");
  const puestoInput = document.getElementById("puesto");
  const observacionInput = document.getElementById("observacion");
  const relojEl = document.getElementById("reloj");

  // Modal operador turno (para seleccionar ANTES del ingreso)
  const modalOperadorTurno = document.getElementById("modalOperadorTurno");
  const operadorTurnoSelect = document.getElementById("operadorTurnoSelect");
  const nuevoOperadorTurnoWrapper = document.getElementById(
    "nuevoOperadorTurnoWrapper"
  );
  const nuevoOperadorTurnoInput = document.getElementById("nuevoOperadorTurno");
  const btnOperadorTurnoConfirmar = document.getElementById(
    "btnOperadorTurnoConfirmar"
  );
  const btnOperadorTurnoCancelar = document.getElementById(
    "btnOperadorTurnoCancelar"
  );
  const operadorTurnoBadge = document.getElementById("operadorTurnoBadge");
  const actionsWrapper = document.getElementById("accionesMarcacion");

  // Modal salida anticipada (operador + motivo)
  const modal = document.getElementById("modalSalida");
  const observacionSalidaInput = document.getElementById("observacionSalida");
  const operadorSelect = document.getElementById("operadorControl");
  const nuevoOperadorInput = document.getElementById("nuevoOperador");
  const btnConfirmarSalida = document.getElementById("btnConfirmarSalida");
  const btnCancelar = document.getElementById("btnCancelar");

  // NUEVO: Modal puesto no programado
  const modalPuestoNP = document.getElementById("modalPuestoNoProgramado");
  const mpnpMensaje = document.getElementById("mpnpMensaje");
  const btnPuestoConfirmar = document.getElementById("btnPuestoConfirmar");
  const btnPuestoReelegir = document.getElementById("btnPuestoReelegir");

  // Usuario logueado
  const usuario =
    JSON.parse(localStorage.getItem("agente")) ||
    JSON.parse(localStorage.getItem("admin"));
  if (!usuario) {
    showToast("⚠️ No hay usuario logueado", "error");
    window.location.href = "login.html";
    return;
  }
  console.log("👤 Usuario cargado:", usuario);

  const CACHE_KEYS = Object.freeze({
    catalogos: "dashboard-age:catalogos:v1",
    operadores: "dashboard-age:operadores:v1",
  });
  const CACHE_TTLS = Object.freeze({
    catalogos: 6 * 60 * 60 * 1000,
    operadores: 3 * 60 * 60 * 1000,
  });
  let catalogCacheTimestamp = 0;
  let operadoresCacheTimestamp = 0;

  function readJsonCache(key) {
    if (typeof localStorage === "undefined") return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (error) {
      console.warn(`[dashboard-age] Cache corrupto (${key}):`, error);
      return null;
    }
  }

  function writeJsonCache(key, value) {
    if (typeof localStorage === "undefined") return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn(`[dashboard-age] No se pudo guardar cache (${key}):`, error);
    }
  }

  function isCacheEntryFresh(timestamp, ttl) {
    if (!timestamp || !Number.isFinite(timestamp)) return false;
    return Date.now() - timestamp < ttl;
  }

  // ====== BOTÓN CERRAR SESIÓN ======
  (function ensureLogoutButton() {
    const headerEl =
      document.querySelector(".header") || document.querySelector("header");
    if (!headerEl) return;

    let btnLogout = document.getElementById("btnLogout");
    if (!btnLogout) {
      btnLogout = document.createElement("button");
      btnLogout.id = "btnLogout";
      btnLogout.type = "button";
      btnLogout.className = "btn btn-ghost";
      btnLogout.textContent = "Cerrar sesión";
      btnLogout.style.marginTop = ".5rem";

      if (relojEl && relojEl.parentElement === headerEl) {
        headerEl.appendChild(btnLogout);
      } else {
        headerEl.appendChild(btnLogout);
      }
    }

    btnLogout.addEventListener("click", async () => {
      try {
        if (supabase?.auth?.signOut) {
          await supabase.auth.signOut();
        }
      } catch (e) {
        console.warn("⚠️ supabase.auth.signOut() no disponible o falló:", e);
      } finally {
        localStorage.removeItem("agente");
        localStorage.removeItem("admin");
        window.location.href = "login.html";
      }
    });
  })();
  // ====== FIN BOTÓN CERRAR SESIÓN ======

  // Estado
  let operadorTurno = null; // operador de turno elegido al ingresar
  let lockedByOpenAsistencia = false; // lock UI cuando hay asistencia abierta
  const operadoresExtras = new Set(); // operadores agregados manualmente
  let operadoresCache = []; // cache del catálogo remoto
  let operadoresFetchPromise = null; // evita solicitudes duplicadas
  hydrateOperadoresCache();

  // NUEVO: estado del flujo de “puesto no programado”
  let overrideNoProgramado = false; // si el usuario confirma seguir a pesar de no programado
  let ultimoChequeoPuesto = null; // {local, puesto, hora, programado}
  let pendingIngresoTrasConfirmar = false; // si el usuario pulsó "Marcar Ingreso" pero falta confirmar modal

  const HORARIO_SEGUNDOS = Object.freeze({
    DAY_OPEN: 6 * 3600 + 45 * 60, // 06:45:00
    DAY_CUT: 7 * 3600, // 07:00:00
    NIGHT_OPEN: 18 * 3600 + 45 * 60, // 18:45:00
    NIGHT_CUT: 19 * 3600, // 19:00:00
  });
  const BLOQUEO_ANTICIPADO = Object.freeze({
    DAY_BLOCK_START: 6 * 3600, // 06:00:00
    DAY_ALLOW: 6 * 3600 + 45 * 60, // 06:45:00
    NIGHT_BLOCK_START: 18 * 3600, // 18:00:00
    NIGHT_ALLOW: 18 * 3600 + 45 * 60, // 18:45:00
  });

  const LIMA_DATETIME_FORMATTER = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const LIMA_DATE_FORMATTER = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  function partsToRecord(parts) {
    return parts.reduce((acc, part) => {
      if (part.type !== "literal") acc[part.type] = part.value;
      return acc;
    }, {});
  }

  function dateFromLimaParts(partsRecord) {
    const year = partsRecord.year ?? "1970";
    const month = partsRecord.month ?? "01";
    const day = partsRecord.day ?? "01";
    const hour = partsRecord.hour ?? "00";
    const minute = partsRecord.minute ?? "00";
    const second = partsRecord.second ?? "00";
    return new Date(
      `${year}-${month}-${day}T${hour}:${minute}:${second}-05:00`
    );
  }

  function fechaHoraLima(fechaISO, horaHHMM) {
    if (!fechaISO) return null;
    const hhmmss =
      !horaHHMM || horaHHMM.length === 0
        ? "00:00:00"
        : horaHHMM.length === 5
        ? `${horaHHMM}:00`
        : horaHHMM;
    return new Date(`${fechaISO}T${hhmmss}-05:00`);
  }
  function isoFechaLima(date) {
    const parts = partsToRecord(LIMA_DATE_FORMATTER.formatToParts(date));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  function fechaBaseParaRegistro(nowDateLima, horaHHMM) {
    const hhmm = (horaHHMM || "").slice(0, 5);
    if (hhmm.length < 5) return isoFechaLima(nowDateLima);

    const turno = turnoCodigoPorHora(hhmm);
    const base = new Date(nowDateLima.getTime());
    if (turno === "NOCHE" && hhmm < "07:00") {
      base.setDate(base.getDate() - 1);
    }
    return isoFechaLima(base);
  }
  function fechaCalendarioDesdeRegistro(fechaISO, horaHHMM, createdAt) {
    const hhmm = (horaHHMM || "").slice(0, 5);
    if (hhmm.length < 5) {
      if (createdAt) return isoFechaLima(new Date(createdAt));
      if (fechaISO) return fechaISO;
      return hoyISO_Lima();
    }

    const turno = turnoCodigoPorHora(hhmm);
    if (turno === "NOCHE" && hhmm < "07:00") {
      if (createdAt) return isoFechaLima(new Date(createdAt));
      if (fechaISO) {
        const base = fechaHoraLima(fechaISO, hhmm);
        if (base) {
          base.setDate(base.getDate() + 1);
          return isoFechaLima(base);
        }
      }
      const fallback = nowLima();
      fallback.setDate(fallback.getDate() + 1);
      return isoFechaLima(fallback);
    }

    if (fechaISO) return fechaISO;
    if (createdAt) return isoFechaLima(new Date(createdAt));
    return hoyISO_Lima();
  }
  function fechaHoraRealLima(fechaISO, horaHHMM, createdAt) {
    const base = fechaHoraLima(fechaISO, horaHHMM);
    if (!base) return null;

    const hhmm = (horaHHMM || "").slice(0, 5);
    if (hhmm.length < 5) return base;

    const turno = turnoCodigoPorHora(hhmm);
    if (turno === "NOCHE" && hhmm < "07:00") {
      if (createdAt) {
        const parts = partsToRecord(
          LIMA_DATETIME_FORMATTER.formatToParts(new Date(createdAt))
        );
        return dateFromLimaParts(parts);
      }
      const adjusted = new Date(base.getTime());
      adjusted.setDate(adjusted.getDate() + 1);
      return adjusted;
    }
    return base;
  }
  function evaluarVentanaMarcacion(horaHHMM) {
    const segundos = hmsToSecs(horaHHMM);
    const dentroBloqueDia =
      segundos >= BLOQUEO_ANTICIPADO.DAY_BLOCK_START &&
      segundos < BLOQUEO_ANTICIPADO.DAY_ALLOW;
    const dentroBloqueNoche =
      segundos >= BLOQUEO_ANTICIPADO.NIGHT_BLOCK_START &&
      segundos < BLOQUEO_ANTICIPADO.NIGHT_ALLOW;

    if (dentroBloqueDia) {
      return {
        allow: false,
        tipo: "DIA",
        message:
          "⚠️ La marcación para el turno día se habilita a las 06:45. Inténtalo nuevamente dentro del horario permitido.",
      };
    }
    if (dentroBloqueNoche) {
      return {
        allow: false,
        tipo: "NOCHE",
        message:
          "⚠️ La marcación para el turno noche se habilita a las 18:45. Inténtalo nuevamente dentro del horario permitido.",
      };
    }
    return { allow: true, tipo: null, message: "" };
  }
  function setActionsLoading(isLoading) {
    if (!actionsWrapper) return;
    if (isLoading) {
      actionsWrapper.dataset.loading = "1";
    } else {
      actionsWrapper.removeAttribute("data-loading");
    }
  }
  function mostrarAccion(accion) {
    if (accion === "salida") {
      btnIngreso?.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
    } else {
      btnIngreso?.classList.remove("hidden");
      btnSalida?.classList.add("hidden");
    }
  }

  mostrarAccion("ingreso");
  renderOperadorBadge(false);

  // 🕑 Reloj en tiempo real
  function nowLima() {
    const parts = partsToRecord(
      LIMA_DATETIME_FORMATTER.formatToParts(new Date())
    );
    return dateFromLimaParts(parts);
  }
  function hoyISO_Lima() {
    return isoFechaLima(nowLima());
  }
  function dowPE() {
    return nowLima().getDay(); // 0..6
  }
  const DIA_NOMBRE = [
    "Domingo",
    "Lunes",
    "Martes",
    "Miércoles",
    "Jueves",
    "Viernes",
    "Sábado",
  ];
  function actualizarReloj() {
    const now = nowLima();
    if (relojEl) {
      relojEl.textContent = now.toLocaleTimeString("es-PE", { hour12: false });
    }
  }
  setInterval(actualizarReloj, 1000);
  actualizarReloj();

  // Mostrar input "otro operador" según selección (modal salida anticipada)
  if (operadorSelect && nuevoOperadorInput) {
    operadorSelect.addEventListener("change", () => {
      const esOtro = operadorSelect.value === "Otro";
      nuevoOperadorInput.classList.toggle("hidden", !esOtro);
      if (!esOtro) {
        nuevoOperadorInput.value = "";
      }
    });
  }
  // Mostrar input "otro operador" en modal Operador Turno (antes del ingreso)
  if (operadorTurnoSelect && nuevoOperadorTurnoWrapper) {
    operadorTurnoSelect.addEventListener("change", () => {
      const esOtro = operadorTurnoSelect.value === "Otro";
      nuevoOperadorTurnoWrapper.classList.toggle("hidden", !esOtro);
      if (!esOtro && nuevoOperadorTurnoInput) {
        nuevoOperadorTurnoInput.value = "";
      }
    });
  }

  // =========================
  // 📚 Catálogos (cache local)
  // =========================
  let _locales = []; // [{id, codigo, nombre}]
  let _puestos = []; // [{id, local_id, nombre, activo}]
  let _turnosBase = []; // [{id, codigo, hora_inicio, hora_fin}]
  hydrateCatalogCache();

  async function cargarCatalogosBasicos() {
    try {
      const [
        { data: locales, error: e1 },
        { data: puestos, error: e2 },
        { data: turnos, error: e3 },
      ] = await Promise.all([
        supabase
          .from("locales")
          .select("id,codigo,nombre")
          .order("codigo", { ascending: true }),
        supabase
          .from("puestos_servicio")
          .select("id,local_id,nombre,activo")
          .order("nombre", { ascending: true }),
        supabase.from("turnos_base").select("id,codigo,hora_inicio,hora_fin"),
      ]);

      if (e1) throw e1;
      if (e2) throw e2;
      if (e3) throw e3;

      _locales = locales || [];
      _puestos = puestos || [];
      _turnosBase = turnos || [];

      console.log("📚 Catálogos cargados", { _locales, _puestos, _turnosBase });

      renderLocalesOptions();
    } catch (e) {
      console.error("❌ Error cargando catálogos:", e);
    }
  }

  function hydrateCatalogCache() {
    const cached = readJsonCache(CACHE_KEYS.catalogos);
    if (!cached) return false;
    if (Array.isArray(cached.locales)) _locales = cached.locales;
    if (Array.isArray(cached.puestos)) _puestos = cached.puestos;
    if (Array.isArray(cached.turnos)) _turnosBase = cached.turnos;
    catalogCacheTimestamp = cached.timestamp || 0;
    return isCacheEntryFresh(catalogCacheTimestamp, CACHE_TTLS.catalogos);
  }

  function hydrateOperadoresCache() {
    const cached = readJsonCache(CACHE_KEYS.operadores);
    if (!cached || !Array.isArray(cached.items) || !cached.items.length) return;
    operadoresCache = cached.items;
    operadoresCacheTimestamp = cached.timestamp || 0;
  }

  // Pinta los locales en el <select id="local"> (respeta lock)
  function renderLocalesOptions() {
    if (!localSelect) return;

    if (localSelect.dataset.locked === "1") return;

    localSelect.innerHTML = `<option value="" disabled selected>Selecciona un local</option>`;
    _locales.forEach((loc) => {
      const opt = document.createElement("option");
      opt.value = loc.codigo;
      opt.textContent = loc.codigo;
      localSelect.appendChild(opt);
    });

    if (!lockedByOpenAsistencia) {
      localSelect.disabled = false;
    }
  }

  if (_locales.length) {
    renderLocalesOptions();
  }
  cargarCatalogosBasicos();

  // 🔄 Utilidades: cargar operadores en un <select>
  function normalizarOperador(nombre) {
    return (nombre || "").trim();
  }

  function recordarOperador(nombre) {
    const normalizado = normalizarOperador(nombre);
    if (!normalizado || normalizado === "Otro") return;
    operadoresExtras.add(normalizado);
  }

  function ensureOperadoresFetch() {
    if (operadoresFetchPromise) return operadoresFetchPromise;
    operadoresFetchPromise = (async () => {
      try {
        const { data, error } = await supabase
          .from("operadores_cc")
          .select("nombre")
          .order("nombre", { ascending: true });
        if (error) throw error;

        const lista =
          Array.isArray(data) && data.length
            ? data
                .map((item) => normalizarOperador(item?.nombre))
                .filter(Boolean)
            : [];
        operadoresCache = lista;
        operadoresCacheTimestamp = Date.now();
        writeJsonCache(CACHE_KEYS.operadores, {
          timestamp: operadoresCacheTimestamp,
          items: lista,
        });
        return lista;
      } finally {
        operadoresFetchPromise = null;
      }
    })();
    return operadoresFetchPromise;
  }

  async function obtenerOperadores(forceRefresh = false) {
    const cacheHasData =
      Array.isArray(operadoresCache) && operadoresCache.length > 0;
    const cacheFresh =
      cacheHasData &&
      isCacheEntryFresh(operadoresCacheTimestamp, CACHE_TTLS.operadores);

    if (!forceRefresh && cacheFresh) {
      return [...operadoresCache];
    }

    if (!forceRefresh && cacheHasData) {
      ensureOperadoresFetch();
      return [...operadoresCache];
    }

    const resultado = await ensureOperadoresFetch();
    return [...resultado];
  }

  function ensureOptionValue(selectEl, value) {
    const normalizado = normalizarOperador(value);
    if (!selectEl || !normalizado || normalizado === "Otro") return;

    const options = Array.from(selectEl.options || []);
    const exists = options.some((opt) => opt.value === normalizado);
    if (exists) return;

    const option = document.createElement("option");
    option.value = normalizado;
    option.textContent = normalizado;

    const otroOption = options.find((opt) => opt.value === "Otro");
    if (otroOption) {
      selectEl.insertBefore(option, otroOption);
    } else {
      selectEl.appendChild(option);
    }
  }

  async function populateOperadores(selectEl, options = {}) {
    if (!selectEl) return;
    const { forceRefresh = false, selectedValue = null } = options || {};

    try {
      const base = await obtenerOperadores(forceRefresh);
      const merged = new Set([
        ...base,
        ...Array.from(operadoresExtras.values()),
      ]);
      if (selectedValue) {
        const normalizadoSel = normalizarOperador(selectedValue);
        if (normalizadoSel && normalizadoSel !== "Otro") {
          merged.add(normalizadoSel);
        }
      }

      const ordenados = Array.from(merged)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));

      selectEl.innerHTML =
        '<option value="" disabled selected>Selecciona un operador</option>';
      for (const nombre of ordenados) {
        const option = document.createElement("option");
        option.value = nombre;
        option.textContent = nombre;
        selectEl.appendChild(option);
      }

      const otro = document.createElement("option");
      otro.value = "Otro";
      otro.textContent = "Agregar otro operador";
      selectEl.appendChild(otro);

      if (selectedValue) {
        const normalizado = normalizarOperador(selectedValue);
        if (normalizado) {
          ensureOptionValue(selectEl, normalizado);
          selectEl.value = normalizado;
        }
      }
    } catch (err) {
      console.error("❌ Error cargando operadores:", err);
      showToast("❌ Error cargando operadores", "error");

      selectEl.innerHTML =
        '<option value="" disabled selected>Selecciona un operador</option>';

      const extrasOrdenados = Array.from(operadoresExtras.values())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));
      for (const nombre of extrasOrdenados) {
        const option = document.createElement("option");
        option.value = nombre;
        option.textContent = nombre;
        selectEl.appendChild(option);
      }

      const otro = document.createElement("option");
      otro.value = "Otro";
      otro.textContent = "Agregar otro operador";
      selectEl.appendChild(otro);

      if (selectedValue) {
        const normalizado = normalizarOperador(selectedValue);
        if (normalizado) {
          ensureOptionValue(selectEl, normalizado);
          selectEl.value = normalizado;
        }
      }
    }
  }

  populateOperadores(operadorSelect);
  populateOperadores(operadorTurnoSelect);

  // =========================
  // Helpers de tiempo / turno
  // =========================
  function turnoCodigoPorHora(hora) {
    if (!hora || hora.length < 5) return "DIA";
    const segundos = hmsToSecs(hora);
    if (
      segundos >= HORARIO_SEGUNDOS.NIGHT_OPEN ||
      segundos < HORARIO_SEGUNDOS.DAY_OPEN
    ) {
      return "NOCHE";
    }
    return "DIA";
  }

  function hmsToSecs(hhmmOrHHMMSS) {
    if (!hhmmOrHHMMSS || hhmmOrHHMMSS.length < 5) return 0;
    const [HH, MM, SS] = hhmmOrHHMMSS.split(":");
    const h = Number(HH) || 0;
    const m = Number(MM) || 0;
    const s = Number(SS || 0) || 0;
    return h * 3600 + m * 60 + s;
  }

  function addDaysISO(isoDate, delta) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + delta);
    const y2 = dt.getUTCFullYear();
    const m2 = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d2 = String(dt.getUTCDate()).padStart(2, "0");
    return `${y2}-${m2}-${d2}`;
  }

  /**
   * Clave de turno robusta (fronteras 07:00 / 19:00)
   * Regla:
   *  - >=19:00  → NOCHE del mismo día
   *  - 18:45–18:59 → NOCHE del mismo día
   *  - 07:00–18:44 → DIA  del mismo día
   *  - 06:45–06:59 → DIA  del mismo día
   *  - 00:00–06:44 → NOCHE del día anterior
   */
  function buildTurnoKey(fechaISO, horaHHMM) {
    const s = hmsToSecs(horaHHMM);

    if (s >= HORARIO_SEGUNDOS.NIGHT_CUT) return `NOCHE-${fechaISO}`;
    if (s >= HORARIO_SEGUNDOS.NIGHT_OPEN && s < HORARIO_SEGUNDOS.NIGHT_CUT) {
      return `NOCHE-${fechaISO}`;
    }
    if (s >= HORARIO_SEGUNDOS.DAY_CUT && s < HORARIO_SEGUNDOS.NIGHT_OPEN) {
      return `DIA-${fechaISO}`;
    }
    if (s >= HORARIO_SEGUNDOS.DAY_OPEN && s < HORARIO_SEGUNDOS.DAY_CUT) {
      return `DIA-${fechaISO}`;
    }
    const prev = addDaysISO(fechaISO, -1);
    return `NOCHE-${prev}`;
  }

  // NUEVO: parser + helpers para mostrar mensaje con DÍA/TURNO correcto
  function parseTurnoKey(key) {
    // Ej: "NOCHE-2025-09-28" -> ["NOCHE","2025","09","28"]
    const parts = key.split("-");
    const codigo = parts[0];
    const fecha = `${parts[1]}-${parts[2]}-${parts[3]}`;
    return { codigo, fecha };
  }
  function turnoInfoFor(hhmm) {
    const fecha = hoyISO_Lima();
    const key = buildTurnoKey(
      fecha,
      hhmm || nowLima().toTimeString().slice(0, 5)
    );
    return parseTurnoKey(key);
  }
  function turnoLabelByCodigo(codigo) {
    return codigo === "NOCHE" ? "Noche" : "Día";
  }
  function dowNameFromISO_Lima(isoDate) {
    // Anclamos a medianoche Lima (-05:00) y usamos getUTCDay() estable (Perú sin DST)
    const dt = new Date(`${isoDate}T00:00:00-05:00`);
    const idx = dt.getUTCDay(); // 0..6 correcto para la fecha Lima
    return DIA_NOMBRE[idx];
  }

  function currentTurnoKeyNow() {
    const now = nowLima();
    const fecha = isoFechaLima(now);
    const hora = now.toTimeString().slice(0, 5);
    return buildTurnoKey(fecha, hora);
  }

  // Resolver IDs de catálogo
  function getLocalIdByCodigo(codigo) {
    return _locales.find((l) => l.codigo === codigo)?.id || null;
  }
  function getPuestoIdByLocalNombre(localCodigo, puestoNombre) {
    const localId = getLocalIdByCodigo(localCodigo);
    if (!localId) return null;
    return (
      _puestos.find((p) => p.local_id === localId && p.nombre === puestoNombre)
        ?.id || null
    );
  }
  function getTurnoBaseId(codigo) {
    return _turnosBase.find((t) => t.codigo === codigo)?.id || null;
  }

  // Consultar REGLA vigente (puesto + dia_semana + turno)
  async function obtenerReglaHorario(
    localCodigo,
    puestoNombre,
    horaIngresoHHMM
  ) {
    try {
      const puestoId = getPuestoIdByLocalNombre(localCodigo, puestoNombre);
      if (!puestoId) {
        console.warn("⚠️ No se encontró puesto_servicio_id para", {
          localCodigo,
          puestoNombre,
        });
        return null;
      }
      const turnoCodigo = turnoCodigoPorHora(horaIngresoHHMM);
      const turnoId = getTurnoBaseId(turnoCodigo);
      if (!turnoId) {
        console.warn("⚠️ No se encontró turno_base_id para", turnoCodigo);
        return null;
      }
      const dia = dowPE();

      const { data, error } = await supabase
        .from("reglas_horario_puesto")
        .select("horas_programadas, requiere_sustento_anticipada")
        .eq("puesto_id", puestoId)
        .eq("turno_base_id", turnoId)
        .eq("dia_semana", dia)
        .maybeSingle();

      if (error) {
        console.error("❌ Error consultando regla_horario:", error);
        return null;
      }
      return data || null; // si no hay fila, NO está programado
    } catch (e) {
      console.error("❌ obtenerReglaHorario:", e);
      return null;
    }
  }

  // =============================
  // 🔽 Cargar puestos por LOCAL (dinámico + bloqueo solo por "mismo turno key")
  // =============================
  async function cargarPuestosPorLocal(localCodigo) {
    if (!puestoInput) return;

    if (!localCodigo) {
      puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
      puestoInput.disabled = true;
      return;
    }

    // Estado de carga
    puestoInput.disabled = true;
    puestoInput.innerHTML = `<option value="" disabled selected>Cargando puestos...</option>`;

    try {
      if (!Array.isArray(_locales) || _locales.length === 0) {
        const { data: locales } = await supabase
          .from("locales")
          .select("id,codigo");
        _locales = locales || [];
      }
      if (!Array.isArray(_puestos) || _puestos.length === 0) {
        const { data: puestos } = await supabase
          .from("puestos_servicio")
          .select("id,local_id,nombre,activo")
          .order("nombre", { ascending: true });
        _puestos = puestos || [];
      }

      const localId = _locales.find((l) => l.codigo === localCodigo)?.id;
      if (!localId) {
        puestoInput.innerHTML = `<option value="" disabled selected>No se encontró el local</option>`;
        return;
      }

      const { data: abiertos, error: errOpen } = await supabase
        .from("asistencias")
        .select("puesto, fecha_ingreso, hora_ingreso, created_at")
        .eq("local", localCodigo)
        .is("hora_salida", null);

      if (errOpen) throw errOpen;

      const turnoKeyActual = currentTurnoKeyNow();
      const ocupadasMismoTurno = new Set(
        (abiertos || [])
          .filter((a) => {
            const fecha = fechaCalendarioDesdeRegistro(
              a.fecha_ingreso,
              (a.hora_ingreso || "").slice(0, 5),
              a.created_at
            );
            const hora = (a.hora_ingreso || "").slice(0, 5);
            const key = buildTurnoKey(fecha, hora);
            return key === turnoKeyActual;
          })
          .map((a) => a.puesto)
      );

      const puestosLocal = _puestos.filter(
        (p) => p.local_id === localId && p.activo
      );

      puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un puesto</option>`;
      puestosLocal.forEach((p) => {
        const opt = document.createElement("option");
        const ocupado = ocupadasMismoTurno.has(p.nombre);
        opt.value = p.nombre;
        opt.textContent = ocupado ? `${p.nombre} (OCUPADO)` : p.nombre;
        if (ocupado) opt.disabled = true;
        puestoInput.appendChild(opt);
      });

      puestoInput.disabled = !!lockedByOpenAsistencia;

      if (
        puestosLocal.length > 0 &&
        puestosLocal.every((p) => ocupadasMismoTurno.has(p.nombre))
      ) {
        showToast(
          "No hay puestos libres en este local para este turno",
          "warning"
        );
      }
    } catch (e) {
      console.error("❌ Error cargando puestos:", e);
      puestoInput.innerHTML = `<option value="" disabled selected>Error al cargar puestos</option>`;
      puestoInput.disabled = true;
    }
  }

  // 🔁 Reacciona al cambio de local (si no está bloqueado)
  localSelect?.addEventListener("change", async () => {
    if (lockedByOpenAsistencia) return;
    overrideNoProgramado = false;
    ultimoChequeoPuesto = null;
    if (!operadorTurno) {
      openOperadorTurnoModal();
      return;
    }
    await cargarPuestosPorLocal(localSelect.value);
  });

  // 🧯 Si hay asistencia abierta, fijamos y bloqueamos local/puesto
  async function fijarLocalYPuestoDesdeAsistencia(asistencia) {
    if (!asistencia) return;

    lockedByOpenAsistencia = true;
    if (localSelect) {
      localSelect.dataset.locked = "1";
      localSelect.value = asistencia.local;
      localSelect.disabled = true;
    }
    await cargarPuestosPorLocal(asistencia.local);

    if (puestoInput) {
      puestoInput.dataset.locked = "1";
      puestoInput.value = asistencia.puesto || "";
      puestoInput.disabled = true;
    }

    if (asistencia.operador_control) {
      operadorTurno = normalizarOperador(asistencia.operador_control);
      if (operadorTurno) {
        recordarOperador(operadorTurno);
        ensureOptionValue(operadorSelect, operadorTurno);
      }
      renderOperadorBadge(true);
    } else {
      renderOperadorBadge(false);
    }
  }

  // 🔍 Verificar si ya hay ingreso ABIERTO (sin importar fecha)
  async function verificarIngreso() {
    console.log("🔎 Verificando ingreso abierto para:", usuario.id);
    setActionsLoading(true);

    try {
      const { data: asistencia, error } = await supabase
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .is("hora_salida", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error && error.code !== "PGRST116") {
        console.error("❌ Error verificando ingreso:", error);
        mostrarAccion("ingreso");
        return;
      }

      if (asistencia && asistencia.hora_ingreso && !asistencia.hora_salida) {
        const estadoPendiente =
          (asistencia.estado_ingreso || "").toString().toUpperCase() ===
          "PENDIENTE";
        if (estadoPendiente) {
          showToast(
            `⚠️ Tienes una marcación pendiente de salida en ${asistencia.local} - ${asistencia.puesto}. Marca salida antes de registrar un nuevo ingreso.`,
            "warning"
          );
        }
        mostrarAccion("salida");
        await fijarLocalYPuestoDesdeAsistencia(asistencia);
      } else {
        lockedByOpenAsistencia = false;
        if (localSelect) {
          localSelect.dataset.locked = "0";
          localSelect.disabled = false;
        }
        if (puestoInput) {
          puestoInput.dataset.locked = "0";
          puestoInput.disabled = true;
          puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
        }
        renderLocalesOptions?.();
        renderOperadorBadge(false);
        mostrarAccion("ingreso");
      }
    } catch (err) {
      console.error("❌ Falla inesperada verificando ingreso:", err);
      mostrarAccion("ingreso");
    } finally {
      setActionsLoading(false);
    }
  }
  verificarIngreso();

  // ⏰ Validar puntualidad según la regla FINAL (alineada a BBDD)
  function validarHorario(hora) {
    if (!hora || hora.length < 5) return "tardanza";
    const hhmm = hora.slice(0, 5);
    const segundos = hmsToSecs(hora);
    const turno = turnoCodigoPorHora(hhmm);

    let estado = "tardanza";
    if (
      turno === "DIA" &&
      segundos >= HORARIO_SEGUNDOS.DAY_OPEN &&
      segundos <= HORARIO_SEGUNDOS.DAY_CUT
    ) {
      estado = "puntual";
    }
    if (
      turno === "NOCHE" &&
      segundos >= HORARIO_SEGUNDOS.NIGHT_OPEN &&
      segundos <= HORARIO_SEGUNDOS.NIGHT_CUT
    ) {
      estado = "puntual";
    }

    console.debug(
      "[puntualidad] horaEvaluada=%s turno=%s segundos=%d estado=%s",
      hhmm,
      turno,
      segundos,
      estado
    );

    return estado;
  }

  // ======= NUEVO: chequeo de “puesto programado” =======
  function turnoLabelByHora(hhmm) {
    const codigo = turnoCodigoPorHora(hhmm);
    return codigo === "NOCHE" ? "Noche" : "Día";
  }

  function abrirModalPuestoNoProgramado(localCodigo, puestoNombre, hhmm) {
    if (!modalPuestoNP) return;

    // ✅ Usar el DÍA y la FECHA CLAVE del turno (no el día calendario actual)
    const info = turnoInfoFor(hhmm || nowLima().toTimeString().slice(0, 5));
    const diaCorrecto = dowNameFromISO_Lima(info.fecha);
    const turnoLbl = turnoLabelByCodigo(info.codigo);

    const msg =
      `Estás seleccionando el puesto <strong>${puestoNombre}</strong> en <strong>${localCodigo}</strong>, que no se cubre el <strong>${diaCorrecto}</strong> (Turno <strong>${turnoLbl}</strong>).<br/>` +
      `Por favor selecciona otro puesto.<br/>` +
      `<em>Si se trata de una activación por solicitud o incremento de operaciones, presiona “Confirmar”.</em>`;
    mpnpMensaje.innerHTML = msg;

    // (Colores y estilos quedan 100% en CSS)
    modalPuestoNP.classList.remove("hidden");
  }
  function cerrarModalPuestoNoProgramado() {
    modalPuestoNP?.classList.add("hidden");
  }

  // Listener botones del modal
  btnPuestoConfirmar?.addEventListener("click", () => {
    btnPuestoConfirmar.style.filter = "brightness(0.95)";
    setTimeout(() => (btnPuestoConfirmar.style.filter = ""), 140);

    overrideNoProgramado = true;
    cerrarModalPuestoNoProgramado();

    if (pendingIngresoTrasConfirmar) {
      pendingIngresoTrasConfirmar = false;
      realizarIngreso();
    }
  });
  btnPuestoReelegir?.addEventListener("click", () => {
    btnPuestoReelegir.style.filter = "brightness(0.95)";
    setTimeout(() => (btnPuestoReelegir.style.filter = ""), 140);

    cerrarModalPuestoNoProgramado();
    overrideNoProgramado = false;

    if (puestoInput && !puestoInput.disabled) {
      puestoInput.selectedIndex = 0;
    }
  });

  async function chequearPuestoProgramadoActual() {
    if (!localSelect?.value || !puestoInput?.value) return { programado: true };
    const hhmm = nowLima().toTimeString().slice(0, 5);
    const regla = await obtenerReglaHorario(
      localSelect.value,
      puestoInput.value,
      hhmm
    );
    const programado = !!regla;
    ultimoChequeoPuesto = {
      local: localSelect.value,
      puesto: puestoInput.value,
      hora: hhmm,
      programado,
    };
    return { programado, regla, hhmm };
  }

  // Validación inmediata al seleccionar PUESTO
  puestoInput?.addEventListener("change", async () => {
    if (lockedByOpenAsistencia) return;
    overrideNoProgramado = false;
    const { programado, hhmm } = await chequearPuestoProgramadoActual();
    if (!programado) {
      abrirModalPuestoNoProgramado(localSelect.value, puestoInput.value, hhmm);
    }
  });

  // 🟢 Registrar ingreso (con pre-chequeos)
  btnIngreso?.addEventListener("click", async () => {
    if (!localSelect?.value || !puestoInput?.value) {
      showToast("❌ Selecciona local y puesto", "warning");
      return;
    }
    if (!operadorTurno || !operadorTurno.trim()) {
      showToast(
        "❌ Selecciona el operador de turno del Centro de Control",
        "warning"
      );
      openOperadorTurnoModal();
      return;
    }

    // Si NO programado y no hay override, mostramos modal y pausamos
    const { programado, hhmm } = await chequearPuestoProgramadoActual();
    if (!programado && !overrideNoProgramado) {
      abrirModalPuestoNoProgramado(localSelect.value, puestoInput.value, hhmm);
      pendingIngresoTrasConfirmar = true;
      return;
    }

    realizarIngreso();
  });

  // Cuerpo real del ingreso (reutilizable tras confirmar modal)
  async function realizarIngreso() {
    btnIngreso.disabled = true;

    try {
      {
        const { data: yaAbierto, error: errUserOpen } = await supabase
          .from("asistencias")
          .select(
            "id, local, puesto, fecha_ingreso, hora_ingreso, estado_ingreso"
          )
          .eq("usuario_id", usuario.id)
          .is("hora_salida", null)
          .maybeSingle();

        if (!errUserOpen && yaAbierto) {
          const estadoPendiente =
            (yaAbierto.estado_ingreso || "").toString().toUpperCase() ===
            "PENDIENTE";
          showToast(
            `⚠️ Ya tienes un ingreso abierto en ${yaAbierto.local} - ${
              yaAbierto.puesto
            } desde ${yaAbierto.fecha_ingreso} ${yaAbierto.hora_ingreso}. ${
              estadoPendiente
                ? "Estado: Pendiente de salida. Marca la salida antes de registrar un nuevo ingreso."
                : "Marca salida antes de ingresar de nuevo."
            }`,
            "warning"
          );
          await fijarLocalYPuestoDesdeAsistencia(yaAbierto);
          btnIngreso.disabled = false;
          return;
        }
      }

      const now = nowLima();
      const hora_ingreso_full = now.toTimeString().split(" ")[0]; // HH:MM:SS
      const hora_ingreso_hhmm = hora_ingreso_full.slice(0, 5);
      const fecha_actual_lima = isoFechaLima(now);
      const fecha_ingreso = fechaBaseParaRegistro(now, hora_ingreso_hhmm);
      const ventana = evaluarVentanaMarcacion(hora_ingreso_hhmm);
      if (!ventana.allow) {
        console.warn(
          "[marcacion] Bloqueada por ventana anticipada",
          hora_ingreso_hhmm,
          ventana.tipo
        );
        showToast(ventana.message, "warning");
        btnIngreso.disabled = false;
        return;
      }

      {
        const { data: abiertos, error: errCheck } = await supabase
          .from("asistencias")
          .select("puesto, fecha_ingreso, hora_ingreso, created_at")
          .eq("local", localSelect.value)
          .is("hora_salida", null);

        if (errCheck && errCheck.code !== "PGRST116") {
          throw errCheck;
        }

        const keyActual = buildTurnoKey(fecha_actual_lima, hora_ingreso_hhmm);
        const ocupadoMismoTurno = (abiertos || []).some((a) => {
          const fecha = fechaCalendarioDesdeRegistro(
            a.fecha_ingreso,
            (a.hora_ingreso || "").slice(0, 5),
            a.created_at
          );
          const hora = (a.hora_ingreso || "").slice(0, 5);
          const key = buildTurnoKey(fecha, hora);
          return a.puesto === puestoInput.value && key === keyActual;
        });

        if (ocupadoMismoTurno) {
          showToast(
            "⚠️ Ese puesto ya está siendo cubierto en este turno.",
            "warning"
          );
          await cargarPuestosPorLocal(localSelect.value);
          btnIngreso.disabled = false;
          return;
        }
      }

      const { data: inserted, error } = await supabase
        .from("asistencias")
        .insert([
          {
            usuario_id: usuario.id,
            local: localSelect.value,
            puesto: puestoInput.value,
            fecha_ingreso,
            hora_ingreso: hora_ingreso_full, // HH:MM:SS
            operador_control: operadorTurno,
            observacion_entrada: observacionInput?.value || null,
          },
        ])
        .select("estado_ingreso")
        .single();

      if (
        error &&
        (error.code === "23505" ||
          (error.message || "").includes("duplicate key"))
      ) {
        showToast(
          "⚠️ Ese puesto fue tomado por otro agente hace instantes.",
          "warning"
        );
        await cargarPuestosPorLocal(localSelect.value);
        btnIngreso.disabled = false;
        return;
      }
      if (error) throw error;

      const estadoFinal =
        (inserted && inserted.estado_ingreso) ||
        validarHorario(hora_ingreso_full);

      if (estadoFinal === "puntual") {
        showToast(
          "✅ Marcación registrada, gracias por tu puntualidad",
          "success"
        );
      } else {
        showToast(
          "⚠️ Marcación registrada, usted está ingresando tarde",
          "warning"
        );
      }

      lockedByOpenAsistencia = true;
      localSelect.dataset.locked = "1";
      puestoInput.dataset.locked = "1";

      mostrarAccion("salida");
      if (localSelect) localSelect.disabled = true;
      if (puestoInput) puestoInput.disabled = true;
      if (observacionInput) observacionInput.value = "";

      renderOperadorBadge(true);
    } catch (err) {
      console.error("❌ Error al registrar ingreso:", err);
      showToast("❌ Error al registrar ingreso", "error");
    } finally {
      btnIngreso.disabled = false;
    }
  }

  // 🔴 Registrar salida (normal o anticipada)
  async function registrarSalida(anticipada = false) {
    console.log("🔴 Registrando salida, anticipada:", anticipada);

    try {
      const { data: asistencia, error: errSel } = await supabase
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .is("hora_salida", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (errSel) {
        console.error("❌ Error consultando asistencia:", errSel);
        showToast("❌ Error al consultar asistencia", "error");
        return;
      }

      if (!asistencia) {
        showToast("❌ No se encontró registro de ingreso abierto", "error");
        return;
      }

      const now = nowLima();
      const hora_salida = now.toTimeString().split(" ")[0].slice(0, 5);
      const fecha_salida = fechaBaseParaRegistro(now, hora_salida);

      const ingresoDate = fechaHoraRealLima(
        asistencia.fecha_ingreso,
        asistencia.hora_ingreso,
        asistencia.created_at
      );
      const horasTotales = ingresoDate ? (now - ingresoDate) / 1000 / 3600 : 0;

      if (anticipada) {
        if (!observacionSalidaInput?.value.trim()) {
          showToast("Debe ingresar una observación", "warning");
          return;
        }

        let operador = operadorSelect?.value || "";
        if (operador === "Otro") {
          operador = normalizarOperador(nuevoOperadorInput?.value);
          if (!operador) {
            showToast("Ingrese el nombre del operador", "error");
            return;
          }
        } else {
          operador = normalizarOperador(operador);
        }
        if (!operador) {
          showToast("Seleccione un operador", "warning");
          return;
        }
        recordarOperador(operador);
        ensureOptionValue(operadorSelect, operador);
        ensureOptionValue(operadorTurnoSelect, operador);

        const { error: errUpd } = await supabase
          .from("asistencias")
          .update({
            hora_salida,
            fecha_salida,
            horas_totales: horasTotales,
            observacion_salida: observacionSalidaInput.value,
            operador_control: operador, // autorizante
          })
          .eq("id", asistencia.id);

        if (errUpd) throw errUpd;

        showToast("✅ Salida anticipada registrada", "success");
        modal?.classList.add("hidden");
        if (observacionSalidaInput) observacionSalidaInput.value = "";
        if (nuevoOperadorInput) nuevoOperadorInput.value = "";
        if (operadorSelect) operadorSelect.selectedIndex = 0;
      } else {
        const { error: errUpd2 } = await supabase
          .from("asistencias")
          .update({
            hora_salida,
            fecha_salida,
            horas_totales: horasTotales,
          })
          .eq("id", asistencia.id);

        if (errUpd2) throw errUpd2;

        showToast("✅ Salida registrada correctamente", "success");
      }

      lockedByOpenAsistencia = false;
      if (localSelect) {
        localSelect.dataset.locked = "0";
        localSelect.disabled = false;
      }
      if (puestoInput) {
        puestoInput.dataset.locked = "0";
        puestoInput.disabled = true;
        puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
      }
      operadorTurno = null;
      renderOperadorBadge(false);

      mostrarAccion("ingreso");
    } catch (err) {
      console.error("❌ Error al registrar salida:", err);
      showToast("❌ Error al registrar salida", "error");
    }
  }

  // 👉 Botón salida: decidir sustento según REGLAS
  btnSalida?.addEventListener("click", async () => {
    console.log("🔴 Click en Salida");

    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .is("hora_salida", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("❌ Error consultando asistencia:", error);
      showToast("❌ Error consultando asistencia", "error");
      return;
    }
    if (!asistencia) {
      showToast("❌ No se encontró registro de ingreso abierto", "error");
      return;
    }

    const now = nowLima();
    const ingresoDate = fechaHoraRealLima(
      asistencia.fecha_ingreso,
      asistencia.hora_ingreso,
      asistencia.created_at
    );
    const horasTotales = ingresoDate ? (now - ingresoDate) / 1000 / 3600 : 0;

    let requiereSustento = true;
    let horasProgramadas = 12; // fallback por defecto
    try {
      const regla = await obtenerReglaHorario(
        asistencia.local,
        asistencia.puesto,
        asistencia.hora_ingreso?.slice(0, 5)
      );
      if (regla) {
        horasProgramadas = Number(regla.horas_programadas) || 12;
        requiereSustento = !!regla.requiere_sustento_anticipada;
      } else {
        console.warn(
          "⚠️ Sin regla encontrada: se aplica fallback 12h y requiere sustento"
        );
      }
    } catch (e) {
      console.warn("⚠️ No se pudo leer regla, se aplica fallback 12h:", e);
    }

    const cumplio = horasTotales >= horasProgramadas;

    if (cumplio || !requiereSustento) {
      registrarSalida(false);
    } else {
      await populateOperadores(operadorSelect, {
        selectedValue: operadorTurno,
      });
      if (operadorSelect) {
        if (operadorTurno) {
          const normalizado = normalizarOperador(operadorTurno);
          if (normalizado) {
            recordarOperador(normalizado);
            ensureOptionValue(operadorSelect, normalizado);
            operadorSelect.value = normalizado;
          }
        } else {
          operadorSelect.selectedIndex = 0;
        }
        const esOtro = operadorSelect.value === "Otro";
        if (nuevoOperadorInput) {
          nuevoOperadorInput.classList.toggle("hidden", !esOtro);
          if (!esOtro) {
            nuevoOperadorInput.value = "";
          }
        }
      }
      modal?.classList.remove("hidden");
    }
  });

  // 👉 Confirmar salida anticipada (con sustento)
  btnConfirmarSalida?.addEventListener("click", () => registrarSalida(true));

  // 👉 Cancelar modal salida
  btnCancelar?.addEventListener("click", () => modal?.classList.add("hidden"));

  /* =========================
     Modal Operador de Turno
  ========================= */
  function openOperadorTurnoModal() {
    if (lockedByOpenAsistencia) return;
    populateOperadores(operadorTurnoSelect, { selectedValue: operadorTurno });
    if (nuevoOperadorTurnoInput) nuevoOperadorTurnoInput.value = "";
    nuevoOperadorTurnoWrapper?.classList.add("hidden");
    modalOperadorTurno?.classList.remove("hidden");
  }
  function closeOperadorTurnoModal() {
    modalOperadorTurno?.classList.add("hidden");
  }

  btnOperadorTurnoCancelar?.addEventListener("click", () =>
    closeOperadorTurnoModal()
  );
  btnOperadorTurnoConfirmar?.addEventListener("click", () => {
    const sel = operadorTurnoSelect.value;
    if (!sel) {
      showToast("Selecciona un operador", "warning");
      return;
    }
    if (sel === "Otro") {
      const txt = normalizarOperador(nuevoOperadorTurnoInput?.value);
      if (!txt) {
        showToast("Ingresa el nombre del operador", "warning");
        return;
      }
      operadorTurno = txt;
    } else {
      operadorTurno = normalizarOperador(sel);
    }
    if (operadorTurno) {
      recordarOperador(operadorTurno);
      ensureOptionValue(operadorSelect, operadorTurno);
    }
    renderOperadorBadge(false);
    closeOperadorTurnoModal();

    if (localSelect?.value) {
      cargarPuestosPorLocal(localSelect.value);
    }
  });

  // readOnly = true cuando hay asistencia abierta (no se puede cambiar)
  function renderOperadorBadge(readOnly = false) {
    if (!operadorTurnoBadge) return;

    if (!operadorTurno) {
      if (readOnly) {
        operadorTurnoBadge.innerHTML = `<span class="pill">Operador: —</span>`;
        return;
      }
      operadorTurnoBadge.innerHTML = `
        <button
          id="btnElegirOperador"
          class="btn btn-operator"
          type="button"
          aria-label="Seleccionar Operador CCTV"
        >
          <span class="operator-text">Seleccionar Operador CCTV</span>
        </button>
      `;
      document
        .getElementById("btnElegirOperador")
        ?.addEventListener("click", () => openOperadorTurnoModal());
      return;
    }

    if (readOnly) {
      operadorTurnoBadge.innerHTML = `<span class="pill blue">Operador: ${operadorTurno}</span>`;
      return;
    }

    operadorTurnoBadge.innerHTML = `
      <button
        id="btnCambiarOperador"
        class="btn btn-operator operator-selected"
        type="button"
        aria-label="Cambiar Operador CCTV"
      >
        <span class="operator-text">Operador: ${operadorTurno}</span>
        <span class="icon-rotate" aria-hidden="true">↻</span>
      </button>
    `;
    document
      .getElementById("btnCambiarOperador")
      ?.addEventListener("click", () => openOperadorTurnoModal());
  }
});
// fin de dashboard-age.js

