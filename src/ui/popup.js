import { parseDailyLimitMinutes } from "../lib/challenge.js";
import { normalizeDomain } from "../lib/domain.js";
import {
  getAllEnforcedBlockedDomains,
  getDomainUsedTodayMs,
  getRemainingDailyQuotaMs,
  isBlockerPaused,
  isDomainQuotaExhausted,
  isDomainTemporarilyUnlocked,
  isGroupActive
} from "../lib/rules.js";
import { formatDurationMs, formatRemainingTime } from "../lib/time.js";

const statusBadge = document.getElementById("status-badge");
const waitSummary = document.getElementById("wait-summary");
const pausedBanner = document.getElementById("paused-banner");
const pausedText = document.getElementById("paused-text");
const resumeBtn = document.getElementById("resume-btn");
const pinBanner = document.getElementById("pin-banner");
const setupPinBtn = document.getElementById("setup-pin-btn");

const currentDomainEl = document.getElementById("current-domain");
const blockCurrentBtn = document.getElementById("block-current-btn");
const relockCurrentBtn = document.getElementById("relock-current-btn");
const currentStatusPill = document.getElementById("current-status-pill");

const addForm = document.getElementById("add-form");
const domainInput = document.getElementById("domain-input");
const targetGroupSelect = document.getElementById("target-group-select");
const addError = document.getElementById("add-error");

const tabGroupsBtn = document.getElementById("tab-groups-btn");
const tabLimitsBtn = document.getElementById("tab-limits-btn");
const groupsPanel = document.getElementById("groups-panel");
const limitsPanel = document.getElementById("limits-panel");

const groupCount = document.getElementById("group-count");
const limitCount = document.getElementById("limit-count");
const toggleNewGroupBtn = document.getElementById("toggle-new-group-btn");
const newGroupForm = document.getElementById("new-group-form");
const newGroupName = document.getElementById("new-group-name");
const newGroupMode = document.getElementById("new-group-mode");
const newGroupError = document.getElementById("new-group-error");
const cancelNewGroupBtn = document.getElementById("cancel-new-group-btn");
const groupList = document.getElementById("group-list");

const limitForm = document.getElementById("limit-form");
const limitDomainInput = document.getElementById("limit-domain-input");
const limitMinutesInput = document.getElementById("limit-minutes-input");
const limitError = document.getElementById("limit-error");
const limitList = document.getElementById("limit-list");

const pauseBtn = document.getElementById("pause-btn");
const optionsBtn = document.getElementById("options-btn");

let currentState = null;
let activeTabDomain = null;
let selectedGroupId = null;
let activeTabPanel = "groups";
const expandedGroups = new Set();

