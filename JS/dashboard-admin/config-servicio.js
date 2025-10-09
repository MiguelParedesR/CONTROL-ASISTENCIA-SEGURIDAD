// JS/dashboard-admin/config-servicio.js
import { supabase } from "../../config.js";

/** =======================
 * Utils (toasts, tabs, helpers)
 * ======================= */
function showToast(message, type = "info") {
  const c = document.getElementById("toastContainer");
  if (!c) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  c.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function setActiveTab(tabId) {
  document
    .querySelectorAll(".tab-btn")
    .forEach((b) => b.classList.remove("active"));
  document
    .querySelectorAll(".tab-panel")
    .forEach((p) => p.classList.remove("active"));
  document
    .querySelector(`.tab-btn[data-tab="${tabId}"]`)
    ?.classList.add("active");
  document.getElementById(tabId)?.classList.add("active");
}

function byId(id) {
  return document.getElementById(id);
}

const state = {
  locales: [],
  puestos: [],
  turnos: [],
  reglas: [],
  dotaciones: [],
  editPuestoId: null,
  editReglaId: null,
  editDotacionId: null,
};

/** =======================
 * Carga catálogos base
 * ======================= */
async function loadLocales() {
  const { data, error } = await supabase
    .from("locales")
    .select("id,codigo,nombre")
    .order("codigo");
  if (error) {
    console.error("loadLocales()", error);
    showToast(`Error cargando locales: ${error.message || ""}`, "error");
    return [];
  }
  state.locales = data || [];
  return state.locales;
}

async function loadPuestos(localId = null) {
  let q = supabase
    .from("puestos_servicio")
    .select("id,local_id,nombre,activo")
    .order("nombre");
  if (localId) q = q.eq("local_id", localId);
  const { data, error } = await q;
  if (error) {
    console.error("loadPuestos()", error);
    showToast(`Error cargando puestos: ${error.message || ""}`, "error");
    return [];
  }
  state.puestos = data || [];
  return state.puestos;
}

async function loadTurnos() {
  const { data, error } = await supabase
    .from("turnos_base")
    .select("id,codigo,hora_inicio,hora_fin")
    .order("codigo");
  if (error) {
    console.error("loadTurnos()", error);
    showToast(`Error cargando turnos: ${error.message || ""}`, "error");
    return [];
  }
  state.turnos = data || [];
  return state.turnos;
}

/** =======================
 * Render helpers
 * ======================= */
function fillSelectLocales(selectEl, withAllOption = true) {
  if (!selectEl) return;
  const opts = [];
  if (withAllOption) opts.push(`<option value="">Todos</option>`);
  if (!state.locales.length) {
    opts.push(`<option value="">(sin locales)</option>`);
  } else {
    for (const l of state.locales) {
      opts.push(`<option value="${l.id}">${l.codigo}</option>`);
    }
  }
  selectEl.innerHTML = opts.join("");
}

function fillSelectPuestos(selectEl, localId, withAllOption = true) {
  if (!selectEl) return;
  const filtered = localId
    ? state.puestos.filter((p) => p.local_id === localId)
    : state.puestos;
  const opts = [];
  if (withAllOption) opts.push(`<option value="">Todos</option>`);
  if (!filtered.length) {
    opts.push(`<option value="">(sin puestos)</option>`);
  } else {
    for (const p of filtered) {
      opts.push(`<option value="${p.id}">${p.nombre}</option>`);
    }
  }
  selectEl.innerHTML = opts.join("");
}

function fillSelectTurnos(selectEl, withAllOption = false) {
  if (!selectEl) return;
  const opts = [];
  if (withAllOption) opts.push(`<option value="">Todos</option>`);
  if (!state.turnos.length) {
    opts.push(`<option value="">(sin turnos)</option>`);
  } else {
    for (const t of state.turnos) {
      opts.push(`<option value="${t.id}">${t.codigo}</option>`);
    }
  }
  selectEl.innerHTML = opts.join("");
}

function localName(local_id) {
  const l = state.locales.find((x) => x.id === local_id);
  return l ? l.codigo : "N/A";
}
function puestoName(puesto_id) {
  const p = state.puestos.find((x) => x.id === puesto_id);
  return p ? p.nombre : "N/A";
}
function turnoName(turno_id) {
  const t = state.turnos.find((x) => x.id === turno_id);
  return t ? t.codigo : "N/A";
}
function diaSemanaLabel(n) {
  return ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"][Number(n) || 0];
}

/** =======================
 * PUERTOS: Listar / Crear / Editar / Eliminar
 * ======================= */
async function renderPuestos() {
  const localId = byId("filtroLocalPuestos").value || null;
  await loadPuestos(localId || undefined);
  const tbody = byId("tbodyPuestos");
  if (!tbody) return;

  if (!state.puestos.length) {
    tbody.innerHTML = `<tr><td colspan="4">Sin registros</td></tr>`;
    return;
  }
  tbody.innerHTML = state.puestos
    .map(
      (p) => `
    <tr>
      <td>${localName(p.local_id)}</td>
      <td>${p.nombre}</td>
      <td>${
        p.activo
          ? '<span class="badge ok">Sí</span>'
          : '<span class="badge off">No</span>'
      }</td>
      <td>
        <button class="btn" data-action="edit" data-id="${p.id}">Editar</button>
        <button class="btn" data-action="del" data-id="${
          p.id
        }">Eliminar</button>
      </td>
    </tr>
  `
    )
    .join("");

  // Actions
  tbody.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-id");
      const action = btn.getAttribute("data-action");
      if (action === "edit") openModalPuesto(id);
      if (action === "del") deletePuesto(id);
    });
  });
}

