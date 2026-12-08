import { clampWaitSeconds, parseDailyLimitMinutes } from "./challenge.js";
import { normalizeDomain } from "./domain.js";
import { getLocalDateKey } from "./time.js";

const STATE_KEY = "focusGuardState";
const CHALLENGES_KEY = "fgChallenges";
const TAB_TARGETS_KEY = "fgTabTargets";
const SETTINGS_SESSION_KEY = "fgSettingsSessionUntil";
const QUOTA_SESSION_KEY = "fgActiveQuotaSession";

export const DEFAULT_GROUP_ID = "general";
export const MAX_GROUP_NAME_LENGTH = 40;

function sanitizeDomainList(rawDomains) {
  const uniqueDomains = new Set();
  if (Array.isArray(rawDomains)) {
    for (const rawDomain of rawDomains) {
      const normalized = normalizeDomain(rawDomain);
      if (normalized) uniqueDomains.add(normalized);
    }
  }
  return Array.from(uniqueDomains).sort();
}

export function sanitizeGroupName(rawName, fallback = "Grupo") {
  if (typeof rawName !== "string") return fallback;
  const trimmed = rawName.trim().slice(0, MAX_GROUP_NAME_LENGTH);
  return trimmed || fallback;
}

function sanitizeGroup(rawGroup, now, fallbackId) {
  const groupSource = rawGroup && typeof rawGroup === "object" ? rawGroup : {};
  const id =
    typeof groupSource.id === "string" && groupSource.id.trim().length > 0
      ? groupSource.id.trim()
      : fallbackId;
  const name = sanitizeGroupName(groupSource.name, "Grupo");
  const domains = sanitizeDomainList(groupSource.domains);

  let mode = "off";
  let blockedUntil = null;

  if (groupSource.mode === "permanent") {
    mode = "permanent";
  } else if (
    groupSource.mode === "timer" &&
    typeof groupSource.blockedUntil === "number" &&
    Number.isFinite(groupSource.blockedUntil) &&
    groupSource.blockedUntil > now
  ) {
    mode = "timer";
    blockedUntil = groupSource.blockedUntil;
  }

  return { id, name, domains, mode, blockedUntil };
}

export function sanitizeState(rawState, now = Date.now()) {
  const source = rawState && typeof rawState === "object" ? rawState : {};
  const todayKey = getLocalDateKey(now);

  let groups = [];
  if (Array.isArray(source.groups)) {
    const seenIds = new Set();
    source.groups.forEach((rawGroup, index) => {
      const sanitized = sanitizeGroup(rawGroup, now, `group-${index + 1}`);
      if (!seenIds.has(sanitized.id)) {
        seenIds.add(sanitized.id);
        groups.push(sanitized);
      }
    });
  } else if (Array.isArray(source.blockedDomains)) {
    // Migrate v1 flat blocklists into a permanent "General" group.
    groups = [
      {
        id: DEFAULT_GROUP_ID,
        name: "General",
        domains: sanitizeDomainList(source.blockedDomains),
        mode: "permanent",
        blockedUntil: null
      }
    ];
  } else {
    groups = [
      {
        id: DEFAULT_GROUP_ID,
        name: "General",
        domains: [],
        mode: "permanent",
        blockedUntil: null
      }
    ];
  }

  const dailyLimits = {};
  if (source.dailyLimits && typeof source.dailyLimits === "object") {
    for (const [rawDomain, rawMinutes] of Object.entries(source.dailyLimits)) {
      const normalized = normalizeDomain(rawDomain);
      const minutes = parseDailyLimitMinutes(rawMinutes);
      if (normalized && minutes) {
        dailyLimits[normalized] = minutes;
      }
    }
  }

  const usageDomains = {};
  if (
    source.dailyUsage &&
    typeof source.dailyUsage === "object" &&
    source.dailyUsage.date === todayKey &&
    source.dailyUsage.domains &&
    typeof source.dailyUsage.domains === "object"
  ) {
    for (const [domain, usedMs] of Object.entries(source.dailyUsage.domains)) {
      if (
        domain in dailyLimits &&
        typeof usedMs === "number" &&
        Number.isFinite(usedMs) &&
        usedMs > 0
      ) {
        usageDomains[domain] = Math.round(usedMs);
      }
    }
  }

  const knownDomains = new Set(Object.keys(dailyLimits));
  for (const group of groups) {
    for (const domain of group.domains) {
      knownDomains.add(domain);
    }
  }

  const unlocks = {};
  if (source.unlocks && typeof source.unlocks === "object") {
    for (const [domain, expiresAt] of Object.entries(source.unlocks)) {
      if (
        knownDomains.has(domain) &&
        typeof expiresAt === "number" &&
        Number.isFinite(expiresAt) &&
        expiresAt > now
      ) {
        unlocks[domain] = expiresAt;
      }
    }
  }

  const pausedUntil =
    typeof source.pausedUntil === "number" &&
    Number.isFinite(source.pausedUntil) &&
    source.pausedUntil > now
      ? source.pausedUntil
      : null;

  const rawSettings =
    source.settings && typeof source.settings === "object" ? source.settings : {};
  const hasValidPin =
    typeof rawSettings.pinHash === "string" &&
    rawSettings.pinHash.length > 0 &&
    typeof rawSettings.pinSalt === "string" &&
    rawSettings.pinSalt.length > 0;

  return {
    groups,
    dailyLimits,
    dailyUsage: {
      date: todayKey,
      domains: usageDomains
    },
    unlocks,
    pausedUntil,
    settings: {
      waitSeconds: clampWaitSeconds(rawSettings.waitSeconds),
      pinHash: hasValidPin ? rawSettings.pinHash : null,
      pinSalt: hasValidPin ? rawSettings.pinSalt : null
    }
  };
}

