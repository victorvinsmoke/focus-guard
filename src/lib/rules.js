/**
 * Returns true if the global blocker is currently paused.
 *
 * @param {{ pausedUntil?: number | null }} state
 * @param {number} [now]
 * @returns {boolean}
 */
export function isBlockerPaused(state, now = Date.now()) {
  return Boolean(state?.pausedUntil && state.pausedUntil > now);
}

/**
 * Returns true if a specific domain has an active temporary unlock.
 *
 * @param {string} domain
 * @param {{ unlocks?: Record<string, number> }} state
 * @param {number} [now]
 * @returns {boolean}
 */
export function isDomainTemporarilyUnlocked(domain, state, now = Date.now()) {
  const expiresAt = state?.unlocks?.[domain];
  return typeof expiresAt === "number" && expiresAt > now;
}

/**
 * Returns true if a block group is currently active (permanent or unexpired timer).
 *
 * @param {{ mode?: string, blockedUntil?: number | null }} group
 * @param {number} [now]
 * @returns {boolean}
 */
export function isGroupActive(group, now = Date.now()) {
  if (!group) return false;
  if (group.mode === "permanent") return true;
  if (group.mode === "timer") {
    return typeof group.blockedUntil === "number" && group.blockedUntil > now;
  }
  return false;
}

/**
 * Returns all currently active groups that contain a given domain.
 *
 * @param {string} domain
 * @param {{ groups?: Array<{ id: string, name: string, domains: string[], mode: string, blockedUntil: number | null }> }} state
 * @param {number} [now]
 */
export function getActiveGroupsForDomain(domain, state, now = Date.now()) {
  if (!domain || !Array.isArray(state?.groups)) return [];
  return state.groups.filter(
    (g) => isGroupActive(g, now) && Array.isArray(g.domains) && g.domains.includes(domain)
  );
}

/**
 * Returns sorted unique domains across all currently active groups
 * (or legacy blockedDomains if groups are absent).
 *
 * @param {{ groups?: Array<{ domains: string[], mode: string, blockedUntil: number | null }>, blockedDomains?: string[] }} state
 * @param {number} [now]
 * @returns {string[]}
 */
export function getActiveGroupDomains(state, now = Date.now()) {
  const set = new Set();
  if (Array.isArray(state?.groups)) {
    for (const group of state.groups) {
      if (!isGroupActive(group, now)) continue;
      for (const d of group.domains || []) {
        set.add(d);
      }
    }
  } else if (Array.isArray(state?.blockedDomains)) {
    for (const d of state.blockedDomains) {
      set.add(d);
    }
  }
  return Array.from(set).sort();
}

/**
 * Returns true if a domain should currently be blocked.
 *
 * @param {string} domain
 * @param {object} state
 * @param {number} [now]
 * @returns {boolean}
 */
export function isDomainActivelyBlocked(domain, state, now = Date.now()) {
  if (!domain || isBlockerPaused(state, now)) return false;
  const activeDomains = getActiveGroupDomains(state, now);
  if (!activeDomains.includes(domain)) {
    return false;
  }
  return !isDomainTemporarilyUnlocked(domain, state, now);
}

/**
 * Pure builder for Chrome declarativeNetRequest dynamic rules from extension state.
 *
 * @param {object} state
 * @param {number} [now]
 * @returns {Array<object>}
 */
export function buildBlockingRules(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) {
    return [];
  }

  const candidateDomains = getActiveGroupDomains(state, now);
  const activeDomains = candidateDomains.filter(
    (domain) => !isDomainTemporarilyUnlocked(domain, state, now)
  );

  return activeDomains.map((domain, index) => ({
    id: index + 1,
    priority: 1,
    action: {
      type: "redirect",
      redirect: {
        extensionPath: `/src/ui/blocked.html?domain=${encodeURIComponent(domain)}`
      }
    },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ["main_frame"]
    }
  }));
}