function openModalPuesto(id = null) {
  state.editPuestoId = id;
  byId("tituloModalPuesto").textContent = id ? "Editar Puesto" : "Nuevo Puesto";

  // Fill selects
  fillSelectLocales(byId("mp_local"), false);

  if (id) {
    const p = state.puestos.find((x) => x.id === id);
    if (!p) return;
    byId("mp_local").value = p.local_id;
    byId("mp_nombre").value = p.nombre;
    byId("mp_activo").value = String(Boolean(p.activo));
  } else {
    byId("mp_local").selectedIndex = 0;
    byId("mp_nombre").value = "";
    byId("mp_activo").value = "true";
  }
  byId("modalPuesto").classList.remove("hidden");
}

async function savePuesto() {
  const local_id = byId("mp_local").value;
  const nombre = byId("mp_nombre").value?.trim();
  const activo = byId("mp_activo").value === "true";

  if (!local_id || !nombre) {
    showToast("Completa Local y Nombre", "warning");
    return;
  }

  if (state.editPuestoId) {
    const { error } = await supabase
      .from("puestos_servicio")
      .update({ local_id, nombre, activo })
      .eq("id", state.editPuestoId);
    if (error) {
      console.error(error);
      showToast(`Error actualizando puesto: ${error.message || ""}`, "error");
      return;
    }
    showToast("Puesto actualizado", "success");
  } else {
    const { error } = await supabase
      .from("puestos_servicio")
      .insert([{ local_id, nombre, activo }]);
    if (error) {
      console.error(error);
      showToast(`Error creando puesto: ${error.message || ""}`, "error");
      return;
    }
    showToast("Puesto creado", "success");
  }

  byId("modalPuesto").classList.add("hidden");
  await renderPuestos();
  // refrescar combos dependientes en otras tabs
  await loadPuestos();
  refreshReglasFilters();
  refreshDotacionFilters();
}

async function deletePuesto(id) {
  if (
    !confirm(
      "¿Eliminar este puesto? (también eliminará reglas/dotaciones vinculadas)"
    )
  )
    return;
  const { error } = await supabase
    .from("puestos_servicio")
    .delete()
    .eq("id", id);
  if (error) {
    console.error(error);
    showToast(`No se pudo eliminar: ${error.message || ""}`, "error");
    return;
  }
  showToast("Puesto eliminado", "success");
  await renderPuestos();
}

/** =======================
 * REGLAS: Listar / Crear / Editar / Eliminar
 * ======================= */
