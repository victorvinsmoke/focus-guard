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

// Serialize DNR rule replacements to avoid duplicate-ID errors on concurrent updates.
let syncQueue = Promise.resolve();

function buildBlockedPageUrl(domain, targetUrl = null) {
  const baseUrl = chrome.runtime.getURL("src/ui/blocked.html");
  const query = new URLSearchParams({ domain });
  if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
    query.set("target", targetUrl);
  }
  return `${baseUrl}?${query.toString()}`;
}

async function syncAlarms(state, now = Date.now()) {
  const existingAlarms = await chrome.alarms.getAll();
  const desiredAlarms = new Map();

  if (state.pausedUntil && state.pausedUntil > now) {
    desiredAlarms.set(ALARM_PAUSE_GLOBAL, state.pausedUntil);
  }

  for (const [domain, expiresAt] of Object.entries(state.unlocks || {})) {
    if (expiresAt > now) {
      desiredAlarms.set(`${ALARM_UNLOCK_PREFIX}${domain}`, expiresAt);
    }
  }

  for (const group of state.groups || []) {
    if (group.mode === "timer" && group.blockedUntil && group.blockedUntil > now) {
      desiredAlarms.set(`${ALARM_GROUP_PREFIX}${group.id}`, group.blockedUntil);
    }
  }

  for (const alarm of existingAlarms) {
    const isManaged =
      alarm.name === ALARM_PAUSE_GLOBAL ||
      alarm.name.startsWith(ALARM_UNLOCK_PREFIX) ||
      alarm.name.startsWith(ALARM_GROUP_PREFIX);
    if (isManaged && !desiredAlarms.has(alarm.name)) {
      await chrome.alarms.clear(alarm.name);
    }
  }

  for (const [name, when] of desiredAlarms.entries()) {
    await chrome.alarms.create(name, { when });
  }
}

async function syncBadge(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) {
    await chrome.action.setBadgeText({ text: "II" });
    await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
    return;
  }

  const activeUnlockCount = Object.values(state.unlocks || {}).filter(
    (expiresAt) => expiresAt > now
  ).length;
  if (activeUnlockCount > 0) {
    await chrome.action.setBadgeText({ text: String(activeUnlockCount) });
    await chrome.action.setBadgeBackgroundColor({ color: "#059669" });
    return;
  }

  const activeTimedGroupCount = (state.groups || []).filter(
    (group) => group.mode === "timer" && group.blockedUntil && group.blockedUntil > now
  ).length;
  if (activeTimedGroupCount > 0) {
    await chrome.action.setBadgeText({ text: `${activeTimedGroupCount}T` });
    await chrome.action.setBadgeBackgroundColor({ color: "#4f46e5" });
    return;
  }

  await chrome.action.setBadgeText({ text: "" });
}

async function enforceBlockedTabs(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) return;
  const activeDomains = getActiveGroupDomains(state, now);
  if (activeDomains.length === 0) return;

  const openTabs = await chrome.tabs.query({});
  for (const tab of openTabs) {
    if (!tab.id || !tab.url) continue;
    const matchedDomain = findMatchingBlockedDomain(tab.url, activeDomains);
    if (matchedDomain && isDomainActivelyBlocked(matchedDomain, state, now)) {
      await setTabTargetUrl(tab.id, tab.url);
      try {
        await chrome.tabs.update(tab.id, {
          url: buildBlockedPageUrl(matchedDomain, tab.url)
        });
      } catch {
        // Tab closed between query and update.
      }
    }
  }
}

function syncAll({ enforceTabs = false } = {}) {
  const runSync = async () => {
    const now = Date.now();
    const state = await saveState(await getState(now), now);

    const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existingRules.map((rule) => rule.id),
      addRules: buildBlockingRules(state, now)
    });

    await syncAlarms(state, now);
    await syncBadge(state, now);
    if (enforceTabs) {
      await enforceBlockedTabs(state, now);
    }
    return state;
  };

  syncQueue = syncQueue.then(runSync, runSync);
  return syncQueue;
}

chrome.runtime.onInstalled.addListener(() => {
  syncAll({ enforceTabs: true });
});

chrome.runtime.onStartup.addListener(() => {
  syncAll({ enforceTabs: true });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_PAUSE_GLOBAL || alarm.name.startsWith(ALARM_UNLOCK_PREFIX)) {
    syncAll({ enforceTabs: true });
  } else if (alarm.name.startsWith(ALARM_GROUP_PREFIX)) {
    syncAll({ enforceTabs: false });
  }
});

