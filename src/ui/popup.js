import { normalizeDomain } from "../lib/domain.js";
import {
  getActiveGroupDomains,
  isBlockerPaused,
  isDomainTemporarilyUnlocked,
  isGroupActive
} from "../lib/rules.js";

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

const groupCount = document.getElementById("group-count");
const toggleNewGroupBtn = document.getElementById("toggle-new-group-btn");
const newGroupForm = document.getElementById("new-group-form");
const newGroupName = document.getElementById("new-group-name");
const newGroupMode = document.getElementById("new-group-mode");
const newGroupError = document.getElementById("new-group-error");
const cancelNewGroupBtn = document.getElementById("cancel-new-group-btn");
const groupList = document.getElementById("group-list");

const pauseBtn = document.getElementById("pause-btn");
const optionsBtn = document.getElementById("options-btn");

let currentState = null;
let activeTabDomain = null;
let selectedGroupId = null;
const expandedGroups = new Set();

function formatRemaining(expiresAt) {
  const diffSec = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const totalMins = Math.ceil(diffSec / 60);
  if (totalMins < 60) return `${totalMins} min`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

async function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function openChallengeTab(params) {
  const qs = new URLSearchParams(params);
  const url = chrome.runtime.getURL(`src/ui/blocked.html?${qs.toString()}`);
  chrome.tabs.create({ url });
  window.close();
}

function renderGroupSelect(state) {
  const groups = state.groups || [];
  targetGroupSelect.textContent = "";

  if (groups.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "General";
    targetGroupSelect.appendChild(opt);
    selectedGroupId = null;
    return;
  }

  if (!selectedGroupId || !groups.some((g) => g.id === selectedGroupId)) {
    selectedGroupId = groups[0].id;
  }

  for (const g of groups) {
    const opt = document.createElement("option");
    opt.value = g.id;
    opt.textContent = g.name;
    if (g.id === selectedGroupId) opt.selected = true;
    targetGroupSelect.appendChild(opt);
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

  const activeDomains = getActiveGroupDomains(state);
  const isActivelyListed = activeDomains.includes(activeTabDomain);

  if (isActivelyListed && isDomainTemporarilyUnlocked(activeTabDomain, state)) {
    relockCurrentBtn.classList.remove("hidden");
    return;
  }

  if (isActivelyListed) {
    currentStatusPill.classList.remove("hidden");
    return;
  }

  blockCurrentBtn.classList.remove("hidden");
}

function createChip(label, cls, onClick, title = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `chip-btn ${cls}`.trim();
  btn.textContent = label;
  if (title) btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

function renderGroups(state) {
  const groups = state.groups || [];
  groupCount.textContent = String(groups.length);
  groupList.textContent = "";

  if (groups.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No hay grupos todavía. Crea uno con «+ Nuevo grupo».";
    groupList.appendChild(empty);
    return;
  }

  // Expand the first group automatically on initial load if none toggled yet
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

    // Header row: toggle + status badge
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

    const chev = document.createElement("span");
    chev.className = `group-chevron${isExpanded ? " open" : ""}`;
    chev.textContent = "▶";
    toggle.appendChild(chev);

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
      status.textContent = `⏱ ${formatRemaining(group.blockedUntil)}`;
    } else {
      status.className = "badge badge-muted";
      status.textContent = "Inactivo";
    }

    header.appendChild(toggle);
    header.appendChild(status);
    card.appendChild(header);

    // Quick timer/mode controls row
    const controls = document.createElement("div");
    controls.className = "chip-bar";

    if (!active) {
      for (const mins of [30, 60, 120]) {
        const label = mins < 60 ? `${mins}m` : `${mins / 60}h`;
        controls.appendChild(
          createChip(
            label,
            "chip-btn-cyan",
            async () => {
              const res = await sendMessage({
                type: "ACTIVATE_GROUP",
                groupId: group.id,
                mode: "timer",
                durationMinutes: mins
              });
              if (res?.ok) render(res.state);
            },
            `Activar bloqueo durante ${label}`
          )
        );
      }

      controls.appendChild(
        createChip(
          "Permanente",
          "chip-btn-primary",
          async () => {
            const res = await sendMessage({
              type: "ACTIVATE_GROUP",
              groupId: group.id,
              mode: "permanent"
            });
            if (res?.ok) render(res.state);
          },
          "Activar bloqueo permanente"
        )
      );

      controls.appendChild(
        createChip(
          "Borrar",
          "",
          async () => {
            const res = await sendMessage({
              type: "DELETE_GROUP_INACTIVE",
              groupId: group.id
            });
            if (res?.ok) render(res.state);
          },
          "Eliminar este grupo inactivo"
        )
      );
    } else if (group.mode === "timer") {
      controls.appendChild(
        createChip(
          "+30m",
          "chip-btn-cyan",
          async () => {
            const res = await sendMessage({
              type: "EXTEND_GROUP_TIMER",
              groupId: group.id,
              addMinutes: 30
            });
            if (res?.ok) render(res.state);
          },
          "Añadir 30 minutos al temporizador"
        )
      );

      controls.appendChild(
        createChip(
          "Hacer perm.",
          "chip-btn-primary",
          async () => {
            const res = await sendMessage({
              type: "ACTIVATE_GROUP",
              groupId: group.id,
              mode: "permanent"
            });
            if (res?.ok) render(res.state);
          },
          "Convertir en bloqueo permanente"
        )
      );

      controls.appendChild(
        createChip(
          "Desactivar",
          "chip-btn-danger",
          () => openChallengeTab({ action: "deactivate_group", groupId: group.id }),
          "Requiere superar los filtros"
        )
      );
    } else {
      controls.appendChild(
        createChip(
          "Desactivar",
          "chip-btn-danger",
          () => openChallengeTab({ action: "deactivate_group", groupId: group.id }),
          "Requiere superar los filtros"
        )
      );
    }

    card.appendChild(controls);

    // Collapsible domains inside group
    if (isExpanded) {
      const domWrap = document.createElement("div");
      domWrap.className = "stack-xs";

      if (group.domains.length === 0) {
        const emptyDom = document.createElement("div");
        emptyDom.className = "text-xs dim";
        emptyDom.style.padding = "4px 2px";
        emptyDom.textContent = "Sin páginas en este grupo todavía.";
        domWrap.appendChild(emptyDom);
      } else {
        for (const domain of group.domains) {
          const row = document.createElement("div");
          row.className = "group-domain-row";

          const left = document.createElement("div");
          left.className = "stack-xs";
          left.style.gap = "2px";
          left.style.minWidth = "0";

          const nameEl = document.createElement("span");
          nameEl.className = "domain-name";
          nameEl.style.fontSize = "12.5px";
          nameEl.textContent = domain;
          left.appendChild(nameEl);

          const unlocked = active && isDomainTemporarilyUnlocked(domain, state, now);
          if (unlocked) {
            const badge = document.createElement("span");
            badge.className = "badge badge-emerald";
            badge.style.width = "fit-content";
            badge.textContent = `Temporal · ${formatRemaining(state.unlocks[domain])}`;
            left.appendChild(badge);
          }

          const actions = document.createElement("div");
          actions.className = "row";
          actions.style.gap = "4px";

          if (unlocked) {
            const relockBtn = document.createElement("button");
            relockBtn.type = "button";
            relockBtn.className = "btn btn-emerald btn-sm";
            relockBtn.textContent = "Re-bloquear";
            relockBtn.addEventListener("click", async () => {
              const res = await sendMessage({ type: "RELOCK_DOMAIN", domain });
              if (res?.ok) render(res.state);
            });
            actions.appendChild(relockBtn);
          }

          const removeBtn = document.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "btn btn-ghost btn-sm";
          removeBtn.textContent = "Quitar";
          removeBtn.title = active
            ? "Requiere superar los filtros"
            : "Quitar del grupo inactivo";
          removeBtn.addEventListener("click", async () => {
            if (active) {
              openChallengeTab({ action: "remove", domain, groupId: group.id });
            } else {
              const res = await sendMessage({
                type: "REMOVE_DOMAIN_INACTIVE",
                domain,
                groupId: group.id
              });
              if (res?.ok) render(res.state);
            }
          });
          actions.appendChild(removeBtn);

          row.appendChild(left);
          row.appendChild(actions);
          domWrap.appendChild(row);
        }
      }

      card.appendChild(domWrap);
    }

    groupList.appendChild(card);
  }
}

function render(state) {
  currentState = state;
  const paused = isBlockerPaused(state);
  const activeGroupCount = (state.groups || []).filter((g) => isGroupActive(g)).length;

  waitSummary.textContent = state.settings.hasPin
    ? `Espera: ${state.settings.waitSeconds}s · PIN activo`
    : `Espera: ${state.settings.waitSeconds}s · Sin PIN`;

  if (paused) {
    statusBadge.textContent = "En pausa";
    statusBadge.className = "badge badge-amber";
    pausedText.textContent = `Bloqueo pausado (${formatRemaining(state.pausedUntil)})`;
    pausedBanner.classList.remove("hidden");
    pauseBtn.classList.add("hidden");
  } else if (activeGroupCount > 0) {
    statusBadge.textContent =
      activeGroupCount === 1 ? "1 grupo activo" : `${activeGroupCount} activos`;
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
}

async function init() {
  try {
    const [tabs, res] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      sendMessage({ type: "GET_STATE" })
    ]);

    const activeUrl = tabs?.[0]?.url || "";
    activeTabDomain = normalizeDomain(activeUrl);

    if (res?.ok) {
      render(res.state);
    }
  } catch (err) {
    addError.textContent = err?.message || "No se pudo cargar el estado.";
  }
}

