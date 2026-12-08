import {
  ALLOWED_PAUSE_DURATIONS,
  ALLOWED_QUOTA_EXTRA_DURATIONS,
  ALLOWED_UNLOCK_DURATIONS,
  DEFAULT_WAIT_SECONDS,
  PIN_RESET_WAIT_SECONDS,
  parseDailyLimitMinutes
} from "../lib/challenge.js";
import { normalizeDomain } from "../lib/domain.js";
import {
  getActiveGroupsForDomain,
  isDomainQuotaExhausted,
  isGroupActive
} from "../lib/rules.js";
import { formatRemainingTime } from "../lib/time.js";

const RING_CIRCUMFERENCE = 2 * Math.PI * 68;

const queryParams = new URLSearchParams(window.location.search);
const action = queryParams.get("action") || "unlock";
const domain = normalizeDomain(queryParams.get("domain") || "");
const groupId = queryParams.get("groupId") || null;
const requestedLimitMinutes = parseDailyLimitMinutes(queryParams.get("limitMinutes"));
let targetUrl = queryParams.get("target") || null;

const actionBadge = document.getElementById("action-badge");
const pageTitle = document.getElementById("page-title");
const pageSubtitle = document.getElementById("page-subtitle");
const targetDomainRow = document.getElementById("target-domain-row");
const targetDomainPill = document.getElementById("target-domain-pill");
const groupContextRow = document.getElementById("group-context-row");

const stepPills = [
  document.getElementById("step-pill-1"),
  document.getElementById("step-pill-2"),
  document.getElementById("step-pill-3")
];
const step2Label = document.getElementById("step-2-label");
const step3Label = document.getElementById("step-3-label");

const globalError = document.getElementById("global-error");
const panelStep1 = document.getElementById("panel-step-1");
const panelStep2 = document.getElementById("panel-step-2");
const panelStep3 = document.getElementById("panel-step-3");
const panelDone = document.getElementById("panel-done");
const secondaryFooter = document.getElementById("secondary-footer");

const ringProgress = document.getElementById("ring-progress");
const countdownSeconds = document.getElementById("countdown-seconds");
const countdownCaption = document.getElementById("countdown-caption");
const pauseNotice = document.getElementById("pause-notice");
const step1Hint = document.getElementById("step1-hint");
const backToWorkBtn = document.getElementById("back-to-work-btn");
const startChallengeBtn = document.getElementById("start-challenge-btn");

const pinForm = document.getElementById("pin-form");
const pinInput = document.getElementById("pin-input");
const togglePinVisibility = document.getElementById("toggle-pin-visibility");
const pinError = document.getElementById("pin-error");
const verifyPinBtn = document.getElementById("verify-pin-btn");

const noPinWarning = document.getElementById("no-pin-warning");
const step3PassedBanner = document.getElementById("step3-passed-banner");
const durationSection = document.getElementById("duration-section");
const durationLabel = document.getElementById("duration-label");
const durationGrid = document.getElementById("duration-grid");
const durationNote = document.getElementById("duration-note");
const confirmDescription = document.getElementById("confirm-description");
const completeBtn = document.getElementById("complete-btn");

const doneMessage = document.getElementById("done-message");
const doneCloseBtn = document.getElementById("done-close-btn");
const cancelBtn = document.getElementById("cancel-btn");

let requiredWaitSeconds = DEFAULT_WAIT_SECONDS;
let hasPin = false;
let challengeId = null;
let verifiedPin = "";
let targetGroup = null;
let quotaExhausted = false;
let currentDailyLimitMinutes = null;
let selectedDuration =
  action === "pause" ? ALLOWED_PAUSE_DURATIONS[0] : ALLOWED_UNLOCK_DURATIONS[0];

let countdownInterval = null;
let activeElapsedMs = 0;
let lastTickAt = 0;
let challengeStarted = false;

function showError(message) {
  if (!message) {
    globalError.classList.add("hidden");
    globalError.textContent = "";
    return;
  }
  globalError.textContent = message;
  globalError.classList.remove("hidden");
}

function closeCurrentTab() {
  // Chrome restricts window.close() on user-opened tabs, so use tabs.remove when available.
  if (chrome?.tabs?.getCurrent) {
    chrome.tabs.getCurrent((tab) => {
      if (tab?.id) chrome.tabs.remove(tab.id);
      else window.close();
    });
  } else {
    window.close();
  }
}

