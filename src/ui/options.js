import {
  GROUP_TIMER_PRESETS,
  clampWaitSeconds,
  parseGroupTimerMinutes
} from "../lib/challenge.js";
import { validatePinFormat } from "../lib/crypto.js";
import { isDomainTemporarilyUnlocked, isGroupActive } from "../lib/rules.js";

const params = new URLSearchParams(window.location.search);

const protectionBadge = document.getElementById("protection-badge");
const feedbackBanner = document.getElementById("feedback-banner");
const sessionUnlockedBanner = document.getElementById("session-unlocked-banner");
const sessionUnlockedText = document.getElementById("session-unlocked-text");
const sessionLockedBanner = document.getElementById("session-locked-banner");
const unlockSettingsBtn = document.getElementById("unlock-settings-btn");

const pinStatusBadge = document.getElementById("pin-status-badge");
const initialPinForm = document.getElementById("initial-pin-form");
const initPinInput = document.getElementById("init-pin");
const initPinConfirm = document.getElementById("init-pin-confirm");
const initPinError = document.getElementById("init-pin-error");

const pinLockedBox = document.getElementById("pin-locked-box");
const pinUnlockBtn = document.getElementById("pin-unlock-btn");
const forgotPinBtn = document.getElementById("forgot-pin-btn");

const changePinForm = document.getElementById("change-pin-form");
const newPinInput = document.getElementById("new-pin");
const newPinConfirm = document.getElementById("new-pin-confirm");
const changePinError = document.getElementById("change-pin-error");
const removePinBtn = document.getElementById("remove-pin-btn");

const waitForm = document.getElementById("wait-form");
const waitInput = document.getElementById("wait-input");
const waitPresets = document.getElementById("wait-presets");
const waitError = document.getElementById("wait-error");

const optionsGroupCount = document.getElementById("options-group-count");
const createGroupForm = document.getElementById("create-group-form");
const createGroupName = document.getElementById("create-group-name");
const createGroupMode = document.getElementById("create-group-mode");
const createTimerWrap = document.getElementById("create-timer-wrap");
const createGroupMinutes = document.getElementById("create-group-minutes");
const createTimerPresets = document.getElementById("create-timer-presets");
const createGroupError = document.getElementById("create-group-error");
const optionsGroupList = document.getElementById("options-group-list");

const exportBtn = document.getElementById("export-btn");
const importBtn = document.getElementById("import-btn");
const importFile = document.getElementById("import-file");

let state = null;
let settingsSessionActive = false;
let settingsSessionUntil = null;

function showFeedback(text, kind = "emerald") {
  feedbackBanner.textContent = text;
  feedbackBanner.className = `banner banner-${kind}`;
  feedbackBanner.classList.remove("hidden");
}

function openChallenge(query) {
  const qs = new URLSearchParams(query);
  window.location.href = chrome.runtime.getURL(`src/ui/blocked.html?${qs.toString()}`);
}