targetGroupSelect.addEventListener("change", () => {
  selectedGroupId = targetGroupSelect.value || null;
});

addForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  addError.textContent = "";
  const raw = domainInput.value.trim();
  if (!raw) return;

  const res = await sendMessage({
    type: "ADD_DOMAIN",
    domain: raw,
    groupId: selectedGroupId
  });
  if (!res?.ok) {
    addError.textContent = res?.error || "No se pudo añadir el dominio.";
    return;
  }

  domainInput.value = "";
  if (res.groupId) expandedGroups.add(res.groupId);
  render(res.state);
});

blockCurrentBtn.addEventListener("click", async () => {
  if (!activeTabDomain) return;
  const res = await sendMessage({
    type: "ADD_DOMAIN",
    domain: activeTabDomain,
    groupId: selectedGroupId
  });
  if (res?.ok) {
    if (res.groupId) expandedGroups.add(res.groupId);
    render(res.state);
  }
});

relockCurrentBtn.addEventListener("click", async () => {
  if (!activeTabDomain) return;
  const res = await sendMessage({ type: "RELOCK_DOMAIN", domain: activeTabDomain });
  if (res?.ok) render(res.state);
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

newGroupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  newGroupError.textContent = "";
  const name = newGroupName.value.trim();
  if (!name) {
    newGroupError.textContent = "Escribe un nombre para el grupo.";
    return;
  }

  const rawMode = newGroupMode.value;
  let mode = rawMode;
  let durationMinutes;
  if (rawMode.startsWith("timer:")) {
    mode = "timer";
    durationMinutes = Number.parseInt(rawMode.split(":")[1], 10);
  }

  const res = await sendMessage({
    type: "CREATE_GROUP",
    name,
    mode,
    durationMinutes
  });
  if (!res?.ok) {
    newGroupError.textContent = res?.error || "No se pudo crear el grupo.";
    return;
  }

  newGroupName.value = "";
  newGroupForm.classList.add("hidden");
  selectedGroupId = res.groupId;
  expandedGroups.add(res.groupId);
  render(res.state);
});

resumeBtn.addEventListener("click", async () => {
  const res = await sendMessage({ type: "RESUME_BLOCKER" });
  if (res?.ok) render(res.state);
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
