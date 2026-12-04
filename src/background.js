import {
  ALLOWED_PAUSE_DURATIONS,
  ALLOWED_UNLOCK_DURATIONS,
  CHALLENGE_ACTIONS,
  MAX_GROUP_TIMER_MINUTES,
  SETTINGS_SESSION_TTL_MS,
  clampWaitSeconds,
  createChallengeRecord,
  getRequiredWaitSeconds,
  isSettingsSessionActive,
  parseGroupTimerMinutes,
  validateChallengeTiming
} from "./lib/challenge.js";
import { hashPin, validatePinFormat, verifyPin } from "./lib/crypto.js";
import { findMatchingBlockedDomain, normalizeDomain } from "./lib/domain.js";
import {
  buildBlockingRules,
  getActiveGroupDomains,
  getActiveGroupsForDomain,
  isBlockerPaused,
  isDomainActivelyBlocked,
  isGroupActive
} from "./lib/rules.js";
import {
  DEFAULT_GROUP_ID,
  clearTabTargetUrl,
  deleteChallenge,
  getChallenge,
  getSettingsSessionUntil,
  getState,
  getTabTargetUrl,
  sanitizeGroupName,
  saveChallenge,
  saveState,
  setSettingsSessionUntil,
  setTabTargetUrl,
  toPublicState,
  updateState
} from "./lib/storage.js";

const ALARM_UNLOCK_PREFIX = "unlock:";
const ALARM_GROUP_PREFIX = "group:";
const ALARM_PAUSE_GLOBAL = "pause:global";

let syncQueue = Promise.resolve();

function enqueueSync(fn) {
  syncQueue = syncQueue.then(fn, fn);
  return syncQueue;
}

function buildBlockedPageUrl(domain, targetUrl = null) {
  const base = chrome.runtime.getURL("src/ui/blocked.html");
  const params = new URLSearchParams({ domain });
  if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
    params.set("target", targetUrl);
  }
  return `${base}?${params.toString()}`;
}

async function syncAlarms(state, now = Date.now()) {
  const existing = await chrome.alarms.getAll();
  const desired = new Map();

  if (state.pausedUntil && state.pausedUntil > now) {
    desired.set(ALARM_PAUSE_GLOBAL, state.pausedUntil);
  }

  for (const [domain, expiresAt] of Object.entries(state.unlocks || {})) {
    if (expiresAt > now) {
      desired.set(`${ALARM_UNLOCK_PREFIX}${domain}`, expiresAt);
    }
  }

  for (const group of state.groups || []) {
    if (group.mode === "timer" && group.blockedUntil && group.blockedUntil > now) {
      desired.set(`${ALARM_GROUP_PREFIX}${group.id}`, group.blockedUntil);
    }
  }

  for (const alarm of existing) {
    const managed =
      alarm.name === ALARM_PAUSE_GLOBAL ||
      alarm.name.startsWith(ALARM_UNLOCK_PREFIX) ||
      alarm.name.startsWith(ALARM_GROUP_PREFIX);
    if (managed && !desired.has(alarm.name)) {
      await chrome.alarms.clear(alarm.name);
    }
  }

  for (const [name, when] of desired.entries()) {
    await chrome.alarms.create(name, { when });
  }
}

async function syncBadge(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) {
    await chrome.action.setBadgeText({ text: "II" });
    await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
    return;
  }

  const activeUnlocks = Object.values(state.unlocks || {}).filter((ts) => ts > now).length;
  if (activeUnlocks > 0) {
    await chrome.action.setBadgeText({ text: String(activeUnlocks) });
    await chrome.action.setBadgeBackgroundColor({ color: "#059669" });
    return;
  }

  const activeTimedGroups = (state.groups || []).filter(
    (g) => g.mode === "timer" && g.blockedUntil && g.blockedUntil > now
  ).length;
  if (activeTimedGroups > 0) {
    await chrome.action.setBadgeText({ text: `${activeTimedGroups}T` });
    await chrome.action.setBadgeBackgroundColor({ color: "#4f46e5" });
    return;
  }

  await chrome.action.setBadgeText({ text: "" });
}

