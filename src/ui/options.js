import {
  GROUP_TIMER_PRESETS,
  clampWaitSeconds,
  parseDailyLimitMinutes,
  parseGroupTimerMinutes
} from "../lib/challenge.js";
import { validatePinFormat } from "../lib/crypto.js";
import { normalizeDomain } from "../lib/domain.js";
import {
  getDomainUsedTodayMs,
  getRemainingDailyQuotaMs,
  isDomainQuotaExhausted,
  isDomainTemporarilyUnlocked,
  isGroupActive
} from "../lib/rules.js";
import { formatDurationMs, formatRemainingTime } from "../lib/time.js";

const queryParams = new URLSearchParams(window.location.search);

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

const optionsLimitCount = document.getElementById("options-limit-count");
const optionsLimitForm = document.getElementById("options-limit-form");
const optionsLimitDomain = document.getElementById("options-limit-domain");
const optionsLimitMinutes = document.getElementById("options-limit-minutes");
const optionsLimitPresets = document.getElementById("options-limit-presets");
const optionsLimitError = document.getElementById("options-limit-error");
const optionsLimitList = document.getElementById("options-limit-list");

let state = null;
let settingsSessionActive = false;
let settingsSessionUntil = null;

function showFeedback(text, variant = "emerald") {
  feedbackBanner.textContent = text;
  feedbackBanner.className = `banner banner-${variant}`;
  feedbackBanner.classList.remove("hidden");
}

function openChallenge(challengeParams) {
  const query = new URLSearchParams(challengeParams);
  window.location.href = chrome.runtime.getURL(`src/ui/blocked.html?${query.toString()}`);
}