function setRing(fractionRemaining, ringState = "running") {
  const clamped = Math.max(0, Math.min(1, fractionRemaining));
  ringProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - clamped));
  ringProgress.classList.toggle("paused", ringState === "paused");
  ringProgress.classList.toggle("complete", ringState === "complete");
}

function updateStepper(activeStep) {
  stepPills.forEach((pill, index) => {
    const stepNumber = index + 1;
    pill.classList.remove("active", "done");
    if (stepNumber < activeStep) pill.classList.add("done");
    else if (stepNumber === activeStep) pill.classList.add("active");
  });
}

function renderContextBadges(groups, showQuotaBadge) {
  groupContextRow.textContent = "";
  const badges = [];
  const now = Date.now();

  if (showQuotaBadge && currentDailyLimitMinutes) {
    const quotaBadge = document.createElement("span");
    quotaBadge.className = "badge badge-amber";
    quotaBadge.textContent = `Límite diario agotado (${currentDailyLimitMinutes} min/día)`;
    badges.push(quotaBadge);
  }

  for (const group of groups || []) {
    const badge = document.createElement("span");
    if (group.mode === "timer" && group.blockedUntil && group.blockedUntil > now) {
      badge.className = "badge badge-cyan";
      badge.textContent = `Grupo «${group.name}» · ⏱ ${formatRemainingTime(group.blockedUntil, now)}`;
    } else if (group.mode === "permanent") {
      badge.className = "badge badge-indigo";
      badge.textContent = `Grupo «${group.name}» · Permanente`;
    } else {
      badge.className = "badge badge-muted";
      badge.textContent = `Grupo «${group.name}»`;
    }
    badges.push(badge);
  }

  if (badges.length === 0) {
    groupContextRow.classList.add("hidden");
    return;
  }
  badges.forEach((badge) => groupContextRow.appendChild(badge));
  groupContextRow.classList.remove("hidden");
}