function formatRemaining(expiresAt) {
  const secs = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  if (secs < 60) return `${secs}s`;
  const totalMins = Math.ceil(secs / 60);
  if (totalMins < 60) return `${totalMins} min`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatPreset(mins) {
  if (mins < 60) return `${mins} min`;
  const h = mins / 60;
  return h === 1 ? "1 hora" : `${h} horas`;
}

function renderPinSection() {
  const hasPin = state.settings.hasPin;

  initialPinForm.classList.add("hidden");
  pinLockedBox.classList.add("hidden");
  changePinForm.classList.add("hidden");

  if (!hasPin) {
    pinStatusBadge.textContent = "Sin configurar";
    pinStatusBadge.className = "badge badge-amber";
    initialPinForm.classList.remove("hidden");
  } else if (settingsSessionActive) {
    pinStatusBadge.textContent = "PIN activo (editable)";
    pinStatusBadge.className = "badge badge-emerald";
    changePinForm.classList.remove("hidden");
  } else {
    pinStatusBadge.textContent = "PIN activo";
    pinStatusBadge.className = "badge badge-emerald";
    pinLockedBox.classList.remove("hidden");
  }
}

function renderGroups() {
  const groups = state.groups || [];
  optionsGroupCount.textContent =
    groups.length === 1 ? "1 grupo" : `${groups.length} grupos`;
  optionsGroupList.textContent = "";

  if (groups.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No hay grupos creados todavía. Crea tu primer grupo arriba.";
    optionsGroupList.appendChild(empty);
    return;
  }

  const now = Date.now();

  for (const group of groups) {
    const active = isGroupActive(group, now);
    const card = document.createElement("article");
    card.className = `group-card${
      group.mode === "permanent"
        ? " active-permanent"
        : active
          ? " active-timer"
          : ""
    }`;
    card.style.padding = "16px";

    // Header: Name + badge + rename/delete
    const header = document.createElement("div");
    header.className = "row-between wrap";

    const titleWrap = document.createElement("div");
    titleWrap.className = "row wrap";
    titleWrap.style.gap = "8px";

    const h3 = document.createElement("h3");
    h3.style.fontSize = "15px";
    h3.textContent = group.name;
    titleWrap.appendChild(h3);

    const status = document.createElement("span");
    if (group.mode === "permanent") {
      status.className = "badge badge-indigo";
      status.textContent = "Permanente";
    } else if (active && group.blockedUntil) {
      status.className = "badge badge-cyan";
      status.textContent = `⏱ ${formatRemaining(group.blockedUntil)} restantes`;
    } else {
      status.className = "badge badge-muted";
      status.textContent = "Inactivo";
    }
    titleWrap.appendChild(status);

    const headerActions = document.createElement("div");
    headerActions.className = "row";
    headerActions.style.gap = "6px";

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "btn btn-ghost btn-sm";
    renameBtn.textContent = "Renombrar";
    renameBtn.addEventListener("click", async () => {
      const next = window.prompt("Nuevo nombre para el grupo:", group.name);
      if (!next || next.trim() === group.name) return;
      const res = await chrome.runtime.sendMessage({
        type: "RENAME_GROUP",
        groupId: group.id,
        name: next
      });
      if (res?.ok) {
        state = res.state;
        renderGroups();
        showFeedback(`Grupo renombrado a «${next.trim()}».`);
      }
    });
    headerActions.appendChild(renameBtn);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-ghost btn-sm";
    deleteBtn.textContent = active ? "Eliminar (con filtros)" : "Eliminar";
    deleteBtn.addEventListener("click", async () => {
      if (active) {
        openChallenge({ action: "delete_group", groupId: group.id });
        return;
      }
      const res = await chrome.runtime.sendMessage({
        type: "DELETE_GROUP_INACTIVE",
        groupId: group.id
      });
      if (res?.ok) {
        state = res.state;
        renderGroups();
        showFeedback(`Grupo «${group.name}» eliminado.`);
      }
    });
    headerActions.appendChild(deleteBtn);

    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    card.appendChild(header);

    // Timer & mode control bar
    const modeBar = document.createElement("div");
    modeBar.className = "chip-bar";

    if (!active) {
      for (const mins of GROUP_TIMER_PRESETS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip-btn chip-btn-cyan";
        btn.textContent = formatPreset(mins);
        btn.addEventListener("click", async () => {
          const res = await chrome.runtime.sendMessage({
            type: "ACTIVATE_GROUP",
            groupId: group.id,
            mode: "timer",
            durationMinutes: mins
          });
          if (res?.ok) {
            state = res.state;
            renderGroups();
            showFeedback(`«${group.name}» bloqueado durante ${formatPreset(mins)}.`);
          }
        });
        modeBar.appendChild(btn);
      }

      const customInput = document.createElement("input");
      customInput.type = "number";
      customInput.min = "5";
      customInput.max = "1440";
      customInput.placeholder = "min";
      customInput.className = "input";
      customInput.style.width = "76px";
      customInput.style.padding = "4px 8px";
      customInput.style.fontSize = "12px";

      const customBtn = document.createElement("button");
      customBtn.type = "button";
      customBtn.className = "chip-btn";
      customBtn.textContent = "Activar min";
      customBtn.addEventListener("click", async () => {
        const mins = parseGroupTimerMinutes(customInput.value);
        if (!mins) {
          showFeedback("Introduce entre 5 y 1440 minutos.", "danger");
          return;
        }
        const res = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "timer",
          durationMinutes: mins
        });
        if (res?.ok) {
          state = res.state;
          renderGroups();
          showFeedback(`«${group.name}» bloqueado durante ${mins} minutos.`);
        }
      });

      const permBtn = document.createElement("button");
      permBtn.type = "button";
      permBtn.className = "chip-btn chip-btn-primary";
      permBtn.textContent = "Activar permanente";
      permBtn.addEventListener("click", async () => {
        const res = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "permanent"
        });
        if (res?.ok) {
          state = res.state;
          renderGroups();
          showFeedback(`«${group.name}» activado de forma permanente.`);
        }
      });

      modeBar.appendChild(customInput);
      modeBar.appendChild(customBtn);
      modeBar.appendChild(permBtn);
    } else if (group.mode === "timer") {
      for (const addMins of [30, 60]) {
        const extBtn = document.createElement("button");
        extBtn.type = "button";
        extBtn.className = "chip-btn chip-btn-cyan";
        extBtn.textContent = addMins === 60 ? "+1 hora" : `+${addMins} min`;
        extBtn.addEventListener("click", async () => {
          const res = await chrome.runtime.sendMessage({
            type: "EXTEND_GROUP_TIMER",
            groupId: group.id,
            addMinutes: addMins
          });
          if (res?.ok) {
            state = res.state;
            renderGroups();
            showFeedback(`Temporizador de «${group.name}» ampliado.`);
          }
        });
        modeBar.appendChild(extBtn);
      }

      const permBtn = document.createElement("button");
      permBtn.type = "button";
      permBtn.className = "chip-btn chip-btn-primary";
      permBtn.textContent = "Pasar a permanente";
      permBtn.addEventListener("click", async () => {
        const res = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "permanent"
        });
        if (res?.ok) {
          state = res.state;
          renderGroups();
          showFeedback(`«${group.name}» ahora está bloqueado de forma permanente.`);
        }
      });
      modeBar.appendChild(permBtn);

      const offBtn = document.createElement("button");
      offBtn.type = "button";
      offBtn.className = "chip-btn chip-btn-danger";
      offBtn.textContent = "Desactivar (con filtros)";
      offBtn.addEventListener("click", () => {
        openChallenge({ action: "deactivate_group", groupId: group.id });
      });
      modeBar.appendChild(offBtn);
    } else {
      const offBtn = document.createElement("button");
      offBtn.type = "button";
      offBtn.className = "chip-btn chip-btn-danger";
      offBtn.textContent = "Desactivar (con filtros)";
      offBtn.addEventListener("click", () => {
        openChallenge({ action: "deactivate_group", groupId: group.id });
      });
      modeBar.appendChild(offBtn);
    }

    card.appendChild(modeBar);

    // Inline add domain form for this group
    const addForm = document.createElement("form");
    addForm.className = "row";
    addForm.autocomplete = "off";

    const domInput = document.createElement("input");
    domInput.type = "text";
    domInput.className = "input";
    domInput.placeholder = `Añadir web a «${group.name}» (ej. youtube.com)`;

    const addBtn = document.createElement("button");
    addBtn.type = "submit";
    addBtn.className = "btn btn-secondary btn-sm";
    addBtn.style.padding = "9px 12px";
    addBtn.textContent = "Añadir";

    addForm.appendChild(domInput);
    addForm.appendChild(addBtn);

    addForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const raw = domInput.value.trim();
      if (!raw) return;
      const res = await chrome.runtime.sendMessage({
        type: "ADD_DOMAIN",
        domain: raw,
        groupId: group.id
      });
      if (!res?.ok) {
        showFeedback(res?.error || "Dominio no válido.", "danger");
        return;
      }
      state = res.state;
      renderGroups();
      showFeedback(`${res.domain} añadido a «${group.name}».`);
    });
    card.appendChild(addForm);

    // Domains in this group
    const domList = document.createElement("div");
    domList.className = "stack-xs";

    if (group.domains.length === 0) {
      const empty = document.createElement("div");
      empty.className = "text-xs dim";
      empty.textContent = "Sin dominios en este grupo todavía.";
      domList.appendChild(empty);
    } else {
      for (const domain of group.domains) {
        const row = document.createElement("div");
        row.className = "group-domain-row";

        const left = document.createElement("div");
        left.className = "row wrap";
        left.style.gap = "8px";

        const dName = document.createElement("span");
        dName.className = "domain-name";
        dName.textContent = domain;
        left.appendChild(dName);

        const unlocked = active && isDomainTemporarilyUnlocked(domain, state, now);
        if (unlocked) {
          const badge = document.createElement("span");
          badge.className = "badge badge-emerald";
          badge.textContent = `Temporal · ${formatRemaining(state.unlocks[domain])}`;
          left.appendChild(badge);
        }

        const actions = document.createElement("div");
        actions.className = "row";
        actions.style.gap = "6px";

        if (unlocked) {
          const relockBtn = document.createElement("button");
          relockBtn.type = "button";
          relockBtn.className = "btn btn-emerald btn-sm";
          relockBtn.textContent = "Re-bloquear";
          relockBtn.addEventListener("click", async () => {
            const res = await chrome.runtime.sendMessage({ type: "RELOCK_DOMAIN", domain });
            if (res?.ok) {
              state = res.state;
              renderGroups();
              showFeedback(`${domain} vuelve a estar bloqueado.`);
            }
          });
          actions.appendChild(relockBtn);
        }

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-ghost btn-sm";
        removeBtn.textContent = active ? "Quitar (con filtros)" : "Quitar";
        removeBtn.addEventListener("click", async () => {
          if (active) {
            openChallenge({ action: "remove", domain, groupId: group.id });
          } else {
            const res = await chrome.runtime.sendMessage({
              type: "REMOVE_DOMAIN_INACTIVE",
              domain,
              groupId: group.id
            });
            if (res?.ok) {
              state = res.state;
              renderGroups();
              showFeedback(`${domain} eliminado de «${group.name}».`);
            }
          }
        });
        actions.appendChild(removeBtn);

        row.appendChild(left);
        row.appendChild(actions);
        domList.appendChild(row);
      }
    }

    card.appendChild(domList);
    optionsGroupList.appendChild(card);
  }
}