async function renderReglas() {
  let q = supabase
    .from("reglas_horario_puesto")
    .select(
      "id,puesto_id,dia_semana,turno_base_id,horas_programadas,requiere_sustento_anticipada"
    );

  const localId = byId("filtroLocalReglas").value || "";
  const puestoId = byId("filtroPuestoReglas").value || "";

  if (puestoId) {
    q = q.eq("puesto_id", puestoId);
  } else if (localId) {
    const puestosFiltrados = state.puestos
      .filter((p) => p.local_id === localId)
      .map((p) => p.id);
    if (puestosFiltrados.length) q = q.in("puesto_id", puestosFiltrados);
    else {
      // No hay puestos para ese local → lista vacía
      const tbody = byId("tbodyReglas");
      tbody.innerHTML = `<tr><td colspan="7">Sin registros</td></tr>`;
      return;
    }
  }

  const { data, error } = await q;
  if (error) {
    console.error(error);
    showToast(`Error cargando reglas: ${error.message || ""}`, "error");
    return;
  }
  state.reglas = data || [];

  const tbody = byId("tbodyReglas");
  if (!state.reglas.length) {
    tbody.innerHTML = `<tr><td colspan="7">Sin registros</td></tr>`;
    return;
  }

  tbody.innerHTML = state.reglas
    .map((r) => {
      const p = state.puestos.find((px) => px.id === r.puesto_id);
      return `
    <tr>
      <td>${localName(p?.local_id)}</td>
      <td>${puestoName(r.puesto_id)}</td>
      <td>${diaSemanaLabel(r.dia_semana)}</td>
      <td>${turnoName(r.turno_base_id)}</td>
      <td>${Number(r.horas_programadas).toFixed(2)}</td>
      <td>${r.requiere_sustento_anticipada ? "Sí" : "No"}</td>
      <td>
        <button class="btn" data-action="edit" data-id="${r.id}">Editar</button>
        <button class="btn" data-action="del" data-id="${
          r.id
        }">Eliminar</button>
      </td>
    </tr>`;
    })
    .join("");

  tbody.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-id");
      const action = btn.getAttribute("data-action");
      if (action === "edit") openModalRegla(id);
      if (action === "del") deleteRegla(id);
    });
  });
}

function refreshReglasFilters() {
  fillSelectLocales(byId("filtroLocalReglas"), true);
  const loc = byId("filtroLocalReglas").value || "";
  fillSelectPuestos(byId("filtroPuestoReglas"), loc || null, true);
}

function openModalRegla(id = null) {
  state.editReglaId = id;
  byId("tituloModalRegla").textContent = id ? "Editar Regla" : "Nueva Regla";

  // Fill combos
  fillSelectLocales(byId("mr_local"), false);
  const locDefault = byId("mr_local").value;
  fillSelectPuestos(byId("mr_puesto"), locDefault, false);
  fillSelectTurnos(byId("mr_turno"));

  if (id) {
    const r = state.reglas.find((x) => x.id === id);
    if (!r) return;
    const p = state.puestos.find((x) => x.id === r.puesto_id);
    byId("mr_local").value = p?.local_id || "";
    fillSelectPuestos(byId("mr_puesto"), p?.local_id || "", false);
    byId("mr_puesto").value = r.puesto_id;
    byId("mr_dia").value = String(r.dia_semana);
    byId("mr_turno").value = r.turno_base_id;
    byId("mr_horas").value = Number(r.horas_programadas);
    byId("mr_sustento").value = String(Boolean(r.requiere_sustento_anticipada));
  } else {
    byId("mr_dia").value = "1";
    byId("mr_horas").value = "12";
    byId("mr_sustento").value = "true";
  }
  byId("modalRegla").classList.remove("hidden");
}

async function saveRegla() {
  const local_id = byId("mr_local").value;
  const puesto_id = byId("mr_puesto").value;
  const dia_semana = Number(byId("mr_dia").value);
  const turno_base_id = byId("mr_turno").value;
  const horas_programadas = Number(byId("mr_horas").value);
  const requiere_sustento_anticipada = byId("mr_sustento").value === "true";

  if (!local_id || !puesto_id || !turno_base_id || Number.isNaN(dia_semana)) {
    showToast("Completa todos los campos", "warning");
    return;
  }
  if (!(horas_programadas > 0)) {
    showToast("Horas programadas debe ser > 0", "warning");
    return;
  }

  if (state.editReglaId) {
    const { error } = await supabase
      .from("reglas_horario_puesto")
      .update({
        puesto_id,
        dia_semana,
        turno_base_id,
        horas_programadas,
        requiere_sustento_anticipada,
      })
      .eq("id", state.editReglaId);
    if (error) {
      console.error(error);
      showToast(`Error actualizando regla: ${error.message || ""}`, "error");
      return;
    }
    showToast("Regla actualizada", "success");
  } else {
    const { error } = await supabase
      .from("reglas_horario_puesto")
      .insert([
        {
          puesto_id,
          dia_semana,
          turno_base_id,
          horas_programadas,
          requiere_sustento_anticipada,
        },
      ]);
    if (error) {
      console.error(error);
      showToast(`Error creando regla: ${error.message || ""}`, "error");
      return;
    }
    showToast("Regla creada", "success");
  }

  byId("modalRegla").classList.add("hidden");
  await renderReglas();
}

async function deleteRegla(id) {
  if (!confirm("¿Eliminar esta regla?")) return;
  const { error } = await supabase
    .from("reglas_horario_puesto")
    .delete()
    .eq("id", id);
  if (error) {
    console.error(error);
    showToast(`No se pudo eliminar: ${error.message || ""}`, "error");
    return;
  }
  showToast("Regla eliminada", "success");
  await renderReglas();
}