function formatPreset(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return hours === 1 ? "1 hora" : `${hours} horas`;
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
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent = "No hay grupos creados todavía. Crea tu primer grupo arriba.";
    optionsGroupList.appendChild(emptyState);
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

    const header = document.createElement("div");
    header.className = "row-between wrap";

    const titleWrap = document.createElement("div");
    titleWrap.className = "row wrap";
    titleWrap.style.gap = "8px";

    const heading = document.createElement("h3");
    heading.style.fontSize = "15px";
    heading.textContent = group.name;
    titleWrap.appendChild(heading);

    const status = document.createElement("span");
    if (group.mode === "permanent") {
      status.className = "badge badge-indigo";
      status.textContent = "Permanente";
    } else if (active && group.blockedUntil) {
      status.className = "badge badge-cyan";
      status.textContent = `⏱ ${formatRemainingTime(group.blockedUntil, now)} restantes`;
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
      const nextName = window.prompt("Nuevo nombre para el grupo:", group.name);
      if (!nextName || nextName.trim() === group.name) return;
      const response = await chrome.runtime.sendMessage({
        type: "RENAME_GROUP",
        groupId: group.id,
        name: nextName
      });
      if (response?.ok) {
        state = response.state;
        renderGroups();
        showFeedback(`Grupo renombrado a «${nextName.trim()}».`);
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
      const response = await chrome.runtime.sendMessage({
        type: "DELETE_GROUP_INACTIVE",
        groupId: group.id
      });
      if (response?.ok) {
        state = response.state;
        renderGroups();
        showFeedback(`Grupo «${group.name}» eliminado.`);
      }
    });
    headerActions.appendChild(deleteBtn);

    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    card.appendChild(header);

    const modeBar = document.createElement("div");
    modeBar.className = "chip-bar";

    if (!active) {
      for (const presetMinutes of GROUP_TIMER_PRESETS) {
        const presetBtn = document.createElement("button");
        presetBtn.type = "button";
        presetBtn.className = "chip-btn chip-btn-cyan";
        presetBtn.textContent = formatPreset(presetMinutes);
        presetBtn.addEventListener("click", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "ACTIVATE_GROUP",
            groupId: group.id,
            mode: "timer",
            durationMinutes: presetMinutes
          });
          if (response?.ok) {
            state = response.state;
            renderGroups();
            showFeedback(`«${group.name}» bloqueado durante ${formatPreset(presetMinutes)}.`);
          }
        });
        modeBar.appendChild(presetBtn);
      }

      const customMinutesInput = document.createElement("input");
      customMinutesInput.type = "number";
      customMinutesInput.min = "5";
      customMinutesInput.max = "1440";
      customMinutesInput.placeholder = "min";
      customMinutesInput.className = "input";
      customMinutesInput.style.width = "76px";
      customMinutesInput.style.padding = "4px 8px";
      customMinutesInput.style.fontSize = "12px";

      const customTimerBtn = document.createElement("button");
      customTimerBtn.type = "button";
      customTimerBtn.className = "chip-btn";
      customTimerBtn.textContent = "Activar min";
      customTimerBtn.addEventListener("click", async () => {
        const minutes = parseGroupTimerMinutes(customMinutesInput.value);
        if (!minutes) {
          showFeedback("Introduce entre 5 y 1440 minutos.", "danger");
          return;
        }
        const response = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "timer",
          durationMinutes: minutes
        });
        if (response?.ok) {
          state = response.state;
          renderGroups();
          showFeedback(`«${group.name}» bloqueado durante ${minutes} minutos.`);
        }
      });

      const permanentBtn = document.createElement("button");
      permanentBtn.type = "button";
      permanentBtn.className = "chip-btn chip-btn-primary";
      permanentBtn.textContent = "Activar permanente";
      permanentBtn.addEventListener("click", async () => {
        const response = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "permanent"
        });
        if (response?.ok) {
          state = response.state;
          renderGroups();
          showFeedback(`«${group.name}» activado de forma permanente.`);
        }
      });

      modeBar.appendChild(customMinutesInput);
      modeBar.appendChild(customTimerBtn);
      modeBar.appendChild(permanentBtn);
    } else if (group.mode === "timer") {
      for (const addMinutes of [30, 60]) {
        const extendBtn = document.createElement("button");
        extendBtn.type = "button";
        extendBtn.className = "chip-btn chip-btn-cyan";
        extendBtn.textContent = addMinutes === 60 ? "+1 hora" : `+${addMinutes} min`;
        extendBtn.addEventListener("click", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "EXTEND_GROUP_TIMER",
            groupId: group.id,
            addMinutes
          });
          if (response?.ok) {
            state = response.state;
            renderGroups();
            showFeedback(`Temporizador de «${group.name}» ampliado.`);
          }
        });
        modeBar.appendChild(extendBtn);
      }

      const permanentBtn = document.createElement("button");
      permanentBtn.type = "button";
      permanentBtn.className = "chip-btn chip-btn-primary";
      permanentBtn.textContent = "Pasar a permanente";
      permanentBtn.addEventListener("click", async () => {
        const response = await chrome.runtime.sendMessage({
          type: "ACTIVATE_GROUP",
          groupId: group.id,
          mode: "permanent"
        });
        if (response?.ok) {
          state = response.state;
          renderGroups();
          showFeedback(`«${group.name}» ahora está bloqueado de forma permanente.`);
        }
      });
      modeBar.appendChild(permanentBtn);

      const deactivateBtn = document.createElement("button");
      deactivateBtn.type = "button";
      deactivateBtn.className = "chip-btn chip-btn-danger";
      deactivateBtn.textContent = "Desactivar (con filtros)";
      deactivateBtn.addEventListener("click", () => {
        openChallenge({ action: "deactivate_group", groupId: group.id });
      });
      modeBar.appendChild(deactivateBtn);
    } else {
      const deactivateBtn = document.createElement("button");
      deactivateBtn.type = "button";
      deactivateBtn.className = "chip-btn chip-btn-danger";
      deactivateBtn.textContent = "Desactivar (con filtros)";
      deactivateBtn.addEventListener("click", () => {
        openChallenge({ action: "deactivate_group", groupId: group.id });
      });
      modeBar.appendChild(deactivateBtn);
    }

    card.appendChild(modeBar);

    const addDomainForm = document.createElement("form");
    addDomainForm.className = "row";
    addDomainForm.autocomplete = "off";

    const domainField = document.createElement("input");
    domainField.type = "text";
    domainField.className = "input";
    domainField.placeholder = `Añadir web a «${group.name}» (ej. youtube.com)`;

    const addDomainBtn = document.createElement("button");
    addDomainBtn.type = "submit";
    addDomainBtn.className = "btn btn-secondary btn-sm";
    addDomainBtn.style.padding = "9px 12px";
    addDomainBtn.textContent = "Añadir";

    addDomainForm.appendChild(domainField);
    addDomainForm.appendChild(addDomainBtn);

    addDomainForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const domainText = domainField.value.trim();
      if (!domainText) return;
      const response = await chrome.runtime.sendMessage({
        type: "ADD_DOMAIN",
        domain: domainText,
        groupId: group.id
      });
      if (!response?.ok) {
        showFeedback(response?.error || "Dominio no válido.", "danger");
        return;
      }
      state = response.state;
      renderGroups();
      showFeedback(`${response.domain} añadido a «${group.name}».`);
    });
    card.appendChild(addDomainForm);

    const domainList = document.createElement("div");
    domainList.className = "stack-xs";

    if (group.domains.length === 0) {
      const emptyHint = document.createElement("div");
      emptyHint.className = "text-xs dim";
      emptyHint.textContent = "Sin dominios en este grupo todavía.";
      domainList.appendChild(emptyHint);
    } else {
      for (const domain of group.domains) {
        const row = document.createElement("div");
        row.className = "group-domain-row";

        const domainInfo = document.createElement("div");
        domainInfo.className = "row wrap";
        domainInfo.style.gap = "8px";

        const domainLabel = document.createElement("span");
        domainLabel.className = "domain-name";
        domainLabel.textContent = domain;
        domainInfo.appendChild(domainLabel);

        const unlocked = active && isDomainTemporarilyUnlocked(domain, state, now);
        if (unlocked) {
          const unlockBadge = document.createElement("span");
          unlockBadge.className = "badge badge-emerald";
          unlockBadge.textContent = `Temporal · ${formatRemainingTime(state.unlocks[domain], now)}`;
          domainInfo.appendChild(unlockBadge);
        }

        const rowActions = document.createElement("div");
        rowActions.className = "row";
        rowActions.style.gap = "6px";

        if (unlocked) {
          const relockBtn = document.createElement("button");
          relockBtn.type = "button";
          relockBtn.className = "btn btn-emerald btn-sm";
          relockBtn.textContent = "Re-bloquear";
          relockBtn.addEventListener("click", async () => {
            const response = await chrome.runtime.sendMessage({ type: "RELOCK_DOMAIN", domain });
            if (response?.ok) {
              state = response.state;
              renderGroups();
              showFeedback(`${domain} vuelve a estar bloqueado.`);
            }
          });
          rowActions.appendChild(relockBtn);
        }

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-ghost btn-sm";
        removeBtn.textContent = active ? "Quitar (con filtros)" : "Quitar";
        removeBtn.addEventListener("click", async () => {
          if (active) {
            openChallenge({ action: "remove", domain, groupId: group.id });
          } else {
            const response = await chrome.runtime.sendMessage({
              type: "REMOVE_DOMAIN_INACTIVE",
              domain,
              groupId: group.id
            });
            if (response?.ok) {
              state = response.state;
              renderGroups();
              showFeedback(`${domain} eliminado de «${group.name}».`);
            }
          }
        });
        rowActions.appendChild(removeBtn);

        row.appendChild(domainInfo);
        row.appendChild(rowActions);
        domainList.appendChild(row);
      }
    }

    card.appendChild(domainList);
    optionsGroupList.appendChild(card);
  }
}

