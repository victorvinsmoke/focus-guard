package com.focusguard.app.core

import com.focusguard.app.model.BlockGroup
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import java.time.Instant
import java.time.ZoneId
import kotlin.math.ceil

object BlockEngine {
    fun localDateKey(nowMs: Long = System.currentTimeMillis()): String =
        Instant.ofEpochMilli(nowMs).atZone(ZoneId.systemDefault()).toLocalDate().toString()

    fun isPaused(state: FocusState, nowMs: Long = System.currentTimeMillis()): Boolean =
        state.pausedUntilMs != null && state.pausedUntilMs > nowMs

    fun isGroupActive(group: BlockGroup, nowMs: Long = System.currentTimeMillis()): Boolean =
        when (group.mode) {
            GroupMode.PERMANENT -> true
            GroupMode.TIMER -> group.blockedUntilMs != null && group.blockedUntilMs > nowMs
            GroupMode.OFF -> false
        }

    fun isAppTemporarilyUnlocked(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val expiresAt = state.appUnlocks[packageName] ?: return false
        return expiresAt > nowMs
    }

    fun isDomainTemporarilyUnlocked(
        domain: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val expiresAt = state.domainUnlocks[domain] ?: return false
        return expiresAt > nowMs
    }

    fun appUsedTodayMs(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Long {
        if (state.usageDateKey != localDateKey(nowMs)) return 0L
        return (state.appDailyUsageMs[packageName] ?: 0L).coerceAtLeast(0L)
    }

    fun domainUsedTodayMs(
        domain: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Long {
        if (state.usageDateKey != localDateKey(nowMs)) return 0L
        return (state.domainDailyUsageMs[domain] ?: 0L).coerceAtLeast(0L)
    }

    fun remainingAppQuotaMs(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Long? {
        val limitMinutes = state.appDailyLimits[packageName] ?: return null
        val limitMs = limitMinutes * 60_000L
        return (limitMs - appUsedTodayMs(packageName, state, nowMs)).coerceAtLeast(0L)
    }

    fun remainingDomainQuotaMs(
        domain: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Long? {
        val limitMinutes = state.domainDailyLimits[domain] ?: return null
        val limitMs = limitMinutes * 60_000L
        return (limitMs - domainUsedTodayMs(domain, state, nowMs)).coerceAtLeast(0L)
    }

    fun isAppQuotaExhausted(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val remaining = remainingAppQuotaMs(packageName, state, nowMs)
        return remaining != null && remaining <= 0L
    }

    fun isDomainQuotaExhausted(
        domain: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val remaining = remainingDomainQuotaMs(domain, state, nowMs)
        return remaining != null && remaining <= 0L
    }

    fun activeDomains(state: FocusState, nowMs: Long = System.currentTimeMillis()): Set<String> {
        if (isPaused(state, nowMs)) return emptySet()
        val result = HashSet<String>()
        for (group in state.groups) {
            if (isGroupActive(group, nowMs)) {
                result.addAll(group.domains)
            }
        }
        for (domain in state.domainDailyLimits.keys) {
            if (isDomainQuotaExhausted(domain, state, nowMs)) {
                result.add(domain)
            }
        }
        return result
    }

    fun hasAnyActiveRule(state: FocusState, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isPaused(state, nowMs)) return false
        if (state.appDailyLimits.isNotEmpty() || state.domainDailyLimits.isNotEmpty()) return true
        return state.groups.any { group ->
            isGroupActive(group, nowMs) && (group.apps.isNotEmpty() || group.domains.isNotEmpty())
        }
    }

    fun hasAnyDomainWatch(state: FocusState, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isPaused(state, nowMs)) return false
        if (state.domainDailyLimits.isNotEmpty()) return true
        return state.groups.any { isGroupActive(it, nowMs) && it.domains.isNotEmpty() }
    }

    fun blockingGroupsForApp(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): List<BlockGroup> =
        state.groups.filter { isGroupActive(it, nowMs) && packageName in it.apps }

    fun blockingGroupsForDomain(
        domain: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): List<BlockGroup> =
        state.groups.filter { isGroupActive(it, nowMs) && domain in it.domains }

    fun isAppActivelyBlocked(
        packageName: String,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        if (isPaused(state, nowMs)) return false
        if (isAppTemporarilyUnlocked(packageName, state, nowMs)) return false
        if (isAppQuotaExhausted(packageName, state, nowMs)) return true
        return state.groups.any { isGroupActive(it, nowMs) && packageName in it.apps }
    }

    fun findBlockedDomainInBrowserBar(
        browserBarText: String?,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): String? {
        if (isPaused(state, nowMs)) return null
        val active = activeDomains(state, nowMs)
        if (active.isEmpty()) return null
        val matched = DomainMatcher.findMatchingDomain(browserBarText, active) ?: return null
        return if (isDomainTemporarilyUnlocked(matched, state, nowMs)) null else matched
    }

    fun findLimitedDomainInBrowserBar(
        browserBarText: String?,
        state: FocusState,
        nowMs: Long = System.currentTimeMillis()
    ): String? {
        if (isPaused(state, nowMs) || state.domainDailyLimits.isEmpty()) return null
        return DomainMatcher.findMatchingDomain(browserBarText, state.domainDailyLimits.keys)
    }

    fun canActivateWithoutChallenge(
        group: BlockGroup,
        targetMode: GroupMode,
        durationMinutes: Int?,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        if (targetMode == GroupMode.PERMANENT) return true
        if (targetMode == GroupMode.OFF) return !isGroupActive(group, nowMs)

        val mins = durationMinutes ?: return false
        if (mins !in FocusState.MIN_TIMER_MINUTES..FocusState.MAX_TIMER_MINUTES) return false
        val targetUntil = nowMs + mins * 60_000L

        return when (group.mode) {
            GroupMode.OFF -> true
            GroupMode.PERMANENT -> false
            GroupMode.TIMER -> {
                val currentUntil = group.blockedUntilMs
                currentUntil == null || currentUntil <= nowMs || targetUntil >= currentUntil
            }
        }
    }

    fun pruneExpired(state: FocusState, nowMs: Long = System.currentTimeMillis()): FocusState {
        val today = localDateKey(nowMs)
        val cleanedGroups = state.groups.map { group ->
            if (group.mode == GroupMode.TIMER && (group.blockedUntilMs == null || group.blockedUntilMs <= nowMs)) {
                group.copy(mode = GroupMode.OFF, blockedUntilMs = null)
            } else {
                group
            }
        }

        val cleanAppLimits = state.appDailyLimits.filterValues {
            it in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES
        }
        val cleanDomainLimits = state.domainDailyLimits.filterValues {
            it in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES
        }

        val sameDay = state.usageDateKey == today
        val cleanAppUsage = if (sameDay) {
            state.appDailyUsageMs.filter { (pkg, used) -> pkg in cleanAppLimits && used > 0L }
        } else {
            emptyMap()
        }
        val cleanDomainUsage = if (sameDay) {
            state.domainDailyUsageMs.filter { (dom, used) -> dom in cleanDomainLimits && used > 0L }
        } else {
            emptyMap()
        }

        val knownApps = cleanedGroups.flatMapTo(HashSet()) { it.apps } + cleanAppLimits.keys
        val knownDomains = cleanedGroups.flatMapTo(HashSet()) { it.domains } + cleanDomainLimits.keys

        return state.copy(
            groups = cleanedGroups,
            appDailyLimits = cleanAppLimits,
            domainDailyLimits = cleanDomainLimits,
            usageDateKey = today,
            appDailyUsageMs = cleanAppUsage,
            domainDailyUsageMs = cleanDomainUsage,
            appUnlocks = state.appUnlocks.filter { (pkg, exp) -> pkg in knownApps && exp > nowMs },
            domainUnlocks = state.domainUnlocks.filter { (dom, exp) -> dom in knownDomains && exp > nowMs },
            pausedUntilMs = state.pausedUntilMs?.takeIf { it > nowMs },
            waitSeconds = state.waitSeconds.coerceIn(
                FocusState.MIN_WAIT_SECONDS,
                FocusState.MAX_WAIT_SECONDS
            )
        )
    }

    fun formatDurationMs(durationMs: Long): String {
        val remainingSeconds = ceil(durationMs.coerceAtLeast(0L) / 1000.0).toLong()
        if (remainingSeconds < 60) return "${remainingSeconds}s"

        val totalMinutes = ceil(remainingSeconds / 60.0).toLong()
        if (totalMinutes < 60) return "$totalMinutes min"

        val hours = totalMinutes / 60
        val minutes = totalMinutes % 60
        return if (minutes > 0) "${hours}h ${minutes}m" else "${hours}h"
    }

    fun formatRemainingTime(expiresAtMs: Long, nowMs: Long = System.currentTimeMillis()): String =
        formatDurationMs((expiresAtMs - nowMs).coerceAtLeast(0L))
}