async function syncBlockingRules(state, now = Date.now()) {
  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existingRules.map((rule) => rule.id);
  const addRules = buildBlockingRules(state, now);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules
  });
}

async function enforceBlockedTabs(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) return;
  const activeDomains = getActiveGroupDomains(state, now);
  if (activeDomains.length === 0) return;

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !tab.url) continue;
    const matched = findMatchingBlockedDomain(tab.url, activeDomains);
    if (matched && isDomainActivelyBlocked(matched, state, now)) {
      await setTabTargetUrl(tab.id, tab.url);
      try {
        await chrome.tabs.update(tab.id, {
          url: buildBlockedPageUrl(matched, tab.url)
        });
      } catch {
        // Tab may have been closed concurrently
      }
    }
  }
}

async function syncAll({ enforceTabs = false } = {}) {
  return enqueueSync(async () => {
    const now = Date.now();
    const state = await saveState(await getState(now), now);
    await syncBlockingRules(state, now);
    await syncAlarms(state, now);
    await syncBadge(state, now);
    if (enforceTabs) {
      await enforceBlockedTabs(state, now);
    }
    return state;
  });
}

// --- Lifecycle Listeners ---

chrome.runtime.onInstalled.addListener(() => {
  syncAll({ enforceTabs: true });
});