function configureCopy() {
  if (domain) {
    targetDomainPill.textContent = domain;
    targetDomainRow.classList.remove("hidden");
  }

  const groupLabel = targetGroup ? `«${targetGroup.name}»` : "este grupo";

  switch (action) {
    case "remove":
      document.title = `FocusGuard — Quitar ${domain || "sitio"}`;
      actionBadge.textContent = "Protección de lista";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = targetGroup
        ? `¿Quitar sitio de ${groupLabel}?`
        : "¿Quitar sitio de tu lista de bloqueo?";
      pageSubtitle.textContent =
        "Para evitar cambios impulsivos en un grupo activo, debes superar los filtros de desbloqueo.";
      startChallengeBtn.textContent = "Iniciar verificación para quitar";
      step3Label.textContent = "Eliminar";
      confirmDescription.textContent = targetGroup
        ? `Al confirmar, ${domain} se eliminará del grupo ${groupLabel}.`
        : `Al confirmar, ${domain} dejará de estar bloqueado.`;
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = `Quitar ${domain || "sitio"}`;
      completeBtn.className = "btn btn-danger btn-lg btn-block";
      break;

    case "remove_limit":
      document.title = `FocusGuard — Quitar límite de ${domain || "sitio"}`;
      actionBadge.textContent = "Límite diario";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = `¿Quitar el límite diario de ${domain || "este sitio"}?`;
      pageSubtitle.textContent =
        "Supera los filtros para eliminar el límite de uso diario configurado.";
      startChallengeBtn.textContent = "Iniciar verificación";
      step3Label.textContent = "Eliminar";
      confirmDescription.textContent = `${domain} dejará de tener un límite diario de tiempo.`;
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = "Quitar límite diario";
      completeBtn.className = "btn btn-danger btn-lg btn-block";
      break;

    case "increase_limit":
      document.title = `FocusGuard — Ampliar límite de ${domain || "sitio"}`;
      actionBadge.textContent = "Límite diario";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = `¿Subir el límite de ${domain || "este sitio"} a ${requestedLimitMinutes || ""} min/día?`;
      pageSubtitle.textContent =
        "Aumentar un límite diario exige superar los filtros de seguridad.";
      startChallengeBtn.textContent = "Iniciar verificación";
      step3Label.textContent = "Ampliar";
      confirmDescription.textContent = `El nuevo límite diario de ${domain} será de ${requestedLimitMinutes} minutos.`;
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = `Subir a ${requestedLimitMinutes} min/día`;
      break;

    case "deactivate_group":
      document.title = `FocusGuard — Desactivar ${targetGroup?.name || "grupo"}`;
      actionBadge.textContent = "Grupo activo";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = `¿Desactivar el grupo ${groupLabel}?`;
      pageSubtitle.textContent =
        targetGroup?.mode === "timer" && targetGroup?.blockedUntil
          ? `Aún quedan ${formatRemainingTime(targetGroup.blockedUntil)} en el temporizador de este grupo. Supera los filtros si quieres detenerlo antes.`
          : "Este grupo está bloqueado de forma permanente. Supera los filtros para desactivarlo.";
      startChallengeBtn.textContent = "Iniciar verificación para desactivar";
      step3Label.textContent = "Desactivar";
      confirmDescription.textContent = `El grupo ${groupLabel} pasará a estado inactivo (sus páginas seguirán guardadas para futuras sesiones).`;
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = `Desactivar ${groupLabel}`;
      completeBtn.className = "btn btn-danger btn-lg btn-block";
      break;

    case "delete_group":
      document.title = `FocusGuard — Eliminar ${targetGroup?.name || "grupo"}`;
      actionBadge.textContent = "Grupo activo";
      actionBadge.className = "badge badge-danger";
      pageTitle.textContent = `¿Eliminar el grupo ${groupLabel}?`;
      pageSubtitle.textContent =
        "Este grupo está protegiendo tu sesión ahora mismo. Supera los filtros para eliminarlo por completo.";
      startChallengeBtn.textContent = "Iniciar verificación para eliminar";
      step3Label.textContent = "Eliminar";
      confirmDescription.textContent = `Se eliminará definitivamente el grupo ${groupLabel} y su lista de páginas.`;
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = `Eliminar ${groupLabel}`;
      completeBtn.className = "btn btn-danger btn-lg btn-block";
      break;

    case "pause":
      document.title = "FocusGuard — Pausar bloqueo";
      actionBadge.textContent = "Pausa temporal";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = "¿Pausar todo FocusGuard temporalmente?";
      pageSubtitle.textContent =
        "Supera los filtros para pausar temporalmente todos los grupos y límites activos.";
      startChallengeBtn.textContent = "Iniciar verificación para pausar";
      step3Label.textContent = "Duración";
      durationLabel.textContent = "Elige cuánto tiempo pausar el bloqueador";
      durationNote.textContent =
        "Al finalizar la pausa, FocusGuard reactivará automáticamente tus grupos y límites.";
      completeBtn.textContent = "Pausar bloqueador";
      break;

    case "settings":
      document.title = "FocusGuard — Desbloquear ajustes";
      actionBadge.textContent = "Ajustes protegidos";
      actionBadge.className = "badge badge-indigo";
      pageTitle.textContent = "Desbloquear edición de ajustes";
      pageSubtitle.textContent =
        "Supera los filtros para poder reducir el tiempo de espera o cambiar tu PIN.";
      startChallengeBtn.textContent = "Iniciar verificación de ajustes";
      step3Label.textContent = "Abrir ajustes";
      confirmDescription.textContent =
        "Se abrirá una ventana de edición de 5 minutos en la página de Configuración.";
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = "Desbloquear y volver a Configuración";
      break;

    case "reset_pin":
      document.title = "FocusGuard — Recuperación de PIN";
      actionBadge.textContent = "Recuperación de PIN";
      actionBadge.className = "badge badge-amber";
      pageTitle.textContent = "Restablecer PIN olvidado";
      pageSubtitle.textContent = `Si olvidaste tu PIN, puedes restablecerlo completando una espera activa extendida de ${PIN_RESET_WAIT_SECONDS} segundos.`;
      startChallengeBtn.textContent = `Iniciar espera de ${PIN_RESET_WAIT_SECONDS} segundos`;
      step2Label.textContent = "Omitido";
      step3Label.textContent = "Restablecer";
      confirmDescription.textContent =
        "Se eliminará el PIN anterior y te llevaremos a Configuración para crear uno nuevo.";
      confirmDescription.classList.remove("hidden");
      completeBtn.textContent = "Restablecer PIN ahora";
      break;

    case "unlock":
    default:
      document.title = `FocusGuard — ${domain || "Sitio bloqueado"}`;
      if (quotaExhausted) {
        actionBadge.textContent = "Límite agotado";
        actionBadge.className = "badge badge-amber";
        pageTitle.textContent = `Has agotado tu tiempo diario en ${domain || "este sitio"}`;
        pageSubtitle.textContent = `Ya has consumido tus ${currentDailyLimitMinutes || ""} minutos de hoy. Si necesitas entrar, solo puedes pedir un máximo de 5 minutos extra pasando los filtros.`;
        durationLabel.textContent = "Tiempo extra máximo tras superar el límite diario";
        completeBtn.textContent = "Desbloquear 5 min extra";
      } else {
        actionBadge.textContent = "Sitio bloqueado";
        actionBadge.className = "badge badge-indigo";
        pageTitle.textContent = domain
          ? `¿Seguro que quieres entrar a ${domain}?`
          : "Este sitio está bloqueado";
        pageSubtitle.textContent =
          "Has bloqueado esta página para proteger tu estudio. Supera los filtros si necesitas un acceso breve.";
        durationLabel.textContent = "Elige cuánto tiempo quieres desbloquearlo";
        completeBtn.textContent = "Desbloquear temporalmente";
      }
      startChallengeBtn.textContent = "Iniciar filtros de desbloqueo";
      step3Label.textContent = "Acceso";
      durationNote.textContent =
        "Al terminar el tiempo, la pestaña volverá a bloquearse automáticamente.";
      break;
  }
}

