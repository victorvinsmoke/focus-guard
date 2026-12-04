const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Normalizes a user-provided URL or domain into a clean lowercase hostname
 * without a leading "www." prefix. Returns null if invalid.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizeDomain(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  let host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("www.") && host.length > 4) {
    host = host.slice(4);
  }

  if (!DOMAIN_REGEX.test(host)) {
    return null;
  }

  return host;
}

/**
 * Extracts a lowercase HTTP(S) hostname from a browser tab URL.
 * Returns null for chrome://, chrome-extension://, about:, file:, etc.
 *
 * @param {string} urlStr
 * @returns {string | null}
 */
export function extractHostname(urlStr) {
  if (typeof urlStr !== "string" || !urlStr) return null;
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
}

/**
 * Returns true if hostname matches blockedDomain exactly or is a subdomain of it.
 *
 * @param {string} hostname
 * @param {string} blockedDomain
 * @returns {boolean}
 */
export function matchesBlockedDomain(hostname, blockedDomain) {
  if (!hostname || !blockedDomain) return false;
  const h = hostname.toLowerCase().replace(/\.+$/, "");
  const b = blockedDomain.toLowerCase().replace(/\.+$/, "");
  return h === b || h.endsWith(`.${b}`);
}

/**
 * Finds the most specific blocked domain matching a given URL, or null.
 *
 * @param {string} urlStr
 * @param {string[]} blockedDomains
 * @returns {string | null}
 */
export function findMatchingBlockedDomain(urlStr, blockedDomains) {
  const host = extractHostname(urlStr);
  if (!host || !Array.isArray(blockedDomains)) return null;

  let bestMatch = null;
  for (const domain of blockedDomains) {
    if (matchesBlockedDomain(host, domain)) {
      if (!bestMatch || domain.length > bestMatch.length) {
        bestMatch = domain;
      }
    }
  }
  return bestMatch;
}
