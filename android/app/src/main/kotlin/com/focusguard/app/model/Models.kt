package com.focusguard.app.model

enum class GroupMode {
    PERMANENT,
    TIMER,
    OFF
}

enum class TargetType {
    APP,
    DOMAIN
}

data class BlockGroup(
    val id: String,
    val name: String,
    val apps: Set<String> = emptySet(),
    val domains: Set<String> = emptySet(),
    val mode: GroupMode = GroupMode.OFF,
    val blockedUntilMs: Long? = null
)

data class FocusState(
    val groups: List<BlockGroup> = listOf(
        BlockGroup(
            id = DEFAULT_GROUP_ID,
            name = "General",
            mode = GroupMode.PERMANENT
        )
    ),
    val appDailyLimits: Map<String, Int> = emptyMap(),
    val domainDailyLimits: Map<String, Int> = emptyMap(),
    val usageDateKey: String = "",
    val appDailyUsageMs: Map<String, Long> = emptyMap(),
    val domainDailyUsageMs: Map<String, Long> = emptyMap(),
    val appUnlocks: Map<String, Long> = emptyMap(),
    val domainUnlocks: Map<String, Long> = emptyMap(),
    val pausedUntilMs: Long? = null,
    val waitSeconds: Int = DEFAULT_WAIT_SECONDS,
    val pinHashHex: String? = null,
    val pinSaltHex: String? = null
) {
    val hasPin: Boolean
        get() = !pinHashHex.isNullOrEmpty() && !pinSaltHex.isNullOrEmpty()

    companion object {
        const val DEFAULT_GROUP_ID = "general"
        const val MIN_WAIT_SECONDS = 5
        const val MAX_WAIT_SECONDS = 120
        const val DEFAULT_WAIT_SECONDS = 20
        const val PIN_RESET_WAIT_SECONDS = 120
        const val MIN_TIMER_MINUTES = 5
        const val MAX_TIMER_MINUTES = 24 * 60
        const val MIN_DAILY_LIMIT_MINUTES = 1
        const val MAX_DAILY_LIMIT_MINUTES = 12 * 60
        const val MAX_GROUP_NAME_LENGTH = 40
        val UNLOCK_DURATION_OPTIONS = listOf(5, 10, 15)
        val QUOTA_EXTRA_DURATION_OPTIONS = listOf(5)
        val PAUSE_DURATION_OPTIONS = listOf(15, 30, 60)
        val GROUP_TIMER_PRESETS = listOf(30, 60, 120, 240)
        val DAILY_LIMIT_PRESETS = listOf(15, 30, 45, 60)
    }
}

data class InstalledAppInfo(
    val packageName: String,
    val label: String
)

sealed interface ProtectedAction {
    data class DeactivateGroup(val groupId: String, val groupName: String) : ProtectedAction
    data class DeleteGroup(val groupId: String, val groupName: String) : ProtectedAction
    data class RemoveApp(
        val groupId: String,
        val groupName: String,
        val packageName: String,
        val appLabel: String
    ) : ProtectedAction
    data class RemoveDomain(
        val groupId: String,
        val groupName: String,
        val domain: String
    ) : ProtectedAction
    data class RemoveAppLimit(val packageName: String, val appLabel: String) : ProtectedAction
    data class IncreaseAppLimit(
        val packageName: String,
        val appLabel: String,
        val newLimitMinutes: Int
    ) : ProtectedAction
    data class RemoveDomainLimit(val domain: String) : ProtectedAction
    data class IncreaseDomainLimit(val domain: String, val newLimitMinutes: Int) : ProtectedAction
    data object PauseAll : ProtectedAction
    data object UnlockSettings : ProtectedAction
    data object ResetForgottenPin : ProtectedAction
}
