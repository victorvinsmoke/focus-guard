import { clampWaitSeconds, DEFAULT_WAIT_SECONDS } from "./challenge.js";
import { normalizeDomain } from "./domain.js";

const STATE_KEY = "focusGuardState";
const CHALLENGES_KEY = "fgChallenges";
const TAB_TARGETS_KEY = "fgTabTargets";
const SETTINGS_SESSION_KEY = "fgSettingsSessionUntil";

export const DEFAULT_GROUP_ID = "general";
export const MAX_GROUP_NAME_LENGTH = 40;

export const DEFAULT_STATE = Object.freeze({
  groups: [
    {
      id: DEFAULT_GROUP_ID,
      name: "General",
      domains: [],
      mode: "permanent",
      blockedUntil: null
    }
  ],
  unlocks: {},
  pausedUntil: null,
  settings: {
    waitSeconds: DEFAULT_WAIT_SECONDS,
    pinHash: null,
    pinSalt: null
  }
});

function sanitizeDomainList(list) {
  const seen = new Set();
  const clean = [];
  if (Array.isArray(list)) {
    for (const item of list) {
      const normalized = normalizeDomain(item);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        clean.push(normalized);
      }
    }
  }
  clean.sort();
  return clean;
}

export function sanitizeGroupName(name, fallback = "Grupo") {
  if (typeof name !== "string") return fallback;
  const trimmed = name.trim().slice(0, MAX_GROUP_NAME_LENGTH);
  return trimmed || fallback;
}

function sanitizeGroup(raw, now, fallbackId) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const id =
    typeof obj.id === "string" && obj.id.trim().length > 0
      ? obj.id.trim()
      : fallbackId;
  const name = sanitizeGroupName(obj.name, "Grupo");
  const domains = sanitizeDomainList(obj.domains);

  let mode = "off";
  let blockedUntil = null;

  if (obj.mode === "permanent") {
    mode = "permanent";
  } else if (obj.mode === "timer") {
    if (
      typeof obj.blockedUntil === "number" &&
      Number.isFinite(obj.blockedUntil) &&
      obj.blockedUntil > now
    ) {
      mode = "timer";
      blockedUntil = obj.blockedUntil;
    } else {
      mode = "off";
      blockedUntil = null;
    }
  }

  return { id, name, domains, mode, blockedUntil };
}

/**
 * Normalizes, migrates legacy flat blockedDomains, and prunes expired timestamps.
 *
 * @param {any} raw
 * @param {number} [now]
 */
export function sanitizeState(raw, now = Date.now()) {
  const source = raw && typeof raw === "object" ? raw : {};

  let groups = [];
  if (Array.isArray(source.groups)) {
    const seenIds = new Set();
    source.groups.forEach((g, idx) => {
      const clean = sanitizeGroup(g, now, `group-${idx + 1}`);
      if (!seenIds.has(clean.id)) {
        seenIds.add(clean.id);
        groups.push(clean);
      }
    });
  } else if (Array.isArray(source.blockedDomains)) {
    // Migrate v1 flat blockedDomains into a permanent "General" group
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

  const allDomainsSet = new Set();
  for (const g of groups) {
    for (const d of g.domains) {
      allDomainsSet.add(d);
    }
  }

  const unlocks = {};
  if (source.unlocks && typeof source.unlocks === "object") {
    for (const [domain, expiresAt] of Object.entries(source.unlocks)) {
      if (
        allDomainsSet.has(domain) &&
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

  const rawSettings = source.settings && typeof source.settings === "object" ? source.settings : {};
  const hasValidPin =
    typeof rawSettings.pinHash === "string" &&
    rawSettings.pinHash.length > 0 &&
    typeof rawSettings.pinSalt === "string" &&
    rawSettings.pinSalt.length > 0;

  return {
    groups,
    unlocks,
    pausedUntil,
    settings: {
      waitSeconds: clampWaitSeconds(rawSettings.waitSeconds),
      pinHash: hasValidPin ? rawSettings.pinHash : null,
      pinSalt: hasValidPin ? rawSettings.pinSalt : null
    }
  };
}

/**
 * Strips sensitive cryptographic hashes before sending state to UI pages.
 *
 * @param {ReturnType<typeof sanitizeState>} state
 */
export function toPublicState(state) {
  const allDomains = new Set();
  const groups = state.groups.map((g) => {
    for (const d of g.domains) allDomains.add(d);
    return {
      id: g.id,
      name: g.name,
      domains: [...g.domains],
      mode: g.mode,
      blockedUntil: g.blockedUntil
    };
  });

  return {
    groups,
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
  const clean = sanitizeState(state, now);
  await chrome.storage.local.set({ [STATE_KEY]: clean });
  return clean;
}

export async function updateState(updater) {
  const current = await getState();
  const next = await updater(current);
  return saveState(next);
}

// --- Session Storage Helpers (survive MV3 service worker suspension) ---

async function getSessionMap(key) {
  const stored = await chrome.storage.session.get(key);
  const map = stored[key];
  return map && typeof map === "object" ? map : {};
}

export async function saveChallenge(record) {
  const map = await getSessionMap(CHALLENGES_KEY);
  const now = Date.now();
  for (const [id, entry] of Object.entries(map)) {
    if (!entry || now - entry.startedAt > 20 * 60 * 1000) {
      delete map[id];
    }
  }
  map[record.id] = record;
  await chrome.storage.session.set({ [CHALLENGES_KEY]: map });
}

export async function getChallenge(id) {
  if (!id) return null;
  const map = await getSessionMap(CHALLENGES_KEY);
  return map[id] || null;
}

export async function deleteChallenge(id) {
  if (!id) return;
  const map = await getSessionMap(CHALLENGES_KEY);
  if (id in map) {
    delete map[id];
    await chrome.storage.session.set({ [CHALLENGES_KEY]: map });
  }
}

export async function setTabTargetUrl(tabId, url) {
  if (typeof tabId !== "number" || !url) return;
  const map = await getSessionMap(TAB_TARGETS_KEY);
  map[String(tabId)] = { url, savedAt: Date.now() };
  const now = Date.now();
  for (const [k, v] of Object.entries(map)) {
    if (!v || now - v.savedAt > 30 * 60 * 1000) {
      delete map[k];
    }
  }
  await chrome.storage.session.set({ [TAB_TARGETS_KEY]: map });
}

export async function getTabTargetUrl(tabId) {
  if (typeof tabId !== "number") return null;
  const map = await getSessionMap(TAB_TARGETS_KEY);
  return map[String(tabId)]?.url || null;
}

export async function clearTabTargetUrl(tabId) {
  if (typeof tabId !== "number") return;
  const map = await getSessionMap(TAB_TARGETS_KEY);
  if (String(tabId) in map) {
    delete map[String(tabId)];
    await chrome.storage.session.set({ [TAB_TARGETS_KEY]: map });
  }
}

export async function setSettingsSessionUntil(expiresAt) {
  await chrome.storage.session.set({ [SETTINGS_SESSION_KEY]: expiresAt || null });
}

export async function getSettingsSessionUntil() {
  const stored = await chrome.storage.session.get(SETTINGS_SESSION_KEY);
  const val = stored[SETTINGS_SESSION_KEY];
  return typeof val === "number" ? val : null;
}