function renderAll() {
  if (settingsSessionActive && settingsSessionUntil) {
    sessionUnlockedText.textContent = `Edición de seguridad desbloqueada (${formatRemaining(settingsSessionUntil)} restantes).`;
    sessionUnlockedBanner.classList.remove("hidden");
    sessionLockedBanner.classList.add("hidden");
    protectionBadge.textContent = "Edición abierta";
    protectionBadge.className = "badge badge-emerald";
  } else {
    sessionUnlockedBanner.classList.add("hidden");
    sessionLockedBanner.classList.remove("hidden");
    protectionBadge.textContent = state.settings.hasPin ? "Doble filtro activo" : "Solo espera activa";
    protectionBadge.className = state.settings.hasPin ? "badge badge-indigo" : "badge badge-amber";
  }

  waitInput.value = String(state.settings.waitSeconds);
  renderPinSection();
  renderGroups();
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  if (!res?.ok) {
    showFeedback(res?.error || "No se pudo cargar la configuración.", "danger");
    return;
  }
  state = res.state;
  settingsSessionActive = Boolean(res.settingsSessionActive);
  settingsSessionUntil = res.settingsSessionUntil;
  renderAll();
}

// Create group mode toggle
function syncCreateTimerVisibility() {
  const isTimer = createGroupMode.value === "timer";
  createTimerWrap.classList.toggle("hidden", !isTimer);
  createTimerPresets.classList.toggle("hidden", !isTimer);
}
createGroupMode.addEventListener("change", syncCreateTimerVisibility);
syncCreateTimerVisibility();

