package com.focusguard.app.core

import com.focusguard.app.model.BlockGroup
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import kotlin.math.ceil

object BlockEngine {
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

    fun activeApps(state: FocusState, nowMs: Long = System.currentTimeMillis()): Set<String> {
        if (isPaused(state, nowMs)) return emptySet()
        val result = HashSet<String>()
        for (group in state.groups) {
            if (isGroupActive(group, nowMs)) {
                result.addAll(group.apps)
            }
        }
        return result
    }

    fun activeDomains(state: FocusState, nowMs: Long = System.currentTimeMillis()): Set<String> {
        if (isPaused(state, nowMs)) return emptySet()
        val result = HashSet<String>()
        for (group in state.groups) {
            if (isGroupActive(group, nowMs)) {
                result.addAll(group.domains)
            }
        }
        return result
    }

    fun hasAnyActiveRule(state: FocusState, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (isPaused(state, nowMs)) return false
        return state.groups.any { group ->
            isGroupActive(group, nowMs) && (group.apps.isNotEmpty() || group.domains.isNotEmpty())
        }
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

    /**
     * Enforces "easy to tighten, hard to loosen":
     * activating an OFF group, upgrading TIMER -> PERMANENT, or extending an active TIMER is instant.
     * Downgrading PERMANENT -> TIMER or shortening an active TIMER requires passing filters.
     */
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
        val cleanedGroups = state.groups.map { group ->
            if (group.mode == GroupMode.TIMER && (group.blockedUntilMs == null || group.blockedUntilMs <= nowMs)) {
                group.copy(mode = GroupMode.OFF, blockedUntilMs = null)
            } else {
                group
            }
        }
        val knownApps = cleanedGroups.flatMapTo(HashSet()) { it.apps }
        val knownDomains = cleanedGroups.flatMapTo(HashSet()) { it.domains }

        return state.copy(
            groups = cleanedGroups,
            appUnlocks = state.appUnlocks.filter { (pkg, exp) -> pkg in knownApps && exp > nowMs },
            domainUnlocks = state.domainUnlocks.filter { (dom, exp) -> dom in knownDomains && exp > nowMs },
            pausedUntilMs = state.pausedUntilMs?.takeIf { it > nowMs },
            waitSeconds = state.waitSeconds.coerceIn(
                FocusState.MIN_WAIT_SECONDS,
                FocusState.MAX_WAIT_SECONDS
            )
        )
    }

    fun formatRemainingTime(expiresAtMs: Long, nowMs: Long = System.currentTimeMillis()): String {
        val remainingSeconds = ceil(((expiresAtMs - nowMs).coerceAtLeast(0L)) / 1000.0).toLong()
        if (remainingSeconds < 60) return "${remainingSeconds}s"

        val totalMinutes = ceil(remainingSeconds / 60.0).toLong()
        if (totalMinutes < 60) return "$totalMinutes min"

        val hours = totalMinutes / 60
        val minutes = totalMinutes % 60
        return if (minutes > 0) "${hours}h ${minutes}m" else "${hours}h"
    }
}