export function toPublicState(state) {
  const allDomains = new Set(Object.keys(state.dailyLimits || {}));
  const groups = state.groups.map((group) => {
    for (const domain of group.domains) allDomains.add(domain);
    return {
      id: group.id,
      name: group.name,
      domains: [...group.domains],
      mode: group.mode,
      blockedUntil: group.blockedUntil
    };
  });

  return {
    groups,
    dailyLimits: { ...(state.dailyLimits || {}) },
    dailyUsage: {
      date: state.dailyUsage?.date || getLocalDateKey(),
      domains: { ...(state.dailyUsage?.domains || {}) }
    },
    blockedDomains: Array.from(allDomains).sort(),
    unlocks: { ...state.unlocks },
    pausedUntil: state.pausedUntil,
    settings: {
      waitSeconds: state.settings.waitSeconds,
      hasPin: Boolean(state.settings.pinHash && state.settings.pinSalt)
    }
  };
}

export async function getState(now = Date.now()) {
  const stored = await chrome.storage.local.get(STATE_KEY);
  return sanitizeState(stored[STATE_KEY], now);
}

export async function saveState(state, now = Date.now()) {
  const sanitized = sanitizeState(state, now);
  await chrome.storage.local.set({ [STATE_KEY]: sanitized });
  return sanitized;
}

export async function updateState(updater) {
  const current = await getState();
  const updated = await updater(current);
  return saveState(updated);
}

// Session storage persists ephemeral challenge tokens, tab URLs, and active quota timer across MV3 suspension.
async function getSessionMap(storageKey) {
  const stored = await chrome.storage.session.get(storageKey);
  const map = stored[storageKey];
  return map && typeof map === "object" ? map : {};
}

export async function saveChallenge(challenge) {
  const challenges = await getSessionMap(CHALLENGES_KEY);
  const now = Date.now();
  for (const [id, entry] of Object.entries(challenges)) {
    if (!entry || now - entry.startedAt > 20 * 60 * 1000) {
      delete challenges[id];
    }
  }
  challenges[challenge.id] = challenge;
  await chrome.storage.session.set({ [CHALLENGES_KEY]: challenges });
}

export async function getChallenge(challengeId) {
  if (!challengeId) return null;
  const challenges = await getSessionMap(CHALLENGES_KEY);
  return challenges[challengeId] || null;
}

export async function deleteChallenge(challengeId) {
  if (!challengeId) return;
  const challenges = await getSessionMap(CHALLENGES_KEY);
  if (challengeId in challenges) {
    delete challenges[challengeId];
    await chrome.storage.session.set({ [CHALLENGES_KEY]: challenges });
  }
}

export async function setTabTargetUrl(tabId, url) {
  if (typeof tabId !== "number" || !url) return;
  const tabTargets = await getSessionMap(TAB_TARGETS_KEY);
  tabTargets[String(tabId)] = { url, savedAt: Date.now() };
  const now = Date.now();
  for (const [key, entry] of Object.entries(tabTargets)) {
    if (!entry || now - entry.savedAt > 30 * 60 * 1000) {
      delete tabTargets[key];
    }
  }
  await chrome.storage.session.set({ [TAB_TARGETS_KEY]: tabTargets });
}

export async function getTabTargetUrl(tabId) {
  if (typeof tabId !== "number") return null;
  const tabTargets = await getSessionMap(TAB_TARGETS_KEY);
  return tabTargets[String(tabId)]?.url || null;
}

export async function clearTabTargetUrl(tabId) {
  if (typeof tabId !== "number") return;
  const tabTargets = await getSessionMap(TAB_TARGETS_KEY);
  if (String(tabId) in tabTargets) {
    delete tabTargets[String(tabId)];
    await chrome.storage.session.set({ [TAB_TARGETS_KEY]: tabTargets });
  }
}

export async function setSettingsSessionUntil(expiresAt) {
  await chrome.storage.session.set({ [SETTINGS_SESSION_KEY]: expiresAt || null });
}

export async function getSettingsSessionUntil() {
  const stored = await chrome.storage.session.get(SETTINGS_SESSION_KEY);
  const expiresAt = stored[SETTINGS_SESSION_KEY];
  return typeof expiresAt === "number" ? expiresAt : null;
}

export async function setActiveQuotaSession(session) {
  await chrome.storage.session.set({ [QUOTA_SESSION_KEY]: session || null });
}

export async function getActiveQuotaSession() {
  const stored = await chrome.storage.session.get(QUOTA_SESSION_KEY);
  const session = stored[QUOTA_SESSION_KEY];
  return session && typeof session.domain === "string" && typeof session.startedAt === "number"
    ? session
    : null;
}