// Fallback for SPA route transitions that bypass main_frame DNR redirects.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url || !/^https?:\/\//i.test(changeInfo.url)) return;

  const now = Date.now();
  const state = await getState(now);
  const matchedDomain = findMatchingBlockedDomain(
    changeInfo.url,
    getActiveGroupDomains(state, now)
  );
  if (matchedDomain && isDomainActivelyBlocked(matchedDomain, state, now)) {
    await setTabTargetUrl(tabId, changeInfo.url);
    try {
      await chrome.tabs.update(tabId, {
        url: buildBlockedPageUrl(matchedDomain, changeInfo.url)
      });
    } catch {
      // Tab closed or already redirected.
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabTargetUrl(tabId);
});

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
      const groupName = sanitizeGroupName(message.name, "");
      if (!groupName) {
        return { ok: false, error: "Escribe un nombre para el grupo." };
      }

      const mode =
        message.mode === "permanent" || message.mode === "timer" || message.mode === "off"
          ? message.mode
          : "off";

      let blockedUntil = null;
      if (mode === "timer") {
        const timerMinutes = parseGroupTimerMinutes(message.durationMinutes);
        if (!timerMinutes) {
          return {
            ok: false,
            error: "El temporizador debe estar entre 5 minutos y 24 horas."
          };
        }
        blockedUntil = now + timerMinutes * 60 * 1000;
      }

      const createdGroup = {
        id: crypto.randomUUID(),
        name: groupName,
        domains: Array.isArray(message.domains) ? message.domains : [],
        mode,
        blockedUntil
      };

      const nextState = await updateState((current) => ({
        ...current,
        groups: [...current.groups, createdGroup]
      }));

      await syncAll({ enforceTabs: mode !== "off" });
      return {
        ok: true,
        groupId: createdGroup.id,
        state: toPublicState(nextState)
      };
    }

    case "RENAME_GROUP": {
      const groupName = sanitizeGroupName(message.name, "");
      if (!groupName) {
        return { ok: false, error: "El nombre del grupo no puede estar vacío." };
      }

      let matched = false;
      const nextState = await updateState((current) => ({
        ...current,
        groups: current.groups.map((group) => {
          if (group.id !== message.groupId) return group;
          matched = true;
          return { ...group, name: groupName };
        })
      }));

      if (!matched) return { ok: false, error: "Grupo no encontrado." };
      return { ok: true, state: toPublicState(nextState) };
    }

    case "ACTIVATE_GROUP": {
      const current = await getState(now);
      const targetGroup = current.groups.find((group) => group.id === message.groupId);
      if (!targetGroup) {
        return { ok: false, error: "Grupo no encontrado." };
      }

      const mode = message.mode;
      if (mode !== "permanent" && mode !== "timer") {
        return { ok: false, error: "Modo de activación inválido." };
      }

      let nextBlockedUntil = null;
      if (mode === "timer") {
        const timerMinutes = parseGroupTimerMinutes(message.durationMinutes);
        if (!timerMinutes) {
          return {
            ok: false,
            error: "El temporizador debe estar entre 5 minutos y 24 horas."
          };
        }
        nextBlockedUntil = now + timerMinutes * 60 * 1000;

        if (targetGroup.mode === "permanent") {
          return {
            ok: false,
            code: "GROUP_PROTECTED",
            error:
              "Este grupo es permanente. Desactívalo pasando los filtros antes de cambiarlo a temporizador."
          };
        }
        if (
          targetGroup.mode === "timer" &&
          targetGroup.blockedUntil &&
          nextBlockedUntil < targetGroup.blockedUntil
        ) {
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
        groups: state.groups.map((group) =>
          group.id === targetGroup.id
            ? { ...group, mode, blockedUntil: nextBlockedUntil }
            : group
        )
      }));

      await syncAll({ enforceTabs: true });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "EXTEND_GROUP_TIMER": {
      const addMinutes = Number.parseInt(message.addMinutes, 10);
      if (!Number.isFinite(addMinutes) || addMinutes < 5 || addMinutes > 240) {
        return { ok: false, error: "Incremento de tiempo inválido." };
      }

      const current = await getState(now);
      const targetGroup = current.groups.find((group) => group.id === message.groupId);
      if (
        !targetGroup ||
        targetGroup.mode !== "timer" ||
        !targetGroup.blockedUntil ||
        targetGroup.blockedUntil <= now
      ) {
        return { ok: false, error: "Este grupo no tiene un temporizador activo." };
      }

      const maxBlockedUntil = now + MAX_GROUP_TIMER_MINUTES * 60 * 1000;
      const extendedUntil = Math.min(
        maxBlockedUntil,
        targetGroup.blockedUntil + addMinutes * 60 * 1000
      );

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.map((group) =>
          group.id === targetGroup.id ? { ...group, blockedUntil: extendedUntil } : group
        )
      }));

      await syncAll({ enforceTabs: false });
      return { ok: true, state: toPublicState(nextState) };
    }

    case "DELETE_GROUP_INACTIVE": {
      const current = await getState(now);
      const targetGroup = current.groups.find((group) => group.id === message.groupId);
      if (!targetGroup) return { ok: false, error: "Grupo no encontrado." };

      if (isGroupActive(targetGroup, now)) {
        return {
          ok: false,
          code: "GROUP_PROTECTED",
          error: "Este grupo está activo. Debes superar los filtros para eliminarlo."
        };
      }

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.filter((group) => group.id !== targetGroup.id)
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

        const targetGroup =
          (targetGroupId && groups.find((group) => group.id === targetGroupId)) || groups[0];
        targetGroupId = targetGroup.id;
        targetWasActive = isGroupActive(targetGroup, now);

        groups = groups.map((group) => {
          if (group.id !== targetGroup.id) return group;
          return {
            ...group,
            domains: Array.from(new Set([...group.domains, domain]))
          };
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
      const targetGroup = current.groups.find((group) => group.id === message.groupId);
      if (!targetGroup) return { ok: false, error: "Grupo no encontrado." };

      if (isGroupActive(targetGroup, now)) {
        return {
          ok: false,
          code: "GROUP_PROTECTED",
          error: "El grupo está activo. Supera los filtros para quitar este dominio."
        };
      }

      const nextState = await updateState((state) => ({
        ...state,
        groups: state.groups.map((group) =>
          group.id === targetGroup.id
            ? { ...group, domains: group.domains.filter((entry) => entry !== domain) }
            : group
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
        const groups = current.groups.map((group) => ({
          ...group,
          domains: [...group.domains]
        }));

        if (Array.isArray(message.groups)) {
          for (const importedGroup of message.groups) {
            const name = sanitizeGroupName(importedGroup?.name, "Importado");
            const incomingDomains = Array.isArray(importedGroup?.domains)
              ? importedGroup.domains
              : [];
            let existingGroup = groups.find(
              (group) => group.name.toLowerCase() === name.toLowerCase()
            );

            if (!existingGroup) {
              existingGroup = {
                id: crypto.randomUUID(),
                name,
                domains: [],
                mode: importedGroup?.mode === "permanent" ? "permanent" : "off",
                blockedUntil: null
              };
              groups.push(existingGroup);
              addedGroups++;
            }

            const domainSet = new Set(existingGroup.domains);
            for (const rawDomain of incomingDomains) {
              const normalized = normalizeDomain(rawDomain);
              if (normalized && !domainSet.has(normalized)) {
                domainSet.add(normalized);
                addedCount++;
              }
            }
            existingGroup.domains = Array.from(domainSet);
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
          const targetGroup = groups[0];
          const domainSet = new Set(targetGroup.domains);
          for (const rawDomain of message.domains) {
            const normalized = normalizeDomain(rawDomain);
            if (normalized && !domainSet.has(normalized)) {
              domainSet.add(normalized);
              addedCount++;
            }
          }
          targetGroup.domains = Array.from(domainSet);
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

      const formatCheck = validatePinFormat(message.pin);
      if (!formatCheck.ok) return { ok: false, error: formatCheck.error };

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
      const sessionActive = isSettingsSessionActive(await getSettingsSessionUntil(), now);

      const nextWait =
        message.waitSeconds !== undefined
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
        const formatCheck = validatePinFormat(message.newPin);
        if (!formatCheck.ok) return { ok: false, error: formatCheck.error };
        const derived = await hashPin(message.newPin);
        pinHash = derived.hashHex;
        pinSalt = derived.saltHex;
      }

      const nextState = await updateState((state) => ({
        ...state,
        settings: { waitSeconds: nextWait, pinHash, pinSalt }
      }));

      return { ok: true, state: toPublicState(nextState) };
    }

    case "START_CHALLENGE": {
      const action = CHALLENGE_ACTIONS.has(message.action) ? message.action : "unlock";
      const domain = message.domain ? normalizeDomain(message.domain) : null;
      const groupId =
        typeof message.groupId === "string" && message.groupId ? message.groupId : null;
      const state = await getState(now);

      const challenge = createChallengeRecord({
        id: crypto.randomUUID(),
        action,
        domain,
        groupId,
        requiredWaitSeconds: getRequiredWaitSeconds(action, state.settings),
        now
      });
      await saveChallenge(challenge);

      const tabTargetUrl =
        action === "unlock" && sender?.tab?.id ? await getTabTargetUrl(sender.tab.id) : null;
      const targetGroup = groupId
        ? state.groups.find((group) => group.id === groupId) || null
        : null;
      const blockingGroups = domain ? getActiveGroupsForDomain(domain, state, now) : [];

      return {
        ok: true,
        challengeId: challenge.id,
        action: challenge.action,
        domain: challenge.domain,
        groupId: challenge.groupId,
        group: targetGroup,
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
        const pinMatches = await verifyPin(
          message.pin,
          state.settings.pinHash,
          state.settings.pinSalt
        );
        if (!pinMatches) {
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
        const pinMatches = await verifyPin(
          message.pin,
          state.settings.pinHash,
          state.settings.pinSalt
        );
        if (!pinMatches) {
          return { ok: false, code: "INVALID_PIN", error: "PIN o contraseña incorrectos." };
        }
      }

      let redirectUrl = null;

      if (challenge.action === "unlock") {
        if (!challenge.domain) {
          return { ok: false, error: "Falta el dominio a desbloquear." };
        }
        const unlockMinutes = Number.parseInt(message.durationMinutes, 10);
        if (!ALLOWED_UNLOCK_DURATIONS.includes(unlockMinutes)) {
          return { ok: false, error: "Duración de desbloqueo no válida." };
        }

        await updateState((current) => ({
          ...current,
          unlocks: {
            ...current.unlocks,
            [challenge.domain]: now + unlockMinutes * 60 * 1000
          }
        }));
        await syncAll({ enforceTabs: false });

        const storedTargetUrl = sender?.tab?.id ? await getTabTargetUrl(sender.tab.id) : null;
        if (sender?.tab?.id) {
          await clearTabTargetUrl(sender.tab.id);
        }

        const candidateUrl = message.targetUrl || storedTargetUrl;
        redirectUrl =
          candidateUrl && /^https?:\/\//i.test(candidateUrl)
            ? candidateUrl
            : `https://${challenge.domain}`;
      } else if (challenge.action === "remove") {
        if (!challenge.domain) {
          return { ok: false, error: "Falta el dominio a eliminar." };
        }
        await updateState((current) => ({
          ...current,
          groups: current.groups.map((group) => {
            if (challenge.groupId && group.id !== challenge.groupId) return group;
            return {
              ...group,
              domains: group.domains.filter((entry) => entry !== challenge.domain)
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
          groups: current.groups.map((group) =>
            group.id === challenge.groupId
              ? { ...group, mode: "off", blockedUntil: null }
              : group
          )
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "delete_group") {
        if (!challenge.groupId) {
          return { ok: false, error: "Falta el grupo a eliminar." };
        }
        await updateState((current) => ({
          ...current,
          groups: current.groups.filter((group) => group.id !== challenge.groupId)
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "pause") {
        const pauseMinutes = Number.parseInt(message.durationMinutes, 10);
        if (!ALLOWED_PAUSE_DURATIONS.includes(pauseMinutes)) {
          return { ok: false, error: "Duración de pausa no válida." };
        }
        await updateState((current) => ({
          ...current,
          pausedUntil: now + pauseMinutes * 60 * 1000
        }));
        await syncAll({ enforceTabs: false });
      } else if (challenge.action === "settings") {
        await setSettingsSessionUntil(now + SETTINGS_SESSION_TTL_MS);
        redirectUrl = chrome.runtime.getURL("src/ui/options.html?unlocked=1");
      } else if (challenge.action === "reset_pin") {
        await updateState((current) => ({
          ...current,
          settings: { ...current.settings, pinHash: null, pinSalt: null }
        }));
        await setSettingsSessionUntil(now + SETTINGS_SESSION_TTL_MS);
        redirectUrl = chrome.runtime.getURL("src/ui/options.html?recovered=1");
      }

      await deleteChallenge(challenge.id);
      const updatedState = await getState(Date.now());
      return {
        ok: true,
        action: challenge.action,
        redirectUrl,
        state: toPublicState(updatedState)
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