function renderDurationPicker(durationOptions) {
  durationSection.classList.remove("hidden");
  durationGrid.textContent = "";
  durationGrid.style.gridTemplateColumns = `repeat(${durationOptions.length}, 1fr)`;
  if (!durationOptions.includes(selectedDuration)) {
    selectedDuration = durationOptions[0];
  }

  for (const minutes of durationOptions) {
    const optionBtn = document.createElement("button");
    optionBtn.type = "button";
    optionBtn.className = `duration-option${minutes === selectedDuration ? " selected" : ""}`;
    optionBtn.dataset.minutes = String(minutes);

    const valueSpan = document.createElement("span");
    valueSpan.className = "duration-value";
    valueSpan.textContent = String(minutes);

    const unitSpan = document.createElement("span");
    unitSpan.className = "duration-unit";
    unitSpan.textContent = quotaExhausted ? "min extra (máx.)" : "minutos";

    optionBtn.appendChild(valueSpan);
    optionBtn.appendChild(unitSpan);

    optionBtn.addEventListener("click", () => {
      selectedDuration = minutes;
      for (const candidate of durationGrid.querySelectorAll(".duration-option")) {
        candidate.classList.toggle("selected", Number(candidate.dataset.minutes) === minutes);
      }
    });

    durationGrid.appendChild(optionBtn);
  }
}

function enterStep3() {
  panelStep1.classList.add("hidden");
  panelStep2.classList.add("hidden");
  panelStep3.classList.remove("hidden");
  secondaryFooter.classList.remove("hidden");
  updateStepper(3);

  const missingPin = !hasPin && action !== "reset_pin";
  noPinWarning.classList.toggle("hidden", !missingPin);
  step3PassedBanner.classList.toggle("hidden", missingPin);

  if (action === "unlock") {
    renderDurationPicker(
      quotaExhausted ? ALLOWED_QUOTA_EXTRA_DURATIONS : ALLOWED_UNLOCK_DURATIONS
    );
  } else if (action === "pause") {
    renderDurationPicker(ALLOWED_PAUSE_DURATIONS);
  }
}