createTimerPresets.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mins]");
  if (!btn) return;
  createGroupMinutes.value = btn.dataset.mins;
});

createGroupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  createGroupError.textContent = "";

  const name = createGroupName.value.trim();
  const mode = createGroupMode.value;
  const durationMinutes =
    mode === "timer" ? parseGroupTimerMinutes(createGroupMinutes.value) : undefined;

  if (!name) {
    createGroupError.textContent = "Escribe un nombre para el grupo.";
    return;
  }
  if (mode === "timer" && !durationMinutes) {
    createGroupError.textContent = "La duración debe estar entre 5 y 1440 minutos.";
    return;
  }

  const res = await chrome.runtime.sendMessage({
    type: "CREATE_GROUP",
    name,
    mode,
    durationMinutes
  });
  if (!res?.ok) {
    createGroupError.textContent = res?.error || "No se pudo crear el grupo.";
    return;
  }

  createGroupName.value = "";
  state = res.state;
  renderGroups();
  showFeedback(`Grupo «${name}» creado correctamente.`);
});

// Initial PIN submit
initialPinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  initPinError.textContent = "";

  const pin = initPinInput.value.trim();
  const confirm = initPinConfirm.value.trim();

  const valid = validatePinFormat(pin);
  if (!valid.ok) {
    initPinError.textContent = valid.error;
    return;
  }
  if (pin !== confirm) {
    initPinError.textContent = "Los dos campos del PIN no coinciden.";
    return;
  }

  const res = await chrome.runtime.sendMessage({ type: "SET_INITIAL_PIN", pin });
  if (!res?.ok) {
    initPinError.textContent = res?.error || "No se pudo guardar el PIN.";
    return;
  }

  initPinInput.value = "";
  initPinConfirm.value = "";
  state = res.state;
  renderAll();
  showFeedback("PIN personal configurado correctamente. El doble filtro ya está activo.");
});