/** =======================
 * DOTACIÓN: Listar / Crear / Editar / Eliminar
 * ======================= */
async function renderDotacion() {
  // 👇 OJO: usamos cantidad_agentes (nombre real en DB)
  let q = supabase
    .from("dotaciones_turno")
    .select("id,puesto_id,turno_base_id,cantidad_agentes");
  const localId = byId("filtroLocalDotacion").value || "";
  const puestoId = byId("filtroPuestoDotacion").value || "";

  if (puestoId) {
    q = q.eq("puesto_id", puestoId);
  } else if (localId) {
    const puestosFiltrados = state.puestos
      .filter((p) => p.local_id === localId)
      .map((p) => p.id);
    if (puestosFiltrados.length) q = q.in("puesto_id", puestosFiltrados);
    else {
      const tbody = byId("tbodyDotacion");
      tbody.innerHTML = `<tr><td colspan="5">Sin registros</td></tr>`;
      return;
    }
  }

  const { data, error } = await q;
  if (error) {
    console.error("renderDotacion()", error);
    showToast(`Error cargando dotación: ${error.message || ""}`, "error");
    const tbody = byId("tbodyDotacion");
    if (tbody)
      tbody.innerHTML = `<tr><td colspan="5">Error cargando dotación</td></tr>`;
    return;
  }
  state.dotaciones = data || [];

  const tbody = byId("tbodyDotacion");
  if (!state.dotaciones.length) {
    tbody.innerHTML = `<tr><td colspan="5">Sin registros</td></tr>`;
    return;
  }

  tbody.innerHTML = state.dotaciones
    .map((d) => {
      const p = state.puestos.find((px) => px.id === d.puesto_id);
      return `
    <tr>
      <td>${localName(p?.local_id)}</td>
      <td>${puestoName(d.puesto_id)}</td>
      <td>${turnoName(d.turno_base_id)}</td>
      <td>${d.cantidad_agentes}</td>
      <td>
        <button class="btn" data-action="edit" data-id="${d.id}">Editar</button>
        <button class="btn" data-action="del" data-id="${
          d.id
        }">Eliminar</button>
      </td>
    </tr>`;
    })
    .join("");

  tbody.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-id");
      const action = btn.getAttribute("data-action");
      if (action === "edit") openModalDotacion(id);
      if (action === "del") deleteDotacion(id); // ✅ ahora sí existe
    });
  });
}

function refreshDotacionFilters() {
  fillSelectLocales(byId("filtroLocalDotacion"), true);
  const loc = byId("filtroLocalDotacion").value || "";
  fillSelectPuestos(byId("filtroPuestoDotacion"), loc || null, true);
}

function openModalDotacion(id = null) {
  state.editDotacionId = id;
  byId("tituloModalDotacion").textContent = id
    ? "Editar Dotación"
    : "Nueva Dotación";

  fillSelectLocales(byId("md_local"), false);
  const locDefault = byId("md_local").value;
  fillSelectPuestos(byId("md_puesto"), locDefault, false);
  fillSelectTurnos(byId("md_turno"));

  if (id) {
    const d = state.dotaciones.find((x) => x.id === id);
    if (!d) return;
    const p = state.puestos.find((x) => x.id === d.puesto_id);
    byId("md_local").value = p?.local_id || "";
    fillSelectPuestos(byId("md_puesto"), p?.local_id || "", false);
    byId("md_puesto").value = d.puesto_id;
    byId("md_turno").value = d.turno_base_id;
    byId("md_cantidad").value = d.cantidad_agentes; // ✅
  } else {
    byId("md_cantidad").value = "1";
  }
  byId("modalDotacion").classList.remove("hidden");
}

async function saveDotacion() {
  const local_id = byId("md_local").value;
  const puesto_id = byId("md_puesto").value;
  const turno_base_id = byId("md_turno").value;
  const cantidad_agentes = Number(byId("md_cantidad").value); // ✅ usar nombre real de la columna

  if (!local_id || !puesto_id || !turno_base_id) {
    showToast("Completa Local, Puesto y Turno", "warning");
    return;
  }
  if (!(cantidad_agentes >= 0)) {
    showToast("Cantidad inválida", "warning");
    return;
  }

  if (state.editDotacionId) {
    const { error } = await supabase
      .from("dotaciones_turno")
      .update({ puesto_id, turno_base_id, cantidad_agentes }) // ✅
      .eq("id", state.editDotacionId);
    if (error) {
      console.error(error);
      showToast(`Error actualizando dotación: ${error.message || ""}`, "error");
      return;
    }
    showToast("Dotación actualizada", "success");
  } else {
    const { error } = await supabase
      .from("dotaciones_turno")
      .insert([{ puesto_id, turno_base_id, cantidad_agentes }]); // ✅
    if (error) {
      console.error(error);
      showToast(`Error creando dotación: ${error.message || ""}`, "error");
      return;
    }
    showToast("Dotación creada", "success");
  }

  byId("modalDotacion").classList.add("hidden");
  await renderDotacion();
}