function openChallengeTab(queryParams) {
  const query = new URLSearchParams(queryParams);
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/ui/blocked.html?${query.toString()}`) });
  window.close();
}

function setActiveTab(tabName) {
  activeTabPanel = tabName;
  tabGroupsBtn.classList.toggle("active", tabName === "groups");
  tabLimitsBtn.classList.toggle("active", tabName === "limits");
  groupsPanel.classList.toggle("hidden", tabName !== "groups");
  limitsPanel.classList.toggle("hidden", tabName !== "limits");
}

function renderGroupSelect(state) {
  const groups = state.groups || [];
  targetGroupSelect.textContent = "";

  if (groups.length === 0) {
    const fallbackOption = document.createElement("option");
    fallbackOption.value = "";
    fallbackOption.textContent = "General";
    targetGroupSelect.appendChild(fallbackOption);
    selectedGroupId = null;
    return;
  }

  if (!selectedGroupId || !groups.some((group) => group.id === selectedGroupId)) {
    selectedGroupId = groups[0].id;
  }

  for (const group of groups) {
    const option = document.createElement("option");
    option.value = group.id;
    option.textContent = group.name;
    if (group.id === selectedGroupId) option.selected = true;
    targetGroupSelect.appendChild(option);
  }
}

function renderCurrentTabSection(state) {
  blockCurrentBtn.classList.add("hidden");
  relockCurrentBtn.classList.add("hidden");
  currentStatusPill.classList.add("hidden");

  if (!activeTabDomain) {
    currentDomainEl.textContent = "Página del navegador";
    currentDomainEl.classList.add("muted");
    return;
  }

  currentDomainEl.textContent = activeTabDomain;
  currentDomainEl.classList.remove("muted");

  const isEnforced = getAllEnforcedBlockedDomains(state).includes(activeTabDomain);

  if (isEnforced && isDomainTemporarilyUnlocked(activeTabDomain, state)) {
    relockCurrentBtn.classList.remove("hidden");
    return;
  }

  if (isEnforced) {
    currentStatusPill.classList.remove("hidden");
    return;
  }

  blockCurrentBtn.classList.remove("hidden");
}

function createChip(label, variantClass, onClick, title = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `chip-btn ${variantClass}`.trim();
  button.textContent = label;
  if (title) button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

function renderGroups(state) {
  const groups = state.groups || [];
  groupCount.textContent = String(groups.length);
  groupList.textContent = "";

  if (groups.length === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent = "No hay grupos todavía. Crea uno con «+ Nuevo grupo».";
    groupList.appendChild(emptyState);
    return;
  }

  if (expandedGroups.size === 0 && groups.length <= 2) {
    expandedGroups.add(groups[0].id);
  }

  const now = Date.now();

  for (const group of groups) {
    const active = isGroupActive(group, now);
    const isExpanded = expandedGroups.has(group.id);

    const card = document.createElement("div");
    card.className = `group-card${
      group.mode === "permanent"
        ? " active-permanent"
        : active
          ? " active-timer"
          : ""
    }`;

    const header = document.createElement("div");
    header.className = "row-between";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "group-toggle";
    toggle.addEventListener("click", () => {
      if (expandedGroups.has(group.id)) expandedGroups.delete(group.id);
      else expandedGroups.add(group.id);
      renderGroups(currentState);
    });

    const chevron = document.createElement("span");
    chevron.className = `group-chevron${isExpanded ? " open" : ""}`;
    chevron.textContent = "▶";
    toggle.appendChild(chevron);

    const nameSpan = document.createElement("span");
    nameSpan.textContent = group.name;
    nameSpan.style.overflow = "hidden";
    nameSpan.style.textOverflow = "ellipsis";
    nameSpan.style.whiteSpace = "nowrap";
    toggle.appendChild(nameSpan);

    const countSpan = document.createElement("span");
    countSpan.className = "text-xs muted";
    countSpan.style.fontWeight = "500";
    countSpan.textContent = `(${group.domains.length})`;
    toggle.appendChild(countSpan);

    const status = document.createElement("span");
    if (group.mode === "permanent") {
      status.className = "badge badge-indigo";
      status.textContent = "Permanente";
    } else if (active && group.blockedUntil) {
      status.className = "badge badge-cyan";
      status.textContent = `⏱ ${formatRemainingTime(group.blockedUntil, now)}`;
    } else {
      status.className = "badge badge-muted";
      status.textContent = "Inactivo";
    }

    header.appendChild(toggle);
    header.appendChild(status);
    card.appendChild(header);

    const controls = document.createElement("div");
    controls.className = "chip-bar";

    if (!active) {
      for (const presetMinutes of [30, 60, 120]) {
        const label = presetMinutes < 60 ? `${presetMinutes}m` : `${presetMinutes / 60}h`;
        controls.appendChild(
          createChip(
            label,
            "chip-btn-cyan",
            async () => {
              const response = await chrome.runtime.sendMessage({
                type: "ACTIVATE_GROUP",
                groupId: group.id,
                mode: "timer",
                durationMinutes: presetMinutes
              });
              if (response?.ok) render(response.state);
            },
            `Activar bloqueo durante ${label}`
          )
        );
      }

      controls.appendChild(
        createChip("Permanente", "chip-btn-primary", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "ACTIVATE_GROUP",
            groupId: group.id,
            mode: "permanent"
          });
          if (response?.ok) render(response.state);
        })
      );

      controls.appendChild(
        createChip("Borrar", "", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "DELETE_GROUP_INACTIVE",
            groupId: group.id
          });
          if (response?.ok) render(response.state);
        })
      );
    } else if (group.mode === "timer") {
      controls.appendChild(
        createChip("+30m", "chip-btn-cyan", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "EXTEND_GROUP_TIMER",
            groupId: group.id,
            addMinutes: 30
          });
          if (response?.ok) render(response.state);
        })
      );

      controls.appendChild(
        createChip("Hacer perm.", "chip-btn-primary", async () => {
          const response = await chrome.runtime.sendMessage({
            type: "ACTIVATE_GROUP",
            groupId: group.id,
            mode: "permanent"
          });
          if (response?.ok) render(response.state);
        })
      );

      controls.appendChild(
        createChip("Desactivar", "chip-btn-danger", () =>
          openChallengeTab({ action: "deactivate_group", groupId: group.id })
        )
      );
    } else {
      controls.appendChild(
        createChip("Desactivar", "chip-btn-danger", () =>
          openChallengeTab({ action: "deactivate_group", groupId: group.id })
        )
      );
    }

    card.appendChild(controls);

    if (isExpanded) {
      const domainContainer = document.createElement("div");
      domainContainer.className = "stack-xs";

      if (group.domains.length === 0) {
        const emptyHint = document.createElement("div");
        emptyHint.className = "text-xs dim";
        emptyHint.style.padding = "4px 2px";
        emptyHint.textContent = "Sin páginas en este grupo todavía.";
        domainContainer.appendChild(emptyHint);
      } else {
        for (const domain of group.domains) {
          const row = document.createElement("div");
          row.className = "group-domain-row";

          const domainInfo = document.createElement("div");
          domainInfo.className = "stack-xs";
          domainInfo.style.gap = "2px";
          domainInfo.style.minWidth = "0";

          const domainLabel = document.createElement("span");
          domainLabel.className = "domain-name";
          domainLabel.style.fontSize = "12.5px";
          domainLabel.textContent = domain;
          domainInfo.appendChild(domainLabel);

          const unlocked = active && isDomainTemporarilyUnlocked(domain, state, now);
          if (unlocked) {
            const unlockBadge = document.createElement("span");
            unlockBadge.className = "badge badge-emerald";
            unlockBadge.style.width = "fit-content";
            unlockBadge.textContent = `Temporal · ${formatRemainingTime(state.unlocks[domain], now)}`;
            domainInfo.appendChild(unlockBadge);
          }

          const rowActions = document.createElement("div");
          rowActions.className = "row";
          rowActions.style.gap = "4px";

          if (unlocked) {
            const relockBtn = document.createElement("button");
            relockBtn.type = "button";
            relockBtn.className = "btn btn-emerald btn-sm";
            relockBtn.textContent = "Re-bloquear";
            relockBtn.addEventListener("click", async () => {
              const response = await chrome.runtime.sendMessage({ type: "RELOCK_DOMAIN", domain });
              if (response?.ok) render(response.state);
            });
            rowActions.appendChild(relockBtn);
          }

          const removeBtn = document.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "btn btn-ghost btn-sm";
          removeBtn.textContent = "Quitar";
          removeBtn.addEventListener("click", async () => {
            if (active) {
              openChallengeTab({ action: "remove", domain, groupId: group.id });
            } else {
              const response = await chrome.runtime.sendMessage({
                type: "REMOVE_DOMAIN_INACTIVE",
                domain,
                groupId: group.id
              });
              if (response?.ok) render(response.state);
            }
          });
          rowActions.appendChild(removeBtn);

          row.appendChild(domainInfo);
          row.appendChild(rowActions);
          domainContainer.appendChild(row);
        }
      }

      card.appendChild(domainContainer);
    }

    groupList.appendChild(card);
  }
}

function renderDailyLimits(state) {
  const entries = Object.entries(state.dailyLimits || {}).sort((a, b) => a[0].localeCompare(b[0]));
  limitCount.textContent = String(entries.length);
  limitList.textContent = "";

  if (entries.length === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent =
      "Sin límites diarios. Ejemplo: limita youtube.com a 30 min/día (al agotarlo solo podrás pedir máx. 5 min extra).";
    limitList.appendChild(emptyState);
    return;
  }

  const now = Date.now();

  for (const [domain, limitMinutes] of entries) {
    const usedMs = getDomainUsedTodayMs(domain, state, now);
    const limitMs = limitMinutes * 60_000;
    const remainingMs = getRemainingDailyQuotaMs(domain, state, now) ?? 0;
    const exhausted = isDomainQuotaExhausted(domain, state, now);
    const unlocked = exhausted && isDomainTemporarilyUnlocked(domain, state, now);
    const usedPercent = Math.min(100, Math.round((usedMs / limitMs) * 100));

    const card = document.createElement("div");
    card.className = "group-card";
    card.style.gap = "7px";

    const topRow = document.createElement("div");
    topRow.className = "row-between";

    const nameEl = document.createElement("span");
    nameEl.className = "domain-name";
    nameEl.textContent = domain;

    const statusBadgeEl = document.createElement("span");
    if (unlocked) {
      statusBadgeEl.className = "badge badge-emerald";
      statusBadgeEl.textContent = `Extra · ${formatRemainingTime(state.unlocks[domain], now)}`;
    } else if (exhausted) {
      statusBadgeEl.className = "badge badge-danger";
      statusBadgeEl.textContent = "Agotado hoy";
    } else {
      statusBadgeEl.className = "badge badge-cyan";
      statusBadgeEl.textContent = `Quedan ${formatDurationMs(remainingMs)}`;
    }

    topRow.appendChild(nameEl);
    topRow.appendChild(statusBadgeEl);
    card.appendChild(topRow);

    const track = document.createElement("div");
    track.className = "quota-track";
    const fill = document.createElement("div");
    fill.className = `quota-fill${exhausted ? " exhausted" : ""}`;
    fill.style.width = `${usedPercent}%`;
    track.appendChild(fill);
    card.appendChild(track);

    const bottomRow = document.createElement("div");
    bottomRow.className = "row-between";

    const usedMinutes = Math.min(limitMinutes, Math.floor(usedMs / 60_000));
    const usageText = document.createElement("span");
    usageText.className = "text-xs muted";
    usageText.textContent = `${usedMinutes} / ${limitMinutes} min usados hoy`;

    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.gap = "4px";

    if (unlocked) {
      const relockBtn = document.createElement("button");
      relockBtn.type = "button";
      relockBtn.className = "btn btn-emerald btn-sm";
      relockBtn.textContent = "Re-bloquear";
      relockBtn.addEventListener("click", async () => {
        const response = await chrome.runtime.sendMessage({ type: "RELOCK_DOMAIN", domain });
        if (response?.ok) render(response.state);
      });
      actions.appendChild(relockBtn);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-sm";
    removeBtn.textContent = "Quitar";
    removeBtn.addEventListener("click", () => {
      openChallengeTab({ action: "remove_limit", domain });
    });
    actions.appendChild(removeBtn);

    bottomRow.appendChild(usageText);
    bottomRow.appendChild(actions);
    card.appendChild(bottomRow);

    limitList.appendChild(card);
  }
}

function render(state) {
  currentState = state;
  const paused = isBlockerPaused(state);
  const activeGroupCount = (state.groups || []).filter((group) => isGroupActive(group)).length;
  const limitTotal = Object.keys(state.dailyLimits || {}).length;

  waitSummary.textContent = state.settings.hasPin
    ? `Espera: ${state.settings.waitSeconds}s · PIN activo`
    : `Espera: ${state.settings.waitSeconds}s · Sin PIN`;

  if (paused) {
    statusBadge.textContent = "En pausa";
    statusBadge.className = "badge badge-amber";
    pausedText.textContent = `Bloqueo pausado (${formatRemainingTime(state.pausedUntil)})`;
    pausedBanner.classList.remove("hidden");
    pauseBtn.classList.add("hidden");
  } else if (activeGroupCount > 0 || limitTotal > 0) {
    statusBadge.textContent =
      activeGroupCount > 0
        ? `${activeGroupCount} ${activeGroupCount === 1 ? "grupo" : "grupos"}`
        : `${limitTotal} ${limitTotal === 1 ? "límite" : "límites"}`;
    statusBadge.className = "badge badge-emerald";
    pausedBanner.classList.add("hidden");
    pauseBtn.classList.remove("hidden");
  } else {
    statusBadge.textContent = "Sin activos";
    statusBadge.className = "badge badge-muted";
    pausedBanner.classList.add("hidden");
    pauseBtn.classList.remove("hidden");
  }

  pinBanner.classList.toggle("hidden", state.settings.hasPin);

  renderGroupSelect(state);
  renderCurrentTabSection(state);
  renderGroups(state);
  renderDailyLimits(state);
}

async function init() {
  try {
    const [tabs, response] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.runtime.sendMessage({ type: "GET_STATE" })
    ]);

    activeTabDomain = normalizeDomain(tabs?.[0]?.url || "");
    if (activeTabDomain && !limitDomainInput.value) {
      limitDomainInput.placeholder = activeTabDomain;
    }
    if (response?.ok) render(response.state);
  } catch (err) {
    addError.textContent = err?.message || "No se pudo cargar el estado.";
  }
}

tabGroupsBtn.addEventListener("click", () => setActiveTab("groups"));
tabLimitsBtn.addEventListener("click", () => setActiveTab("limits"));

targetGroupSelect.addEventListener("change", () => {
  selectedGroupId = targetGroupSelect.value || null;
});

addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  addError.textContent = "";
  const domainText = domainInput.value.trim();
  if (!domainText) return;

  const response = await chrome.runtime.sendMessage({
    type: "ADD_DOMAIN",
    domain: domainText,
    groupId: selectedGroupId
  });
  if (!response?.ok) {
    addError.textContent = response?.error || "No se pudo añadir el dominio.";
    return;
  }

  domainInput.value = "";
  if (response.groupId) expandedGroups.add(response.groupId);
  render(response.state);
});

limitForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  limitError.textContent = "";
  const rawDomain = limitDomainInput.value.trim() || activeTabDomain || "";
  const domain = normalizeDomain(rawDomain);
  const minutes = parseDailyLimitMinutes(limitMinutesInput.value);

  if (!domain) {
    limitError.textContent = "Introduce un dominio válido (ej. youtube.com).";
    return;
  }
  if (!minutes) {
    limitError.textContent = "El límite debe estar entre 1 y 720 minutos.";
    return;
  }

  const response = await chrome.runtime.sendMessage({
    type: "SET_DAILY_LIMIT",
    domain,
    limitMinutes: minutes
  });
  if (!response?.ok) {
    if (response?.code === "LIMIT_PROTECTED") {
      openChallengeTab({ action: "increase_limit", domain, limitMinutes: String(minutes) });
      return;
    }
    limitError.textContent = response?.error || "No se pudo guardar el límite.";
    return;
  }

  limitDomainInput.value = "";
  render(response.state);
});

blockCurrentBtn.addEventListener("click", async () => {
  if (!activeTabDomain) return;
  const response = await chrome.runtime.sendMessage({
    type: "ADD_DOMAIN",
    domain: activeTabDomain,
    groupId: selectedGroupId
  });
  if (response?.ok) {
    if (response.groupId) expandedGroups.add(response.groupId);
    render(response.state);
  }
});

relockCurrentBtn.addEventListener("click", async () => {
  if (!activeTabDomain) return;
  const response = await chrome.runtime.sendMessage({
    type: "RELOCK_DOMAIN",
    domain: activeTabDomain
  });
  if (response?.ok) render(response.state);
});

toggleNewGroupBtn.addEventListener("click", () => {
  newGroupError.textContent = "";
  newGroupForm.classList.toggle("hidden");
  if (!newGroupForm.classList.contains("hidden")) {
    newGroupName.focus();
  }
});

cancelNewGroupBtn.addEventListener("click", () => {
  newGroupForm.classList.add("hidden");
  newGroupName.value = "";
  newGroupError.textContent = "";
});

newGroupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  newGroupError.textContent = "";
  const name = newGroupName.value.trim();
  if (!name) {
    newGroupError.textContent = "Escribe un nombre para el grupo.";
    return;
  }

  const selectedMode = newGroupMode.value;
  let mode = selectedMode;
  let durationMinutes;
  if (selectedMode.startsWith("timer:")) {
    mode = "timer";
    durationMinutes = Number.parseInt(selectedMode.split(":")[1], 10);
  }

  const response = await chrome.runtime.sendMessage({
    type: "CREATE_GROUP",
    name,
    mode,
    durationMinutes
  });
  if (!response?.ok) {
    newGroupError.textContent = response?.error || "No se pudo crear el grupo.";
    return;
  }

  newGroupName.value = "";
  newGroupForm.classList.add("hidden");
  selectedGroupId = response.groupId;
  expandedGroups.add(response.groupId);
  render(response.state);
});

resumeBtn.addEventListener("click", async () => {
  const response = await chrome.runtime.sendMessage({ type: "RESUME_BLOCKER" });
  if (response?.ok) render(response.state);
});

pauseBtn.addEventListener("click", () => {
  openChallengeTab({ action: "pause" });
});

setupPinBtn.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

optionsBtn.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

init();
