package com.focusguard.app.core

import java.net.URI
import java.util.Locale

object DomainMatcher {
    private val DOMAIN_REGEX = Regex(
        "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
    )
    private val SCHEME_REGEX = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")

    fun normalizeDomain(rawInput: String?): String? {
        if (rawInput == null) return null
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null

        val candidate = if (SCHEME_REGEX.containsMatchIn(trimmed)) trimmed else "https://$trimmed"
        val uri = runCatching { URI(candidate) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return null

        var host = uri.host?.lowercase(Locale.ROOT)?.trimEnd('.') ?: return null
        if (host.startsWith("www.") && host.length > 4) {
            host = host.removePrefix("www.")
        }
        return if (DOMAIN_REGEX.matches(host)) host else null
    }

    /**
     * Extracts a lowercase domain from browser URL bar text (which often omits https://
     * or includes paths/queries like "m.youtube.com/watch?v=...").
     */
    fun extractHostFromBrowserBar(barText: String?): String? {
        if (barText.isNullOrBlank()) return null
        val trimmed = barText.trim()
        // Ignore search queries containing spaces or browser-internal pages.
        if (trimmed.any { it.isWhitespace() }) return null
        if (trimmed.startsWith("chrome://", ignoreCase = true) ||
            trimmed.startsWith("about:", ignoreCase = true) ||
            trimmed.startsWith("edge://", ignoreCase = true)
        ) {
            return null
        }

        val candidate = if (SCHEME_REGEX.containsMatchIn(trimmed)) trimmed else "https://$trimmed"
        val uri = runCatching { URI(candidate) }.getOrNull() ?: return null
        val host = uri.host?.lowercase(Locale.ROOT)?.trimEnd('.') ?: return null
        return if (DOMAIN_REGEX.matches(host)) host else null
    }

    fun matchesBlockedDomain(hostname: String, blockedDomain: String): Boolean {
        if (hostname.isEmpty() || blockedDomain.isEmpty()) return false
        val host = hostname.lowercase(Locale.ROOT).trimEnd('.')
        val blocked = blockedDomain.lowercase(Locale.ROOT).trimEnd('.')
        return host == blocked || host.endsWith(".$blocked")
    }

    fun findMatchingDomain(browserBarText: String?, blockedDomains: Collection<String>): String? {
        if (blockedDomains.isEmpty()) return null
        val host = extractHostFromBrowserBar(browserBarText) ?: return null
        var bestMatch: String? = null
        for (domain in blockedDomains) {
            if (matchesBlockedDomain(host, domain)) {
                if (bestMatch == null || domain.length > bestMatch.length) {
                    bestMatch = domain
                }
            }
        }
        return bestMatch
    }
}