function tickCountdown() {
  const now = performance.now();
  const deltaMs = Math.min(250, Math.max(0, now - lastTickAt));
  lastTickAt = now;

  const totalMs = requiredWaitSeconds * 1000;
  const tabIsFocused = document.visibilityState === "visible" && document.hasFocus();

  if (tabIsFocused) {
    activeElapsedMs = Math.min(totalMs, activeElapsedMs + deltaMs);
    pauseNotice.classList.add("hidden");
    const remainingMs = Math.max(0, totalMs - activeElapsedMs);
    countdownSeconds.textContent = String(Math.ceil(remainingMs / 1000));
    countdownCaption.textContent = remainingMs <= 1000 ? "segundo" : "segundos";
    setRing(remainingMs / totalMs, "running");

    if (activeElapsedMs >= totalMs) {
      clearInterval(countdownInterval);
      countdownInterval = null;
      setRing(0, "complete");
      countdownSeconds.textContent = "0";
      countdownCaption.textContent = "completado";
      pauseNotice.classList.add("hidden");

      if (hasPin && action !== "reset_pin") {
        panelStep1.classList.add("hidden");
        panelStep2.classList.remove("hidden");
        secondaryFooter.classList.remove("hidden");
        updateStepper(2);
        pinInput.focus();
      } else {
        enterStep3();
      }
    }
  } else {
    pauseNotice.classList.remove("hidden");
    const remainingMs = Math.max(0, totalMs - activeElapsedMs);
    setRing(remainingMs / totalMs, "paused");
    countdownCaption.textContent = "en pausa";
  }
}

async function startChallenge() {
  if (challengeStarted) return;
  showError("");
  startChallengeBtn.disabled = true;
  startChallengeBtn.textContent = "Iniciando…";

  const response = await chrome.runtime.sendMessage({
    type: "START_CHALLENGE",
    action,
    domain,
    groupId,
    limitMinutes: requestedLimitMinutes
  });

  if (!response?.ok) {
    startChallengeBtn.disabled = false;
    startChallengeBtn.textContent = "Reintentar";
    showError(response?.error || "No se pudo iniciar la verificación.");
    return;
  }

  challengeId = response.challengeId;
  requiredWaitSeconds = response.requiredWaitSeconds;
  hasPin = Boolean(response.hasPin);
  quotaExhausted = Boolean(response.quotaExhausted);
  if (response.dailyLimitMinutes) {
    currentDailyLimitMinutes = response.dailyLimitMinutes;
  }
  if (!targetUrl && response.targetUrl) {
    targetUrl = response.targetUrl;
  }

  challengeStarted = true;
  activeElapsedMs = 0;
  lastTickAt = performance.now();

  startChallengeBtn.classList.add("hidden");
  step1Hint.textContent = "Espera en esta pestaña hasta que el contador llegue a 0.";

  countdownSeconds.textContent = String(requiredWaitSeconds);
  setRing(1, "running");

  countdownInterval = setInterval(tickCountdown, 100);
}

pinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  pinError.textContent = "";
  showError("");

  const candidatePin = pinInput.value.trim();
  if (!candidatePin) {
    pinError.textContent = "Introduce tu PIN personal.";
    return;
  }

  verifyPinBtn.disabled = true;
  verifyPinBtn.textContent = "Verificando…";

  const response = await chrome.runtime.sendMessage({
    type: "VERIFY_PIN_STEP",
    challengeId,
    pin: candidatePin
  });

  if (!response?.ok) {
    pinError.textContent = response?.error || "PIN incorrecto.";
    if (response?.code === "INVALID_PIN") {
      let cooldownSeconds = 2;
      pinInput.disabled = true;
      verifyPinBtn.disabled = true;
      verifyPinBtn.textContent = `Espera ${cooldownSeconds}s…`;

      const cooldownTimer = setInterval(() => {
        cooldownSeconds -= 1;
        if (cooldownSeconds <= 0) {
          clearInterval(cooldownTimer);
          pinInput.disabled = false;
          verifyPinBtn.disabled = false;
          verifyPinBtn.textContent = "Verificar PIN";
          pinInput.value = "";
          pinInput.focus();
        } else {
          verifyPinBtn.textContent = `Espera ${cooldownSeconds}s…`;
        }
      }, 1000);
    } else {
      verifyPinBtn.disabled = false;
      verifyPinBtn.textContent = "Verificar PIN";
      showError(response?.error);
    }
    return;
  }

  verifiedPin = candidatePin;
  enterStep3();
});

togglePinVisibility.addEventListener("click", () => {
  const isVisible = pinInput.type === "text";
  pinInput.type = isVisible ? "password" : "text";
  togglePinVisibility.textContent = isVisible ? "Mostrar" : "Ocultar";
});