chrome.runtime.onStartup.addListener(() => {
  syncAll({ enforceTabs: true });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (
    alarm.name === ALARM_PAUSE_GLOBAL ||
    alarm.name.startsWith(ALARM_UNLOCK_PREFIX)
  ) {
    syncAll({ enforceTabs: true });
  } else if (alarm.name.startsWith(ALARM_GROUP_PREFIX)) {
    syncAll({ enforceTabs: false });
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url || !/^https?:\/\//i.test(changeInfo.url)) return;

  const now = Date.now();
  const state = await getState(now);
  const activeDomains = getActiveGroupDomains(state, now);
  const matched = findMatchingBlockedDomain(changeInfo.url, activeDomains);
  if (matched && isDomainActivelyBlocked(matched, state, now)) {
    await setTabTargetUrl(tabId, changeInfo.url);
    try {
      await chrome.tabs.update(tabId, {
        url: buildBlockedPageUrl(matched, changeInfo.url)
      });
    } catch {
      // Ignore if tab was closed or already redirected
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabTargetUrl(tabId);
});

// --- Message Handlers ---

async function handleMessage(message, sender) {
  const type = message?.type;
  const now = Date.now();

  switch (type) {
    case "GET_STATE": {
      const state = await getState(now);
      const settingsSessionUntil = await getSettingsSessionUntil();
      return {
        ok: true,
        state: toPublicState(state),
        settingsSessionUntil,
        settingsSessionActive: isSettingsSessionActive(settingsSessionUntil, now)
      };
    }

    case "CREATE_GROUP": {
      const name = sanitizeGroupName(message.name, "");
      if (!name) {
        return { ok: false, error: "Escribe un nombre para el grupo." };
      }

      const mode =
        message.mode === "permanent" || message.mode === "timer" || message.mode === "off"
          ? message.mode
          : "off";

      let blockedUntil = null;
      if (mode === "timer") {
        const mins = parseGroupTimerMinutes(message.durationMinutes);
        if (!mins) {
          return {
            ok: false,
            error: "El temporizador debe estar entre 5 minutos y 24 horas."
          };
        }
        blockedUntil = now + mins * 60 * 1000;
      }

      const incomingDomains = Array.isArray(message.domains) ? message.domains : [];
      const newGroup = {
        id: crypto.randomUUID(),
        name,
        domains: incomingDomains,
        mode,
        blockedUntil
      };

      const nextState = await updateState((current) => ({
        ...current,
        groups: [...current.groups, newGroup]
      }));

      await syncAll({ enforceTabs: mode !== "off" });
      return {
        ok: true,
        groupId: newGroup.id,
        state: toPublicState(nextState)
      };
    }

    case "RENAME_GROUP": {
      const name = sanitizeGroupName(message.name, "");
      if (!name) {
        return { ok: false, error: "El nombre del grupo no puede estar vacío." };
      }

      let found = false;
      const nextState = await updateState((current) => ({
        ...current,
        groups: current.groups.map((g) => {
          if (g.id !== message.groupId) return g;
          found = true;
          return { ...g, name };
        })
      }));

      if (!found) return { ok: false, error: "Grupo no encontrado." };
      return { ok: true, state: toPublicState(nextState) };
    }

    case "ACTIVATE_GROUP": {
      const current = await getState(now);
      const target = current.groups.find((g) => g.id === message.groupId);
      if (!target) {
        return { ok: false, error: "Grupo no encontrado." };
      }

      const mode = message.mode;
      if (mode !== "permanent" && mode !== "timer") {
        return { ok: false, error: "Modo de activación inválido." };
      }

      let nextBlockedUntil = null;
      if (mode === "timer") {
        const mins = parseGroupTimerMinutes(message.durationMinutes);
        if (!mins) {
          return {
            ok: false,
            error: "El temporizador debe estar entre 5 minutos y 24 horas."
          };
        }
        nextBlockedUntil = now + mins * 60 * 1000;

        if (target.mode === "permanent") {
          return {
            ok: false,
            code: "GROUP_PROTECTED",
            error:
              "Este grupo es permanente. Desactívalo pasando los filtros antes de cambiarlo a temporizador."
          };
        }
        if (target.mode === "timer" && target.blockedUntil && nextBlockedUntil < target.blockedUntil) {
          return {
            ok: false,
            code: "GROUP_PROTECTED",
            error:
              "No puedes acortar un temporizador activo sin superar los filtros. Sí puedes ampliarlo."
          };
        }
      }

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.map((g) =>
          g.id === target.id ? { ...g, mode, blockedUntil: nextBlockedUntil } : g
        )
      }));

      await syncAll({ enforceTabs: true });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "EXTEND_GROUP_TIMER": {
      const addMins = Number.parseInt(message.addMinutes, 10);
      if (!Number.isFinite(addMins) || addMins < 5 || addMins > 240) {
        return { ok: false, error: "Incremento de tiempo inválido." };
      }

      const current = await getState(now);
      const target = current.groups.find((g) => g.id === message.groupId);
      if (!target || target.mode !== "timer" || !target.blockedUntil || target.blockedUntil <= now) {
        return { ok: false, error: "Este grupo no tiene un temporizador activo." };
      }

      const maxUntil = now + MAX_GROUP_TIMER_MINUTES * 60 * 1000;
      const nextUntil = Math.min(maxUntil, target.blockedUntil + addMins * 60 * 1000);

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.map((g) =>
          g.id === target.id ? { ...g, blockedUntil: nextUntil } : g
        )
      }));

      await syncAll({ enforceTabs: false });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "DELETE_GROUP_INACTIVE": {
      const current = await getState(now);
      const target = current.groups.find((g) => g.id === message.groupId);
      if (!target) return { ok: false, error: "Grupo no encontrado." };

      if (isGroupActive(target, now)) {
        return {
          ok: false,
          code: "GROUP_PROTECTED",
          error: "Este grupo está activo. Debes superar los filtros para eliminarlo."
        };
      }

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.filter((g) => g.id !== target.id)
      }));

      await syncAll({ enforceTabs: false });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "ADD_DOMAIN": {
      const domain = normalizeDomain(message.domain);
      if (!domain) {
        return { ok: false, error: "Introduce un dominio válido (ej. youtube.com)." };
      }

      let targetGroupId = message.groupId || null;
      let targetWasActive = false;

      const nextState = await updateState((current) => {
        let groups = [...current.groups];
        if (groups.length === 0) {
          groups.push({
            id: DEFAULT_GROUP_ID,
            name: "General",
            domains: [],
            mode: "permanent",
            blockedUntil: null
          });
        }

        let target = targetGroupId
          ? groups.find((g) => g.id === targetGroupId)
          : groups[0];
        if (!target) {
          target = groups[0];
        }
        targetGroupId = target.id;
        targetWasActive = isGroupActive(target, now);

        groups = groups.map((g) => {
          if (g.id !== target.id) return g;
          const set = new Set(g.domains);
          set.add(domain);
          return { ...g, domains: Array.from(set) };
        });

        const unlocks = { ...current.unlocks };
        if (targetWasActive) {
          delete unlocks[domain];
        }

        return { ...current, groups, unlocks };
      });

      await syncAll({ enforceTabs: targetWasActive });
      return { ok: true, domain, groupId: targetGroupId, state: toPublicState(nextState) };
    }

    case "REMOVE_DOMAIN_INACTIVE": {
      const domain = normalizeDomain(message.domain);
      if (!domain) return { ok: false, error: "Dominio inválido." };

      const current = await getState(now);
      const target = current.groups.find((g) => g.id === message.groupId);
      if (!target) return { ok: false, error: "Grupo no encontrado." };

      if (isGroupActive(target, now)) {
        return {
          ok: false,
          code: "GROUP_PROTECTED",
          error: "El grupo está activo. Supera los filtros para quitar este dominio."
        };
      }

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.map((g) =>
          g.id === target.id
            ? { ...g, domains: g.domains.filter((d) => d !== domain) }
            : g
        )
      }));

      await syncAll({ enforceTabs: false });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "IMPORT_DOMAINS":
    case "IMPORT_DATA": {
      let addedCount = 0;
      let addedGroups = 0;

      const nextState = await updateState((current) => {
        let groups = current.groups.map((g) => ({ ...g, domains: [...g.domains] }));

        if (Array.isArray(message.groups)) {
          for (const rawG of message.groups) {
            const name = sanitizeGroupName(rawG?.name, "Importado");
            const incomingDomains = Array.isArray(rawG?.domains) ? rawG.domains : [];
            let existing = groups.find(
              (g) => g.name.toLowerCase() === name.toLowerCase()
            );

            if (!existing) {
              existing = {
                id: crypto.randomUUID(),
                name,
                domains: [],
                mode: rawG?.mode === "permanent" ? "permanent" : "off",
                blockedUntil: null
              };
              groups.push(existing);
              addedGroups++;
            }

            const set = new Set(existing.domains);
            for (const d of incomingDomains) {
              const norm = normalizeDomain(d);
              if (norm && !set.has(norm)) {
                set.add(norm);
                addedCount++;
              }
            }
            existing.domains = Array.from(set);
          }
        } else if (Array.isArray(message.domains)) {
          if (groups.length === 0) {
            groups.push({
              id: DEFAULT_GROUP_ID,
              name: "General",
              domains: [],
              mode: "permanent",
              blockedUntil: null
            });
            addedGroups++;
          }
          const target = groups[0];
          const set = new Set(target.domains);
          for (const d of message.domains) {
            const norm = normalizeDomain(d);
            if (norm && !set.has(norm)) {
              set.add(norm);
              addedCount++;
            }
          }
          target.domains = Array.from(set);
        }

        return { ...current, groups };
      });

      await syncAll({ enforceTabs: true });
      return { ok: true, addedCount, addedGroups, state: toPublicState(nextState) };
    }

    case "RELOCK_DOMAIN": {
      const domain = normalizeDomain(message.domain);
      if (!domain) return { ok: false, error: "Dominio inválido." };

      const nextState = await updateState((current) => {
        const unlocks = { ...current.unlocks };
        delete unlocks[domain];
        return { ...current, unlocks };
      });

      await syncAll({ enforceTabs: true });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "RESUME_BLOCKER": {
      const nextState = await updateState((current) => ({
        ...current,
        pausedUntil: null
      }));
      await syncAll({ enforceTabs: true });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "SET_INITIAL_PIN": {
      const current = await getState(now);
      if (current.settings.pinHash) {
        return {
          ok: false,
          error: "Ya existe un PIN configurado. Desbloquea los ajustes para cambiarlo."
        };
      }

      const check = validatePinFormat(message.pin);
      if (!check.ok) return { ok: false, error: check.error };

      const { hashHex, saltHex } = await hashPin(message.pin);
      const nextState = await updateState((state) => ({
        ...state,
        settings: {
          ...state.settings,
          pinHash: hashHex,
          pinSalt: saltHex
        }
      }));
      return { ok: true, state: toPublicState(nextState) };
    }

    case "UPDATE_SETTINGS": {
      const current = await getState(now);
      const sessionUntil = await getSettingsSessionUntil();
      const sessionActive = isSettingsSessionActive(sessionUntil, now);

      const wantsWaitChange = message.waitSeconds !== undefined;
      const nextWait = wantsWaitChange
        ? clampWaitSeconds(message.waitSeconds)
        : current.settings.waitSeconds;
      const isWeakeningWait = nextWait < current.settings.waitSeconds;
      const wantsPinChange = typeof message.newPin === "string" && message.newPin.length > 0;
      const wantsPinRemoval = message.removePin === true;

      const requiresSession =
        isWeakeningWait ||
        (wantsPinChange && Boolean(current.settings.pinHash)) ||
        (wantsPinRemoval && Boolean(current.settings.pinHash));

      if (requiresSession && !sessionActive) {
        return {
          ok: false,
          code: "SETTINGS_LOCKED",
          error: "Debes superar los filtros de seguridad antes de relajar estos ajustes."
        };
      }

      let pinHash = current.settings.pinHash;
      let pinSalt = current.settings.pinSalt;

      if (wantsPinRemoval) {
        pinHash = null;
        pinSalt = null;
      } else if (wantsPinChange) {
        const check = validatePinFormat(message.newPin);
        if (!check.ok) return { ok: false, error: check.error };
        const derived = await hashPin(message.newPin);
        pinHash = derived.hashHex;
        pinSalt = derived.saltHex;
      }

      const nextState = await updateState((state) => ({
        ...state,
        settings: {
          waitSeconds: nextWait,
          pinHash,
          pinSalt
        }
      }));

      return { ok: true, state: toPublicState(nextState) };
    }

    case "START_CHALLENGE": {
      const action = CHALLENGE_ACTIONS.has(message.action) ? message.action : "unlock";
      const domain = message.domain ? normalizeDomain(message.domain) : null;
      const groupId = typeof message.groupId === "string" && message.groupId ? message.groupId : null;
      const state = await getState(now);
      const requiredWaitSeconds = getRequiredWaitSeconds(action, state.settings);

      const challenge = createChallengeRecord({
        id: crypto.randomUUID(),
        action,
        domain,
        groupId,
        requiredWaitSeconds,
        now
      });
      await saveChallenge(challenge);

      const tabTargetUrl =
        action === "unlock" && sender?.tab?.id
          ? await getTabTargetUrl(sender.tab.id)
          : null;

      const group = groupId ? state.groups.find((g) => g.id === groupId) || null : null;
      const blockingGroups = domain ? getActiveGroupsForDomain(domain, state, now) : [];

      return {
        ok: true,
        challengeId: challenge.id,
        action: challenge.action,
        domain: challenge.domain,
        groupId: challenge.groupId,
        group,
        blockingGroups,
        requiredWaitSeconds: challenge.requiredWaitSeconds,
        hasPin: Boolean(state.settings.pinHash && state.settings.pinSalt),
        targetUrl: tabTargetUrl,
        state: toPublicState(state)
      };
    }

    case "VERIFY_PIN_STEP": {
      const challenge = await getChallenge(message.challengeId);
      const timing = validateChallengeTiming(challenge, now);
      if (!timing.ok) {
        return {
          ok: false,
          code: timing.reason,
          error:
            timing.reason === "TOO_FAST"
              ? "Aún no ha finalizado la cuenta atrás mínima."
              : "La sesión del reto ha caducado. Recarga la página para empezar de nuevo."
        };
      }

      const state = await getState(now);
      if (challenge.action !== "reset_pin" && state.settings.pinHash && state.settings.pinSalt) {
        const valid = await verifyPin(
          message.pin,
          state.settings.pinHash,
          state.settings.pinSalt
        );
        if (!valid) {
          return { ok: false, code: "INVALID_PIN", error: "PIN o contraseña incorrectos." };
        }
      }

      return { ok: true };
    }

    case "COMPLETE_CHALLENGE": {
      const challenge = await getChallenge(message.challengeId);
      const timing = validateChallengeTiming(challenge, now);
      if (!timing.ok) {
        return {
          ok: false,
          code: timing.reason,
          error:
            timing.reason === "TOO_FAST"
              ? "Debes completar toda la cuenta atrás antes de desbloquear."
              : "La sesión del reto ha caducado. Recarga la página e inténtalo de nuevo."
        };
      }

      const state = await getState(now);
      if (challenge.action !== "reset_pin" && state.settings.pinHash && state.settings.pinSalt) {
        const valid = await verifyPin(
          message.pin,
          state.settings.pinHash,
          state.settings.pinSalt
        );
        if (!valid) {
          return { ok: false, code: "INVALID_PIN", error: "PIN o contraseña incorrectos." };
        }
      }

      let redirectUrl = null;

      if (challenge.action === "unlock") {
        if (!challenge.domain) {
          return { ok: false, error: "Falta el dominio a desbloquear." };
        }
        const minutes = Number.parseInt(message.durationMinutes, 10);
        if (!ALLOWED_UNLOCK_DURATIONS.includes(minutes)) {
          return { ok: false, error: "Duración de desbloqueo no válida." };
        }

        const expiresAt = now + minutes * 60 * 1000;
        await updateState((current) => ({
          ...current,
          unlocks: {
            ...current.unlocks,
            [challenge.domain]: expiresAt
          }
        }));
        await syncAll({ enforceTabs: false });

        const storedTarget =
          sender?.tab?.id ? await getTabTargetUrl(sender.tab.id) : null;
        if (sender?.tab?.id) {
          await clearTabTargetUrl(sender.tab.id);
        }

        const candidate = message.targetUrl || storedTarget;
        if (candidate && /^https?:\/\//i.test(candidate)) {
          redirectUrl = candidate;
        } else {
          redirectUrl = `https://${challenge.domain}`;
        }
      } else if (challenge.action === "remove") {
        if (!challenge.domain) {
          return { ok: false, error: "Falta el dominio a eliminar." };
        }
        await updateState((current) => ({
          ...current,
          groups: current.groups.map((g) => {
            if (challenge.groupId && g.id !== challenge.groupId) return g;
            return {
              ...g,
              domains: g.domains.filter((d) => d !== challenge.domain)
            };
          })
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "deactivate_group") {
        if (!challenge.groupId) {
          return { ok: false, error: "Falta el grupo a desactivar." };
        }
        await updateState((current) => ({
          ...current,
          groups: current.groups.map((g) =>
            g.id === challenge.groupId
              ? { ...g, mode: "off", blockedUntil: null }
              : g
          )
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "delete_group") {
        if (!challenge.groupId) {
          return { ok: false, error: "Falta el grupo a eliminar." };
        }
        await updateState((current) => ({
          ...current,
          groups: current.groups.filter((g) => g.id !== challenge.groupId)
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "pause") {
        const minutes = Number.parseInt(message.durationMinutes, 10);
        if (!ALLOWED_PAUSE_DURATIONS.includes(minutes)) {
          return { ok: false, error: "Duración de pausa no válida." };
        }
        await updateState((current) => ({
          ...current,
          pausedUntil: now + minutes * 60 * 1000
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "settings") {
        await setSettingsSessionUntil(now + SETTINGS_SESSION_TTL_MS);
        redirectUrl = chrome.runtime.getURL("src/ui/options.html?unlocked=1");
      } else if (challenge.action === "reset_pin") {
        await updateState((current) => ({
          ...current,
          settings: {
            ...current.settings,
            pinHash: null,
            pinSalt: null
          }
        }));
        await setSettingsSessionUntil(now + SETTINGS_SESSION_TTL_MS);
        redirectUrl = chrome.runtime.getURL("src/ui/options.html?recovered=1");
      }

      await deleteChallenge(challenge.id);
      const updated = await getState(Date.now());
      return {
        ok: true,
        action: challenge.action,
        redirectUrl,
        state: toPublicState(updated)
      };
    }

    default:
      return { ok: false, error: `Tipo de mensaje no soportado: ${type}` };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err?.message || "Error interno de FocusGuard." });
    });
  return true;
});