// Change PIN submit
changePinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  changePinError.textContent = "";

  const newPin = newPinInput.value.trim();
  const confirm = newPinConfirm.value.trim();

  const valid = validatePinFormat(newPin);
  if (!valid.ok) {
    changePinError.textContent = valid.error;
    return;
  }
  if (newPin !== confirm) {
    changePinError.textContent = "Los dos campos del nuevo PIN no coinciden.";
    return;
  }

  const res = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", newPin });
  if (!res?.ok) {
    changePinError.textContent = res?.error || "No se pudo actualizar el PIN.";
    if (res?.code === "SETTINGS_LOCKED") {
      settingsSessionActive = false;
      renderAll();
    }
    return;
  }

  newPinInput.value = "";
  newPinConfirm.value = "";
  state = res.state;
  renderAll();
  showFeedback("PIN personal actualizado correctamente.");
});

removePinBtn.addEventListener("click", async () => {
  changePinError.textContent = "";
  const res = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", removePin: true });
  if (!res?.ok) {
    changePinError.textContent = res?.error || "No se pudo quitar el PIN.";
    return;
  }
  state = res.state;
  renderAll();
  showFeedback("Se ha eliminado el PIN personal.", "amber");
});

// Wait duration presets & form
waitPresets.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-sec]");
  if (!btn) return;
  waitInput.value = btn.dataset.sec;
});

waitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  waitError.textContent = "";

  const nextSeconds = clampWaitSeconds(waitInput.value);
  waitInput.value = String(nextSeconds);

  const res = await chrome.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    waitSeconds: nextSeconds
  });

  if (!res?.ok) {
    if (res?.code === "SETTINGS_LOCKED") {
      waitError.textContent =
        "Reducir el tiempo de espera requiere desbloquear los ajustes primero.";
      return;
    }
    waitError.textContent = res?.error || "No se pudo guardar la duración.";
    return;
  }

  state = res.state;
  renderAll();
  showFeedback(`Cuenta atrás actualizada a ${nextSeconds} segundos.`);
});

// Export / Import
exportBtn.addEventListener("click", () => {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    groups: (state?.groups || []).map((g) => ({
      name: g.name,
      mode: g.mode === "permanent" ? "permanent" : "off",
      domains: g.domains
    }))
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "focusguard-groups.json";
  a.click();
  URL.revokeObjectURL(url);
});

importBtn.addEventListener("click", () => {
  importFile.value = "";
  importFile.click();
});

importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    let payload;
    if (Array.isArray(parsed?.groups)) {
      payload = { type: "IMPORT_DATA", groups: parsed.groups };
    } else if (Array.isArray(parsed)) {
      payload = { type: "IMPORT_DATA", domains: parsed };
    } else if (Array.isArray(parsed?.blockedDomains)) {
      payload = { type: "IMPORT_DATA", domains: parsed.blockedDomains };
    } else {
      showFeedback("El archivo JSON no tiene un formato válido de FocusGuard.", "danger");
      return;
    }

    const res = await chrome.runtime.sendMessage(payload);
    if (res?.ok) {
      state = res.state;
      renderGroups();
      showFeedback(
        `Importación completada: ${res.addedGroups} grupos nuevos y ${res.addedCount} dominios añadidos.`
      );
    }
  } catch {
    showFeedback("No se pudo leer el archivo JSON seleccionado.", "danger");
  }
});

// Challenge triggers
unlockSettingsBtn.addEventListener("click", () => openChallenge({ action: "settings" }));
pinUnlockBtn.addEventListener("click", () => openChallenge({ action: "settings" }));
forgotPinBtn.addEventListener("click", () => openChallenge({ action: "reset_pin" }));

if (params.get("recovered") === "1") {
  showFeedback("PIN anterior eliminado tras la espera de recuperación. Configura tu nuevo PIN abajo.");
} else if (params.get("unlocked") === "1") {
  showFeedback("Ajustes desbloqueados durante 5 minutos.");
}

loadState();
