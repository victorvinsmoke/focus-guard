export function isBlockerPaused(state, now = Date.now()) {
  return Boolean(state?.pausedUntil && state.pausedUntil > now);
}

export function isDomainTemporarilyUnlocked(domain, state, now = Date.now()) {
  const expiresAt = state?.unlocks?.[domain];
  return typeof expiresAt === "number" && expiresAt > now;
}

export function isGroupActive(group, now = Date.now()) {
  if (!group) return false;
  if (group.mode === "permanent") return true;
  if (group.mode === "timer") {
    return typeof group.blockedUntil === "number" && group.blockedUntil > now;
  }
  return false;
}

export function getActiveGroupsForDomain(domain, state, now = Date.now()) {
  if (!domain || !Array.isArray(state?.groups)) return [];
  return state.groups.filter(
    (group) => isGroupActive(group, now) && Array.isArray(group.domains) && group.domains.includes(domain)
  );
}

export function getActiveGroupDomains(state, now = Date.now()) {
  const activeDomains = new Set();
  if (Array.isArray(state?.groups)) {
    for (const group of state.groups) {
      if (!isGroupActive(group, now)) continue;
      for (const domain of group.domains || []) {
        activeDomains.add(domain);
      }
    }
  } else if (Array.isArray(state?.blockedDomains)) {
    for (const domain of state.blockedDomains) {
      activeDomains.add(domain);
    }
  }
  return Array.from(activeDomains).sort();
}

export function isDomainActivelyBlocked(domain, state, now = Date.now()) {
  if (!domain || isBlockerPaused(state, now)) return false;
  return getActiveGroupDomains(state, now).includes(domain) && !isDomainTemporarilyUnlocked(domain, state, now);
}

export function buildBlockingRules(state, now = Date.now()) {
  if (isBlockerPaused(state, now)) return [];

  const blockedDomains = getActiveGroupDomains(state, now).filter(
    (domain) => !isDomainTemporarilyUnlocked(domain, state, now)
  );

  return blockedDomains.map((domain, index) => ({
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