function renderAll() {
  if (settingsSessionActive && settingsSessionUntil) {
    sessionUnlockedText.textContent = `Edición de seguridad desbloqueada (${formatRemainingTime(settingsSessionUntil)} restantes).`;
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
  renderDailyLimits();
}

function renderDailyLimits() {
  const entries = Object.entries(state.dailyLimits || {}).sort((a, b) => a[0].localeCompare(b[0]));
  optionsLimitCount.textContent =
    entries.length === 1 ? "1 límite" : `${entries.length} límites`;
  optionsLimitList.textContent = "";

  if (entries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Aún no tienes límites diarios configurados.";
    optionsLimitList.appendChild(empty);
    return;
  }

  const now = Date.now();
  for (const [domain, limitMinutes] of entries) {
    const usedMs = getDomainUsedTodayMs(domain, state, now);
    const remainingMs = getRemainingDailyQuotaMs(domain, state, now) ?? 0;
    const exhausted = isDomainQuotaExhausted(domain, state, now);
    const unlocked = exhausted && isDomainTemporarilyUnlocked(domain, state, now);
    const usedPercent = Math.min(100, Math.round((usedMs / (limitMinutes * 60_000)) * 100));

    const card = document.createElement("div");
    card.className = "group-card";
    card.style.padding = "12px 14px";

    const topRow = document.createElement("div");
    topRow.className = "row-between wrap";

    const left = document.createElement("div");
    left.className = "row wrap";
    left.style.gap = "8px";

    const title = document.createElement("span");
    title.className = "domain-name";
    title.textContent = domain;
    left.appendChild(title);

    const badge = document.createElement("span");
    if (unlocked) {
      badge.className = "badge badge-emerald";
      badge.textContent = `5 min extra · ${formatRemainingTime(state.unlocks[domain], now)}`;
    } else if (exhausted) {
      badge.className = "badge badge-danger";
      badge.textContent = "Agotado hoy";
    } else {
      badge.className = "badge badge-cyan";
      badge.textContent = `Quedan ${formatDurationMs(remainingMs)}`;
    }
    left.appendChild(badge);

    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.gap = "6px";

    if (unlocked) {
      const relockBtn = document.createElement("button");
      relockBtn.type = "button";
      relockBtn.className = "btn btn-emerald btn-sm";
      relockBtn.textContent = "Re-bloquear";
      relockBtn.addEventListener("click", async () => {
        const response = await chrome.runtime.sendMessage({ type: "RELOCK_DOMAIN", domain });
        if (response?.ok) {
          state = response.state;
          renderDailyLimits();
          showFeedback(`${domain} vuelve a estar bloqueado.`);
        }
      });
      actions.appendChild(relockBtn);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-sm";
    removeBtn.textContent = "Quitar (con filtros)";
    removeBtn.addEventListener("click", () => {
      openChallenge({ action: "remove_limit", domain });
    });
    actions.appendChild(removeBtn);

    topRow.appendChild(left);
    topRow.appendChild(actions);
    card.appendChild(topRow);

    const track = document.createElement("div");
    track.className = "quota-track";
    const fill = document.createElement("div");
    fill.className = `quota-fill${exhausted ? " exhausted" : ""}`;
    fill.style.width = `${usedPercent}%`;
    track.appendChild(fill);
    card.appendChild(track);

    const meta = document.createElement("span");
    meta.className = "text-xs muted";
    meta.textContent = `${Math.min(limitMinutes, Math.floor(usedMs / 60_000))} / ${limitMinutes} min usados hoy (se reinicia a las 00:00).`;
    card.appendChild(meta);

    optionsLimitList.appendChild(card);
  }
}

async function loadState() {
  const response = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  if (!response?.ok) {
    showFeedback(response?.error || "No se pudo cargar la configuración.", "danger");
    return;
  }
  state = response.state;
  settingsSessionActive = Boolean(response.settingsSessionActive);
  settingsSessionUntil = response.settingsSessionUntil;
  renderAll();
}

function syncCreateTimerVisibility() {
  const isTimer = createGroupMode.value === "timer";
  createTimerWrap.classList.toggle("hidden", !isTimer);
  createTimerPresets.classList.toggle("hidden", !isTimer);
}
createGroupMode.addEventListener("change", syncCreateTimerVisibility);
syncCreateTimerVisibility();

createTimerPresets.addEventListener("click", (event) => {
  const presetBtn = event.target.closest("button[data-mins]");
  if (!presetBtn) return;
  createGroupMinutes.value = presetBtn.dataset.mins;
});

createGroupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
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

  const response = await chrome.runtime.sendMessage({
    type: "CREATE_GROUP",
    name,
    mode,
    durationMinutes
  });
  if (!response?.ok) {
    createGroupError.textContent = response?.error || "No se pudo crear el grupo.";
    return;
  }

  createGroupName.value = "";
  state = response.state;
  renderGroups();
  showFeedback(`Grupo «${name}» creado correctamente.`);
});

initialPinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  initPinError.textContent = "";

  const pin = initPinInput.value.trim();
  const confirm = initPinConfirm.value.trim();

  const formatCheck = validatePinFormat(pin);
  if (!formatCheck.ok) {
    initPinError.textContent = formatCheck.error;
    return;
  }
  if (pin !== confirm) {
    initPinError.textContent = "Los dos campos del PIN no coinciden.";
    return;
  }

  const response = await chrome.runtime.sendMessage({ type: "SET_INITIAL_PIN", pin });
  if (!response?.ok) {
    initPinError.textContent = response?.error || "No se pudo guardar el PIN.";
    return;
  }

  initPinInput.value = "";
  initPinConfirm.value = "";
  state = response.state;
  renderAll();
  showFeedback("PIN personal configurado correctamente. El doble filtro ya está activo.");
});

changePinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  changePinError.textContent = "";

  const newPin = newPinInput.value.trim();
  const confirm = newPinConfirm.value.trim();

  const formatCheck = validatePinFormat(newPin);
  if (!formatCheck.ok) {
    changePinError.textContent = formatCheck.error;
    return;
  }
  if (newPin !== confirm) {
    changePinError.textContent = "Los dos campos del nuevo PIN no coinciden.";
    return;
  }

  const response = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", newPin });
  if (!response?.ok) {
    changePinError.textContent = response?.error || "No se pudo actualizar el PIN.";
    if (response?.code === "SETTINGS_LOCKED") {
      settingsSessionActive = false;
      renderAll();
    }
    return;
  }

  newPinInput.value = "";
  newPinConfirm.value = "";
  state = response.state;
  renderAll();
  showFeedback("PIN personal actualizado correctamente.");
});

