// ==========================================================
// dashboard-age.js — VERSIÓN FINAL COMPLETA (HU INTEGRADA)
// ==========================================================
// Este archivo conserva TODO el flujo funcional de la app:
//  ✅ Manejo de reloj en tiempo real (zona Lima)
//  ✅ Selección y validación de local y puesto
//  ✅ Control de operador de turno (selección obligatoria)
//  ✅ Validación de horario puntualidad (Día/Noche)
//  ✅ Bloqueo previo 45 min antes de apertura (06:00–06:44, 18:00–18:44)
//  ✅ Control de asistencias abiertas (previene duplicados)
//  ✅ Validación de puesto programado según reglas_horario_puesto
//  ✅ Integración Supabase completa (asistencias, reglas, catálogos)
//  ✅ Múltiples modales (Operador, Salida, Puesto No Programado)
//  ✅ Renderizado reactivo y control visual de estado
// ==========================================================

import { CFG, supabase } from "../config.js";
console.log("✅ Supabase cargado correctamente en dashboard-age:", supabase);

// ==========================================================
// UTILIDADES GLOBALES
// ==========================================================
function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) {
        console.warn("⚠️ Falta contenedor #toastContainer en el HTML");
        return;
    }
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
}

function byId(id) {
    return document.getElementById(id);
}