completeBtn.addEventListener("click", async () => {
  showError("");
  completeBtn.disabled = true;
  const previousLabel = completeBtn.textContent;
  completeBtn.textContent = "Aplicando…";

  const response = await chrome.runtime.sendMessage({
    type: "COMPLETE_CHALLENGE",
    challengeId,
    pin: verifiedPin,
    durationMinutes: selectedDuration,
    targetUrl
  });

  if (!response?.ok) {
    completeBtn.disabled = false;
    completeBtn.textContent = previousLabel;
    showError(response?.error || "No se pudo completar la acción.");
    return;
  }

  if (response.redirectUrl) {
    window.location.replace(response.redirectUrl);
    return;
  }

  panelStep3.classList.add("hidden");
  secondaryFooter.classList.add("hidden");
  panelDone.classList.remove("hidden");
  updateStepper(4);

  const groupLabel = targetGroup ? `«${targetGroup.name}»` : "el grupo";
  if (action === "remove") {
    doneMessage.textContent = targetGroup
      ? `Se ha eliminado ${domain} del grupo ${groupLabel}.`
      : `Se ha eliminado ${domain} de tu lista de bloqueo.`;
  } else if (action === "remove_limit") {
    doneMessage.textContent = `Se ha eliminado el límite diario de ${domain}.`;
  } else if (action === "increase_limit") {
    doneMessage.textContent = `Límite diario de ${domain} actualizado a ${requestedLimitMinutes} min/día.`;
  } else if (action === "deactivate_group") {
    doneMessage.textContent = `El grupo ${groupLabel} se ha desactivado.`;
  } else if (action === "delete_group") {
    doneMessage.textContent = `El grupo ${groupLabel} se ha eliminado.`;
  } else if (action === "pause") {
    doneMessage.textContent = `FocusGuard está en pausa durante ${selectedDuration} minutos.`;
  }
});

startChallengeBtn.addEventListener("click", startChallenge);
backToWorkBtn.addEventListener("click", closeCurrentTab);
cancelBtn.addEventListener("click", closeCurrentTab);
doneCloseBtn.addEventListener("click", closeCurrentTab);

window.addEventListener("visibilitychange", () => {
  if (challengeStarted && countdownInterval) tickCountdown();
});
window.addEventListener("blur", () => {
  if (challengeStarted && countdownInterval) tickCountdown();
});
window.addEventListener("focus", () => {
  if (challengeStarted && countdownInterval) {
    lastTickAt = performance.now();
    tickCountdown();
  }
});

async function init() {
  setRing(1, "running");

  try {
    const response = await chrome.runtime.sendMessage({ type: "GET_STATE" });
    if (response?.ok) {
      hasPin = Boolean(response.state.settings.hasPin);
      requiredWaitSeconds =
        action === "reset_pin"
          ? PIN_RESET_WAIT_SECONDS
          : response.state.settings.waitSeconds;
      countdownSeconds.textContent = String(requiredWaitSeconds);
      if (!hasPin && action !== "reset_pin") {
        step2Label.textContent = "Sin PIN";
      }

      if (domain) {
        currentDailyLimitMinutes = response.state.dailyLimits?.[domain] || null;
        quotaExhausted = isDomainQuotaExhausted(domain, response.state);
      }

      if (groupId) {
        targetGroup =
          (response.state.groups || []).find((group) => group.id === groupId) || null;
        if (targetGroup && isGroupActive(targetGroup)) {
          renderContextBadges([targetGroup], false);
        }
      } else if (action === "unlock" && domain) {
        renderContextBadges(
          getActiveGroupsForDomain(domain, response.state),
          quotaExhausted
        );
      }
    }
  } catch (err) {
    showError(err?.message || "Error al conectar con FocusGuard.");
  }

  configureCopy();

  if (
    (action === "unlock" || action === "remove" || action === "remove_limit" || action === "increase_limit") &&
    !domain
  ) {
    showError("No se especificó ningún dominio válido en la dirección.");
    startChallengeBtn.disabled = true;
  } else if ((action === "deactivate_group" || action === "delete_group") && !groupId) {
    showError("No se especificó ningún grupo válido.");
    startChallengeBtn.disabled = true;
  } else if (action === "increase_limit" && !requestedLimitMinutes) {
    showError("Duración de límite diario no válida.");
    startChallengeBtn.disabled = true;
  }
}

init();