removePinBtn.addEventListener("click", async () => {
  changePinError.textContent = "";
  const response = await chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", removePin: true });
  if (!response?.ok) {
    changePinError.textContent = response?.error || "No se pudo quitar el PIN.";
    return;
  }
  state = response.state;
  renderAll();
  showFeedback("Se ha eliminado el PIN personal.", "amber");
});

waitPresets.addEventListener("click", (event) => {
  const presetBtn = event.target.closest("button[data-sec]");
  if (!presetBtn) return;
  waitInput.value = presetBtn.dataset.sec;
});

waitForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  waitError.textContent = "";

  const nextSeconds = clampWaitSeconds(waitInput.value);
  waitInput.value = String(nextSeconds);

  const response = await chrome.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    waitSeconds: nextSeconds
  });

  if (!response?.ok) {
    if (response?.code === "SETTINGS_LOCKED") {
      waitError.textContent =
        "Reducir el tiempo de espera requiere desbloquear los ajustes primero.";
      return;
    }
    waitError.textContent = response?.error || "No se pudo guardar la duración.";
    return;
  }

  state = response.state;
  renderAll();
  showFeedback(`Cuenta atrás actualizada a ${nextSeconds} segundos.`);
});

exportBtn.addEventListener("click", () => {
  const backup = {
    version: 3,
    exportedAt: new Date().toISOString(),
    groups: (state?.groups || []).map((group) => ({
      name: group.name,
      mode: group.mode === "permanent" ? "permanent" : "off",
      domains: group.domains
    })),
    dailyLimits: state?.dailyLimits || {}
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = "focusguard-backup.json";
  link.click();
  URL.revokeObjectURL(downloadUrl);
});

optionsLimitPresets.addEventListener("click", (event) => {
  const presetBtn = event.target.closest("button[data-mins]");
  if (!presetBtn) return;
  optionsLimitMinutes.value = presetBtn.dataset.mins;
});

optionsLimitForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  optionsLimitError.textContent = "";

  const domain = normalizeDomain(optionsLimitDomain.value);
  const minutes = parseDailyLimitMinutes(optionsLimitMinutes.value);

  if (!domain) {
    optionsLimitError.textContent = "Introduce un dominio válido (ej. youtube.com).";
    return;
  }
  if (!minutes) {
    optionsLimitError.textContent = "El límite debe estar entre 1 y 720 minutos.";
    return;
  }

  const response = await chrome.runtime.sendMessage({
    type: "SET_DAILY_LIMIT",
    domain,
    limitMinutes: minutes
  });
  if (!response?.ok) {
    if (response?.code === "LIMIT_PROTECTED") {
      openChallenge({ action: "increase_limit", domain, limitMinutes: String(minutes) });
      return;
    }
    optionsLimitError.textContent = response?.error || "No se pudo guardar el límite.";
    return;
  }

  optionsLimitDomain.value = "";
  state = response.state;
  renderDailyLimits();
  showFeedback(`Límite diario de ${domain} guardado en ${minutes} min/día.`);
});

importBtn.addEventListener("click", () => {
  importFile.value = "";
  importFile.click();
});

importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    let payload;
    if (Array.isArray(parsed?.groups)) {
      payload = {
        type: "IMPORT_DATA",
        groups: parsed.groups,
        dailyLimits: parsed.dailyLimits
      };
    } else if (Array.isArray(parsed)) {
      payload = { type: "IMPORT_DATA", domains: parsed };
    } else if (Array.isArray(parsed?.blockedDomains)) {
      payload = { type: "IMPORT_DATA", domains: parsed.blockedDomains };
    } else {
      showFeedback("El archivo JSON no tiene un formato válido de FocusGuard.", "danger");
      return;
    }

    const response = await chrome.runtime.sendMessage(payload);
    if (response?.ok) {
      state = response.state;
      renderGroups();
      renderDailyLimits();
      showFeedback(
        `Importación completada: ${response.addedGroups} grupos nuevos y ${response.addedCount} dominios añadidos.`
      );
    }
  } catch {
    showFeedback("No se pudo leer el archivo JSON seleccionado.", "danger");
  }
});

unlockSettingsBtn.addEventListener("click", () => openChallenge({ action: "settings" }));
pinUnlockBtn.addEventListener("click", () => openChallenge({ action: "settings" }));
forgotPinBtn.addEventListener("click", () => openChallenge({ action: "reset_pin" }));

if (queryParams.get("recovered") === "1") {
  showFeedback("PIN anterior eliminado tras la espera de recuperación. Configura tu nuevo PIN abajo.");
} else if (queryParams.get("unlocked") === "1") {
  showFeedback("Ajustes desbloqueados durante 5 minutos.");
}

loadState();