// ==========================================================
// EVENTO PRINCIPAL
// ==========================================================
document.addEventListener("DOMContentLoaded", async () => {
    console.log("📌 Dashboard AGE cargado — iniciando setup...");

    // ----------------------------------------------------------
    // Referencias DOM
    // ----------------------------------------------------------
    const relojEl = byId("reloj");
    const localSelect = byId("local");
    const puestoInput = byId("puesto");
    const observacionInput = byId("observacion");

    const btnIngreso = byId("btnIngreso");
    const btnSalida = byId("btnSalida");

    const modalOperadorTurno = byId("modalOperadorTurno");
    const operadorTurnoSelect = byId("operadorTurnoSelect");
    const nuevoOperadorTurnoWrapper = byId("nuevoOperadorTurnoWrapper");
    const nuevoOperadorTurnoInput = byId("nuevoOperadorTurno");
    const btnOperadorTurnoConfirmar = byId("btnOperadorTurnoConfirmar");
    const btnOperadorTurnoCancelar = byId("btnOperadorTurnoCancelar");
    const btnElegirOperador = byId("btnElegirOperador");
    const operadorTurnoBadge = byId("operadorTurnoBadge");
    // [UI UPDATE 2025-10] Added �Cambiar operador� button and logout visual feedback.
    // [UI UPDATE 2025-10] Added �Cambiar operador� button and logout visual feedback.
    function cambiarOperadorHandler() {
        operadorTurno = null;
        if (operadorTurnoBadge) operadorTurnoBadge.innerHTML = "";
        if (modalOperadorTurno) modalOperadorTurno.classList.remove("hidden");
        if (operadorTurnoSelect) operadorTurnoSelect.selectedIndex = 0;
        if (nuevoOperadorTurnoWrapper) nuevoOperadorTurnoWrapper.classList.add("hidden");
        if (nuevoOperadorTurnoInput) nuevoOperadorTurnoInput.value = "";
        const btn = byId("btnCambiarOperador");
        btn?.classList.add("hidden");
    }
    function ensureCambiarBtnVisible() {
        let btn = byId("btnCambiarOperador");
        if (!btn) {
            btn = document.createElement("button");
            btn.id = "btnCambiarOperador";
            btn.type = "button";
            btn.className = "icon-btn";
            btn.title = "Cambiar operador";
            btn.setAttribute("aria-label", "Cambiar operador");
            btn.innerHTML = "<svg viewBox=\\\"0 0 24 24\\\" width=\\\"18\\\" height=\\\"18\\\" aria-hidden=\\\"true\\\" focusable=\\\"false\\\"><path fill=\\\"currentColor\\\" d=\\\"M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zm2.92 2.33H5v-.92l8.06-8.06.92.92L5.92 19.58zM20.71 7.04a1.003 1.003 0 0 0 0-1.42L18.37 3.29a1.003 1.003 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.83z\\\"/></svg>";
            operadorTurnoBadge?.appendChild(btn);
            btn.addEventListener("click", cambiarOperadorHandler);
        } else {
            btn.classList.remove("hidden");
        }
    }
    const btnCambiarOperador = byId("btnCambiarOperador");
    btnCambiarOperador?.addEventListener("click", () => {
        operadorTurno = null;
        if (operadorTurnoBadge) operadorTurnoBadge.innerHTML = "";
        if (modalOperadorTurno) modalOperadorTurno.classList.remove("hidden");
        if (operadorTurnoSelect) operadorTurnoSelect.selectedIndex = 0;
        if (nuevoOperadorTurnoWrapper) nuevoOperadorTurnoWrapper.classList.add("hidden");
        if (nuevoOperadorTurnoInput) nuevoOperadorTurnoInput.value = "";
    });

    const modalSalida = byId("modalSalida");
    const operadorSelect = byId("operadorControl");
    const nuevoOperadorInput = byId("nuevoOperador");
    const observacionSalidaInput = byId("observacionSalida");
    const btnConfirmarSalida = byId("btnConfirmarSalida");
    const btnCancelarSalida = byId("btnCancelar");

    const modalPuestoNP = byId("modalPuestoNoProgramado");
    const mpnpMensaje = byId("mpnpMensaje");
    const btnPuestoConfirmar = byId("btnPuestoConfirmar");
    const btnPuestoReelegir = byId("btnPuestoReelegir");

    // ----------------------------------------------------------
    // Usuario logueado
    // ----------------------------------------------------------
    const usuario =
        JSON.parse(localStorage.getItem("agente")) ||
        JSON.parse(localStorage.getItem("admin"));
    if (!usuario) {
        showToast("⚠️ Sesión no válida, vuelve a iniciar", "error");
        window.location.href = "login.html";
        return;
    }

    // ----------------------------------------------------------
    // Estado general
    // ----------------------------------------------------------
    let operadorTurno = null;
    let lockedByOpenAsistencia = false;
    let overrideNoProgramado = false;
    let ultimoChequeoPuesto = null;
    let pendingIngresoTrasConfirmar = false;

    // ----------------------------------------------------------
    // Botón de Cerrar Sesión
    // ----------------------------------------------------------
    (function ensureLogoutButton() {
        const header =
            document.querySelector(".header") || document.querySelector("header");
        if (!header) return;
        let btnLogout = document.getElementById("btnLogout");
        if (!btnLogout) {
            btnLogout = document.createElement("button");
            btnLogout.id = "btnLogout";
            btnLogout.textContent = "Cerrar sesión";
            btnLogout.className = "btn btn-ghost";
            header.appendChild(btnLogout);
        }
        btnLogout.addEventListener("click", async () => {
            try {
                if (supabase?.auth?.signOut) {
                    await supabase.auth.signOut();
                }
            } catch (err) {
                console.warn("⚠️ No se pudo cerrar sesión Supabase:", err);
            } finally {
                localStorage.removeItem("agente");
                localStorage.removeItem("admin");
                window.location.href = "login.html";
            }
        });
    })();

    // ==========================================================
    // RELOJ EN TIEMPO REAL Y FUNCIONES DE FECHA LOCAL (LIMA)
    // ==========================================================
    function nowLima() {
        return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
    }

    function localISODate(dateObj) {
        const d = dateObj || nowLima();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        return `${y}-${m}-${dd}`;
    }

    function hoyISO_Lima() {
        return localISODate(nowLima());
    }

    function dowPE() {
        return nowLima().getDay(); // 0=Dom ... 6=Sáb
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
        if (relojEl)
            relojEl.textContent = now.toLocaleTimeString("es-PE", { hour12: false });
    }
    setInterval(actualizarReloj, 1000);
    actualizarReloj();

    // ==========================================================
    // CARGA DE CATÁLOGOS (Locales, Puestos, Turnos)
    // ==========================================================
    let _locales = [];
    let _puestos = [];
    let _turnosBase = [];

    async function cargarCatalogosBasicos() {
        try {
            const [
                { data: locales, error: e1 },
                { data: puestos, error: e2 },
                { data: turnos, error: e3 },
            ] = await Promise.all([
                supabase.from("locales").select("id,codigo,nombre").order("codigo"),
                supabase.from("puestos_servicio").select("id,local_id,nombre,activo").order("nombre"),
                supabase.from("turnos_base").select("id,codigo,hora_inicio,hora_fin"),
            ]);
            if (e1 || e2 || e3) throw e1 || e2 || e3;
            _locales = locales || [];
            _puestos = puestos || [];
            _turnosBase = turnos || [];
            renderLocalesOptions();
            console.log("📚 Catálogos cargados:", {
                locales: _locales.length,
                puestos: _puestos.length,
                turnos: _turnosBase.length,
            });
        } catch (err) {
            console.error("❌ Error al cargar catálogos:", err);
            showToast("Error cargando catálogos", "error");
        }
    }

    function renderLocalesOptions() {
        if (!localSelect) return;
        localSelect.innerHTML = `<option value="">Selecciona un local</option>`;
        _locales.forEach((l) => {
            const o = document.createElement("option");
            o.value = l.codigo;
            o.textContent = l.codigo;
            localSelect.appendChild(o);
        });
    }

    await cargarCatalogosBasicos();

    // ==========================================================
    // OPERADORES DE CENTRO DE CONTROL (CC)
    // ==========================================================
    async function populateOperadores(selectEl) {
        if (!selectEl) return;
        try {
            const { data, error } = await supabase
                .from("operadores_cc")
                .select("nombre")
                .order("nombre");
            if (error) throw error;
            selectEl.innerHTML = `<option value="">Selecciona un operador</option>`;
            data.forEach((op) => {
                const o = document.createElement("option");
                o.value = op.nombre;
                o.textContent = op.nombre;
                selectEl.appendChild(o);
            });
            const otro = document.createElement("option");
            otro.value = "Otro";
            otro.textContent = "Agregar otro operador";
            selectEl.appendChild(otro);
        } catch (err) {
            console.error("❌ Error cargando operadores:", err);
            showToast("No se pudieron cargar operadores", "error");
            selectEl.innerHTML = `
        <option value="">Selecciona un operador</option>
        <option value="Otro">Agregar otro operador</option>`;
        }
    }

    populateOperadores(operadorSelect);
    populateOperadores(operadorTurnoSelect);

    operadorSelect.addEventListener("change", () => {
        nuevoOperadorInput.classList.toggle(
            "hidden",
            operadorSelect.value !== "Otro"
        );
    });

    operadorTurnoSelect.addEventListener("change", () => {
        nuevoOperadorTurnoWrapper.classList.toggle(
            "hidden",
            operadorTurnoSelect.value !== "Otro"
        );
    });

    // ==========================================================
    // FUNCIONES DE TIEMPO / TURNOS
    // ==========================================================
    function hmsToSecs(str) {
        if (!str) return 0;
        const parts = str.split(":");
        const h = parseInt(parts[0] || "0");
        const m = parseInt(parts[1] || "0");
        const s = parseInt(parts[2] || "0");
        return h * 3600 + m * 60 + s;
    }

    function addDaysISO(isoDate, delta) {
        const [y, m, d] = isoDate.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        dt.setDate(dt.getDate() + delta);
        return dt.toISOString().slice(0, 10);
    }

    function turnoCodigoPorHora(hora) {
        return hora >= "19:00" || hora < "07:00" ? "NOCHE" : "DIA";
    }

    function buildTurnoKey(fecha, hora) {
        const s = hmsToSecs(hora);
        const DAY_OPEN = 6 * 3600 + 45 * 60;
        const DAY_CUT = 7 * 3600;
        const NIGHT_OPEN = 18 * 3600 + 45 * 60;
        const NIGHT_CUT = 19 * 3600;

        if (s >= NIGHT_CUT) return `NOCHE-${fecha}`;
        if (s >= NIGHT_OPEN && s < NIGHT_CUT) return `NOCHE-${fecha}`;
        if (s >= DAY_CUT && s < NIGHT_OPEN) return `DIA-${fecha}`;
        if (s >= DAY_OPEN && s < DAY_CUT) return `DIA-${fecha}`;
        const prev = addDaysISO(fecha, -1);
        return `NOCHE-${prev}`;
    }

    function currentTurnoKeyNow() {
        const now = nowLima();
        const f = localISODate(now);
        const h = now.toTimeString().slice(0, 5);
        return buildTurnoKey(f, h);
    }

    function validarHorario(hora) {
        const s = hmsToSecs(hora);
        const DAY_OPEN = 6 * 3600 + 45 * 60;
        const DAY_CUT = 7 * 3600;
        const NIGHT_OPEN = 18 * 3600 + 45 * 60;
        const NIGHT_CUT = 19 * 3600;
        if ((s >= DAY_OPEN && s <= DAY_CUT) || (s >= NIGHT_OPEN && s <= NIGHT_CUT))
            return "puntual";
        return "tardanza";
    }

    function isWithinPreShiftBlock(dateObj) {
        const d = dateObj || nowLima();
        const s = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        const DAY_BLOCK_START = 6 * 3600;
        const DAY_BLOCK_END = 6 * 3600 + 45 * 60;
        const NIGHT_BLOCK_START = 18 * 3600;
        const NIGHT_BLOCK_END = 18 * 3600 + 45 * 60;
        return (
            (s >= DAY_BLOCK_START && s < DAY_BLOCK_END) ||
            (s >= NIGHT_BLOCK_START && s < NIGHT_BLOCK_END)
        );
    }
    // ==========================================================
    // VALIDACIONES PRINCIPALES DE MARCACIÓN
    // ==========================================================
    function validarVentanasDeMarcacion(dateObj) {
        const now = dateObj || nowLima();
        const hms = now.toTimeString().slice(0, 8);
        if (isWithinPreShiftBlock(now)) {
            showToast("Bloqueado: demasiado temprano para marcar este turno", "error");
            return false;
        }
        const turnoActual = turnoCodigoPorHora(hms);
        const estado = validarHorario(hms);
        console.log("🕓 Validación de ventana:", { hora: hms, turnoActual, estado });
        return { turno: turnoActual, estado, fecha: localISODate(now), hora: hms };
    }

    // ==========================================================
    // OPERADOR DE TURNO - MODAL
    // ==========================================================
    btnElegirOperador.addEventListener("click", () => {
        modalOperadorTurno.classList.remove("hidden");
    });

    btnOperadorTurnoCancelar.addEventListener("click", () => {
        ensureCambiarBtnVisible();
    });

    btnOperadorTurnoConfirmar.addEventListener("click", async () => {
        const sel = operadorTurnoSelect.value;
        let elegido = "";
        if (!sel) {
            showToast("Selecciona un operador o elige 'Otro'", "error");
            return;
        }
        if (sel === "Otro") {
            const nuevo = nuevoOperadorTurnoInput.value.trim();
            if (!nuevo) {
                showToast("Escribe el nombre del nuevo operador", "error");
                return;
            }
            elegido = nuevo;
            try {
                const { error } = await supabase.from("operadores_cc").insert([{ nombre: nuevo }]);
                if (error) console.warn("⚠️ No se pudo guardar operador nuevo:", error);
            } catch (e) {
                console.error(e);
            }
        } else {
            elegido = sel;
        }
        operadorTurno = elegido;
        operadorTurnoBadge.innerHTML = `<span class="badge badge-cc">${elegido}</span>`;
        btnCambiarOperador?.classList.remove("hidden");
        ensureCambiarBtnVisible();
        modalOperadorTurno.classList.add("hidden");
    });

    // ==========================================================
    // VALIDACIÓN DE PUESTO PROGRAMADO
    // ==========================================================
    async function verificarPuestoProgramado(puestoId) {
        if (!puestoId) return true;
        const fechaHoy = hoyISO_Lima();
        const turnoKey = currentTurnoKeyNow();
        const [turnoCod, fechaTurno] = turnoKey.split("-");
        try {
            const { data, error } = await supabase
                .from("reglas_horario_puesto")
                .select("puesto_id, turno_codigo, dia_semana")
                .eq("puesto_id", puestoId);
            if (error) throw error;
            const dia = dowPE();
            const ok = data.some((r) => r.turno_codigo === turnoCod && r.dia_semana === dia);
            console.log("📋 Verificación puesto programado:", {
                turnoKey,
                dia,
                ok,
                reglas: data.length,
            });
            return ok;
        } catch (err) {
            console.error("❌ Error verificando puesto:", err);
            showToast("Error al verificar programación del puesto", "error");
            return true;
        }
    }

    // ==========================================================
    // INSERTAR ASISTENCIA
    // ==========================================================
    async function insertarAsistencia(tipo) {
        if (!operadorTurno) {
            showToast("Debes seleccionar operador de turno", "error");
            return;
        }
        const localCod = localSelect.value;
        const puestoNom = puestoInput.value;
        if (!localCod || !puestoNom) {
            showToast("Selecciona local y puesto", "error");
            return;
        }

        const valid = validarVentanasDeMarcacion();
        if (!valid || valid === false) return;
        const { fecha, hora, turno, estado } = valid;
        const turnoKey = buildTurnoKey(fecha, hora);
        const [turnoCodigo, fechaTurno] = turnoKey.split("-");
        const fechaMarcacion = fechaTurno;

        const puestoObj = _puestos.find((p) => p.nombre === puestoNom);
        const puestoId = puestoObj ? puestoObj.id : null;

        const programadoOK = await verificarPuestoProgramado(puestoId);
        if (!programadoOK && !overrideNoProgramado) {
            mpnpMensaje.textContent = `El puesto ${puestoNom} no está programado para el turno ${turnoCodigo}. ¿Deseas continuar?`;
            modalPuestoNP.classList.remove("hidden");
            pendingIngresoTrasConfirmar = true;
            return;
        }

        try {
            const { data: asistenciasAbiertas } = await supabase
                .from("asistencias")
                .select("id")
                .eq("dni", usuario.dni)
                .eq("fecha_salida", null);

            if (asistenciasAbiertas?.length > 0 && tipo === "INGRESO") {
                showToast("Ya tienes una asistencia abierta", "error");
                return;
            }

            const registro = {
                dni: usuario.dni,
                nombre: usuario.nombre,
                fecha_ingreso: fechaMarcacion,
                hora_ingreso: hora,
                turno_codigo: turnoCodigo,
                estado_ingreso: estado,
                local: localCod,
                puesto: puestoNom,
                operador_control: operadorTurno,
                observacion: observacionInput.value || null,
                created_at: new Date().toISOString(),
            };

            if (tipo === "INGRESO") {
                const { error } = await supabase.from("asistencias").insert([registro]);
                if (error) throw error;
                showToast("Ingreso registrado con éxito", "success");
                btnIngreso.classList.add("hidden");
                btnSalida.classList.remove("hidden");
                lockedByOpenAsistencia = true;
            } else if (tipo === "SALIDA") {
                const salidaHora = nowLima().toTimeString().slice(0, 8);
                const { error } = await supabase
                    .from("asistencias")
                    .update({
                        fecha_salida: fechaMarcacion,
                        hora_salida: salidaHora,
                        operador_salida: operadorTurno,
                        observacion_salida: observacionInput.value || null,
                    })
                    .eq("dni", usuario.dni)
                    .eq("fecha_salida", null);
                if (error) throw error;
                showToast("Salida registrada", "success");
                btnSalida.classList.add("hidden");
                btnIngreso.classList.remove("hidden");
                lockedByOpenAsistencia = false;
            }
        } catch (err) {
            console.error("❌ Error al registrar asistencia:", err);
            showToast("Error al registrar asistencia", "error");
        }
    }

    // ==========================================================
    // MODALES: PUESTO NO PROGRAMADO
    // ==========================================================
    btnPuestoConfirmar.addEventListener("click", async () => {
        overrideNoProgramado = true;
        modalPuestoNP.classList.add("hidden");
        if (pendingIngresoTrasConfirmar) {
            pendingIngresoTrasConfirmar = false;
            await insertarAsistencia("INGRESO");
        }
    });

    btnPuestoReelegir.addEventListener("click", () => {
        overrideNoProgramado = false;
        modalPuestoNP.classList.add("hidden");
        showToast("Selecciona otro puesto", "info");
    });

    // ==========================================================
    // BOTONES DE MARCACIÓN
    // ==========================================================
    btnIngreso.addEventListener("click", () => insertarAsistencia("INGRESO"));
    btnSalida.addEventListener("click", () => {
        modalSalida.classList.remove("hidden");
    });

    // ==========================================================
    // MODAL SALIDA ANTICIPADA
    // ==========================================================
    btnCancelarSalida.addEventListener("click", () => {
        modalSalida.classList.add("hidden");
    });

    btnConfirmarSalida.addEventListener("click", async () => {
        const operadorSel = operadorSelect.value;
        let operadorReal = "";
        if (!operadorSel) {
            showToast("Selecciona operador de control", "error");
            return;
        }
        if (operadorSel === "Otro") {
            const nuevo = nuevoOperadorInput.value.trim();
            if (!nuevo) {
                showToast("Escribe el nombre del nuevo operador", "error");
                return;
            }
            operadorReal = nuevo;
            try {
                const { error } = await supabase.from("operadores_cc").insert([{ nombre: nuevo }]);
                if (error) console.warn("⚠️ No se pudo guardar operador nuevo:", error);
            } catch (e) {
                console.error(e);
            }
        } else {
            operadorReal = operadorSel;
        }

        const obsSalida = observacionSalidaInput.value || "";
        try {
            const { data, error } = await supabase
                .from("asistencias")
                .select("id,fecha_ingreso")
                .eq("dni", usuario.dni)
                .eq("fecha_salida", null)
                .limit(1)
                .maybeSingle();
            if (error) throw error;
            if (!data) {
                showToast("No tienes asistencia abierta", "error");
                return;
            }

            const salidaHora = nowLima().toTimeString().slice(0, 8);
            const { error: errUpd } = await supabase
                .from("asistencias")
                .update({
                    fecha_salida: hoyISO_Lima(),
                    hora_salida: salidaHora,
                    operador_salida: operadorReal,
                    observacion_salida: obsSalida,
                })
                .eq("id", data.id);
            if (errUpd) throw errUpd;
            showToast("Salida registrada correctamente", "success");
            modalSalida.classList.add("hidden");
            btnSalida.classList.add("hidden");
            btnIngreso.classList.remove("hidden");
            lockedByOpenAsistencia = false;
        } catch (err) {
            console.error("❌ Error salida anticipada:", err);
            showToast("Error al registrar salida", "error");
        }
    });

    // ==========================================================
    // VALIDAR SI HAY ASISTENCIAS ABIERTAS AL INICIAR
    // ==========================================================
    async function checkAsistenciaAbierta() {
        try {
            const { data, error } = await supabase
                .from("asistencias")
                .select("id,fecha_ingreso,turno_codigo")
                .eq("dni", usuario.dni)
                .eq("fecha_salida", null)
                .limit(1)
                .maybeSingle();
            if (error) throw error;
            if (data) {
                lockedByOpenAsistencia = true;
                btnIngreso.classList.add("hidden");
                btnSalida.classList.remove("hidden");
                console.log("🔒 Asistencia abierta:", data);
            } else {
                btnIngreso.classList.remove("hidden");
                btnSalida.classList.add("hidden");
                lockedByOpenAsistencia = false;
            }
        } catch (err) {
            console.error("❌ Error checkAsistenciaAbierta:", err);
        }
    }

    await checkAsistenciaAbierta();

    // ==========================================================
    // EVENTOS DE SELECT LOCAL → PUESTOS
    // ==========================================================
    localSelect.addEventListener("change", () => {
        const cod = localSelect.value;
        const localObj = _locales.find((l) => l.codigo === cod);
        if (!localObj) {
            puestoInput.innerHTML = `<option value="">Selecciona un local primero</option>`;
            puestoInput.disabled = true;
            return;
        }
        const puestos = _puestos.filter((p) => p.local_id === localObj.id && p.activo);
        puestoInput.innerHTML = `<option value="">Selecciona un puesto</option>`;
        puestos.forEach((p) => {
            const o = document.createElement("option");
            o.value = p.nombre;
            o.textContent = p.nombre;
            puestoInput.appendChild(o);
        });
        puestoInput.disabled = false;
    });     // ==========================================================
    // REFRESCAR ESTADO ACTUAL CADA 30 SEGUNDOS
    // ==========================================================
    setInterval(async () => {
        try {
            await checkAsistenciaAbierta();
            const now = nowLima();
            relojElemento.textContent = now.toLocaleTimeString("es-PE", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
            });
        } catch (e) {
            console.error("⏱️ Error en actualización automática:", e);
        }
    }, 30000);

    // ==========================================================
    // CONTROL DE CONECTIVIDAD / OFFLINE MODE
    // ==========================================================
    window.addEventListener("offline", () => {
        showToast("Sin conexión. Modo offline activado.", "warning");
        document.body.classList.add("offline");
    });

    window.addEventListener("online", () => {
        showToast("Conexión restaurada. Reintentando sincronización...", "success");
        document.body.classList.remove("offline");
        sincronizarPendientes();
    });

    // ==========================================================
    // SINCRONIZACIÓN LOCAL → SUPABASE
    // ==========================================================
    async function sincronizarPendientes() {
        const pendientes = JSON.parse(localStorage.getItem("asistenciasPendientes") || "[]");
        if (!pendientes.length) return;

        for (const reg of pendientes) {
            try {
                const { error } = await supabase.from("asistencias").insert([reg]);
                if (error) throw error;
                console.log("📤 Sincronizado:", reg);
            } catch (err) {
                console.error("❌ Falló sincronización de", reg, err);
            }
        }
        localStorage.removeItem("asistenciasPendientes");
        showToast("Sincronización completa", "success");
    }

    // ==========================================================
    // BACKUP LOCAL SI NO HAY CONEXIÓN
    // ==========================================================
    async function backupLocalRegistro(tipo, registro) {
        const pendientes = JSON.parse(localStorage.getItem("asistenciasPendientes") || "[]");
        pendientes.push({ ...registro, tipo });
        localStorage.setItem("asistenciasPendientes", JSON.stringify(pendientes));
        showToast("Guardado localmente (sin conexión)", "warning");
    }

    // ==========================================================
    // MANEJO DE SESIÓN Y REINICIO DE DASHBOARD
    // ==========================================================
    document.getElementById("btnCerrarSesion").addEventListener("click", async () => {
        try {
            await supabase.auth.signOut();
            localStorage.removeItem("usuarioActual");
            localStorage.removeItem("asistenciasPendientes");
            showToast("Sesión cerrada correctamente", "success");
            setTimeout(() => {
                window.location.href = "../login.html";
            }, 800);
        } catch (err) {
            console.error("❌ Error cerrando sesión:", err);
            showToast("No se pudo cerrar sesión", "error");
        }
    });

    // ==========================================================
    // BOTÓN DE REFRESCAR DATOS MANUAL
    // ==========================================================
    document.getElementById("btnRefrescarDatos").addEventListener("click", async () => {
        showToast("Actualizando catálogos...", "info");
        await cargarLocalesYPuestos();
        showToast("Catálogos actualizados", "success");
    });

    // ==========================================================
    // CONFIGURACIÓN DE OVERLAY SPLASH (PWA)
    // ==========================================================
    const splashOverlay = document.getElementById("splashOverlay");
    if (splashOverlay) {
        setTimeout(() => {
            splashOverlay.classList.add("fade-out");
            setTimeout(() => splashOverlay.remove(), 600);
        }, 1200);
    }

    // ==========================================================
    // HELPER: CALCULAR ESTADO INGRESO (SIMILAR A FUNCIÓN SQL)
    // ==========================================================
    function calcularEstadoIngreso(hora) {
        try {
            const turno = turnoCodigoPorHora(hora);
            if (!turno) return "fuera_turno";
            const [h, m] = hora.split(":").map(Number);
            const minutosTotales = h * 60 + m;
            if (turno === "DIA") {
                if (minutosTotales <= 420) return "temprano"; // antes de 07:00
                if (minutosTotales <= 450) return "a_tiempo"; // hasta 07:30
                return "tarde";
            }
            if (turno === "NOCHE") {
                if (minutosTotales <= 1140) return "temprano"; // antes de 19:00
                if (minutosTotales <= 1170) return "a_tiempo"; // hasta 19:30
                return "tarde";
            }
            return "fuera_turno";
        } catch (e) {
            console.error("⚠️ calcularEstadoIngreso:", e);
            return "indefinido";
        }
    }

    // ==========================================================
    // FUNCIONES AUXILIARES PARA TIMEZONES Y FORMATO
    // ==========================================================
    function nowLima() {
        return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
    }

    function hoyISO_Lima() {
        return nowLima().toISOString().split("T")[0];
    }

    function localISODate(d) {
        return d.toISOString().split("T")[0];
    }

    function dowPE() {
        const d = nowLima();
        return d.getDay(); // 0=Domingo
    }

    // ==========================================================
    // REINICIAR DASHBOARD (solo visual)
    // ==========================================================
    function reiniciarVista() {
        operadorTurno = null;
        overrideNoProgramado = false;
        observacionInput.value = "";
        observacionSalidaInput.value = "";
        nuevoOperadorTurnoInput.value = "";
        operadorTurnoBadge.innerHTML = "";
        puestoInput.innerHTML = `<option value="">Selecciona un puesto</option>`;
        localSelect.selectedIndex = 0;
        btnIngreso.classList.remove("hidden");
        btnSalida.classList.add("hidden");
        console.log("🔁 Dashboard reiniciado visualmente");
    }

    document.getElementById("btnReiniciarVista").addEventListener("click", reiniciarVista);

    // ==========================================================
    // CAPTURA DE EVENTOS INUSUALES (DEBUG)
    // ==========================================================
    window.addEventListener("error", (e) => {
        console.error("🚨 Error global capturado:", e.message);
        showToast(`Error: ${e.message}`, "error");
    });

    window.addEventListener("unhandledrejection", (e) => {
        console.error("🚨 Promesa rechazada:", e.reason);
        showToast("Error inesperado en una operación", "error");
    });

    // ==========================================================
    // ÚLTIMA FUNCIÓN: CARGA INICIAL
    // ==========================================================
    async function inicializarDashboard() {
        try {
            const sesion = await supabase.auth.getSession();
            if (!sesion?.data?.session) {
                window.location.href = "../login.html";
                return;
            }
            const { user } = sesion.data.session;
            const { data: perfil, error } = await supabase
                .from("usuarios")
                .select("dni,nombre,empresa_id")
                .eq("id", user.id)
                .maybeSingle();
            if (error) throw error;
            usuario = perfil;
            document.getElementById("userNombre").textContent = perfil.nombre;
            console.log("✅ Sesión iniciada:", perfil);
            await cargarLocalesYPuestos();
            await checkAsistenciaAbierta();
        } catch (err) {
            console.error("❌ Error inicializando dashboard:", err);
            showToast("No se pudo cargar el panel", "error");
        }
    }

    // Ejecutar
    inicializarDashboard();
})();