// ✅ Faltaba esta función
async function deleteDotacion(id) {
  if (!confirm("¿Eliminar esta dotación?")) return;
  const { error } = await supabase
    .from("dotaciones_turno")
    .delete()
    .eq("id", id);
  if (error) {
    console.error(error);
    showToast(`No se pudo eliminar: ${error.message || ""}`, "error");
    return;
  }
  showToast("Dotación eliminada", "success");
  await renderDotacion();
}

/** =======================
 * Handlers comunes
 * ======================= */
function wireTabButtons() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setActiveTab(btn.dataset.tab);
    });
  });
}

function wireModals() {
  // Puestos
  byId("btnNuevoPuesto").addEventListener("click", () => openModalPuesto(null));
  byId("mp_cancelar").addEventListener("click", () =>
    byId("modalPuesto").classList.add("hidden")
  );
  byId("mp_guardar").addEventListener("click", savePuesto);

  // Reglas
  byId("btnNuevaRegla").addEventListener("click", () => openModalRegla(null));
  byId("mr_cancelar").addEventListener("click", () =>
    byId("modalRegla").classList.add("hidden")
  );
  byId("mr_guardar").addEventListener("click", saveRegla);

  // Dotación
  byId("btnNuevaDotacion").addEventListener("click", () =>
    openModalDotacion(null)
  );
  byId("md_cancelar").addEventListener("click", () =>
    byId("modalDotacion").classList.add("hidden")
  );
  byId("md_guardar").addEventListener("click", saveDotacion);

  // Selects dependientes (Reglas, Dotación)
  byId("mr_local").addEventListener("change", () => {
    fillSelectPuestos(byId("mr_puesto"), byId("mr_local").value, false);
  });
  byId("md_local").addEventListener("change", () => {
    fillSelectPuestos(byId("md_puesto"), byId("md_local").value, false);
  });
  byId("filtroLocalReglas").addEventListener("change", async () => {
    fillSelectPuestos(
      byId("filtroPuestoReglas"),
      byId("filtroLocalReglas").value,
      true
    );
    await renderReglas();
  });
  byId("filtroLocalDotacion").addEventListener("change", async () => {
    fillSelectPuestos(
      byId("filtroPuestoDotacion"),
      byId("filtroLocalDotacion").value,
      true
    );
    await renderDotacion();
  });
}

/** =======================
 * Refresh buttons per tab
 * ======================= */
function wireRefreshers() {
  byId("btnRefrescarPuestos").addEventListener("click", renderPuestos);
  byId("btnRefrescarReglas").addEventListener("click", renderReglas);
  byId("btnRefrescarDotacion").addEventListener("click", renderDotacion);
}

/** =======================
 * Init
 * ======================= */
document.addEventListener("DOMContentLoaded", async () => {
  wireTabButtons();
  wireModals();
  wireRefreshers();

  // Cargar catálogos base (primero LOCALES, luego PUESTOS, luego TURNOS)
  await loadLocales();
  fillSelectLocales(byId("filtroLocalPuestos"), true);
  fillSelectLocales(byId("filtroLocalReglas"), true);
  fillSelectLocales(byId("filtroLocalDotacion"), true);
  fillSelectLocales(byId("mp_local"), false);
  fillSelectLocales(byId("mr_local"), false);
  fillSelectLocales(byId("md_local"), false);

  await loadPuestos();
  fillSelectPuestos(
    byId("filtroPuestoReglas"),
    byId("filtroLocalReglas").value || null,
    true
  );
  fillSelectPuestos(
    byId("filtroPuestoDotacion"),
    byId("filtroLocalDotacion").value || null,
    true
  );
  fillSelectPuestos(byId("mr_puesto"), byId("mr_local").value || null, false);
  fillSelectPuestos(byId("md_puesto"), byId("md_local").value || null, false);

  await loadTurnos();
  fillSelectTurnos(byId("mr_turno"));
  fillSelectTurnos(byId("md_turno"));

  // Render inicial por tab
  await renderPuestos();
  await renderReglas();
  await renderDotacion();
});
// final config-servicio.js
