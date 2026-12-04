const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeDomain(rawInput) {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  let parsedUrl;
  try {
    parsedUrl = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return null;
  }

  let hostname = parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");
  if (hostname.startsWith("www.") && hostname.length > 4) {
    hostname = hostname.slice(4);
  }

  return DOMAIN_REGEX.test(hostname) ? hostname : null;
}

export function extractHostname(urlString) {
  if (typeof urlString !== "string" || !urlString) return null;
  try {
    const parsedUrl = new URL(urlString);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return null;
    }
    return parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
}

export function matchesBlockedDomain(hostname, blockedDomain) {
  if (!hostname || !blockedDomain) return false;
  const normalizedHost = hostname.toLowerCase().replace(/\.+$/, "");
  const normalizedBlocked = blockedDomain.toLowerCase().replace(/\.+$/, "");
  return normalizedHost === normalizedBlocked || normalizedHost.endsWith(`.${normalizedBlocked}`);
}

export function findMatchingBlockedDomain(urlString, blockedDomains) {
  const hostname = extractHostname(urlString);
  if (!hostname || !Array.isArray(blockedDomains)) return null;

  let mostSpecificMatch = null;
  for (const domain of blockedDomains) {
    if (matchesBlockedDomain(hostname, domain)) {
      if (!mostSpecificMatch || domain.length > mostSpecificMatch.length) {
        mostSpecificMatch = domain;
      }
    }
  }
  return mostSpecificMatch;
}
