package com.focusguard.app.core

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import com.focusguard.app.model.BlockGroup
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Local store backed by MODE_PRIVATE SharedPreferences (zero network, zero cloud backup).
 * Maintains an in-memory StateFlow so FocusAccessibilityService reads rules with zero disk I/O.
 */
object StateStore {
    private const val PREFS_NAME = "focus_guard_state_v1"
    private const val KEY_STATE_JSON = "state_json"

    @Volatile
    private var prefs: SharedPreferences? = null
    private val _state = MutableStateFlow(FocusState())
    val state: StateFlow<FocusState> = _state.asStateFlow()

    enum class LimitUpdateStatus { APPLIED, REQUIRES_CHALLENGE, INVALID }

    fun init(context: Context) {
        if (prefs != null) return
        synchronized(this) {
            if (prefs != null) return
            val appPrefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs = appPrefs
            _state.value = BlockEngine.pruneExpired(readFromPrefs(appPrefs))
        }
    }

    fun currentState(nowMs: Long = System.currentTimeMillis()): FocusState {
        val pruned = BlockEngine.pruneExpired(_state.value, nowMs)
        if (pruned != _state.value) {
            persist(pruned)
        }
        return pruned
    }

    @Synchronized
    fun update(transform: (FocusState) -> FocusState): FocusState {
        val nowMs = System.currentTimeMillis()
        val current = BlockEngine.pruneExpired(_state.value, nowMs)
        val next = BlockEngine.pruneExpired(transform(current), nowMs)
        persist(next)
        return next
    }

    fun createGroup(name: String, mode: GroupMode, durationMinutes: Int? = null): String {
        val cleanName = name.trim().take(FocusState.MAX_GROUP_NAME_LENGTH).ifEmpty { "Grupo" }
        val nowMs = System.currentTimeMillis()
        val blockedUntil = if (mode == GroupMode.TIMER) {
            val mins = (durationMinutes ?: 60).coerceIn(
                FocusState.MIN_TIMER_MINUTES,
                FocusState.MAX_TIMER_MINUTES
            )
            nowMs + mins * 60_000L
        } else {
            null
        }
        val groupId = UUID.randomUUID().toString()
        update { current ->
            current.copy(
                groups = current.groups + BlockGroup(
                    id = groupId,
                    name = cleanName,
                    mode = mode,
                    blockedUntilMs = blockedUntil
                )
            )
        }
        return groupId
    }

    fun activateGroup(groupId: String, mode: GroupMode, durationMinutes: Int? = null): Boolean {
        val nowMs = System.currentTimeMillis()
        val target = currentState(nowMs).groups.find { it.id == groupId } ?: return false
        if (!BlockEngine.canActivateWithoutChallenge(target, mode, durationMinutes, nowMs)) {
            return false
        }
        val nextUntil = if (mode == GroupMode.TIMER) {
            nowMs + (durationMinutes ?: 60) * 60_000L
        } else {
            null
        }
        update { current ->
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(mode = mode, blockedUntilMs = nextUntil) else group
                }
            )
        }
        return true
    }

    fun extendGroupTimer(groupId: String, addMinutes: Int) {
        val nowMs = System.currentTimeMillis()
        val maxUntil = nowMs + FocusState.MAX_TIMER_MINUTES * 60_000L
        update { current ->
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId && group.mode == GroupMode.TIMER && group.blockedUntilMs != null) {
                        val extended = (group.blockedUntilMs + addMinutes * 60_000L).coerceAtMost(maxUntil)
                        group.copy(blockedUntilMs = extended)
                    } else {
                        group
                    }
                }
            )
        }
    }

    fun deactivateGroupAfterChallenge(groupId: String) {
        update { current ->
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(mode = GroupMode.OFF, blockedUntilMs = null) else group
                }
            )
        }
    }

    fun deleteGroup(groupId: String) {
        update { current ->
            current.copy(groups = current.groups.filterNot { it.id == groupId })
        }
    }

    fun addAppToGroup(groupId: String, packageName: String) {
        update { current ->
            val targetGroup = current.groups.find { it.id == groupId }
            val wasActive = targetGroup != null && BlockEngine.isGroupActive(targetGroup)
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(apps = group.apps + packageName) else group
                },
                appUnlocks = if (wasActive) current.appUnlocks - packageName else current.appUnlocks
            )
        }
    }

    fun removeAppFromGroup(groupId: String, packageName: String) {
        update { current ->
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(apps = group.apps - packageName) else group
                }
            )
        }
    }

    fun addDomainToGroup(groupId: String, rawDomain: String): String? {
        val normalized = DomainMatcher.normalizeDomain(rawDomain) ?: return null
        update { current ->
            val targetGroup = current.groups.find { it.id == groupId }
            val wasActive = targetGroup != null && BlockEngine.isGroupActive(targetGroup)
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(domains = group.domains + normalized) else group
                },
                domainUnlocks = if (wasActive) current.domainUnlocks - normalized else current.domainUnlocks
            )
        }
        return normalized
    }

    fun removeDomainFromGroup(groupId: String, domain: String) {
        update { current ->
            current.copy(
                groups = current.groups.map { group ->
                    if (group.id == groupId) group.copy(domains = group.domains - domain) else group
                }
            )
        }
    }

    fun setAppDailyLimit(packageName: String, limitMinutes: Int): LimitUpdateStatus {
        if (packageName.isBlank() || limitMinutes !in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES) {
            return LimitUpdateStatus.INVALID
        }
        val existing = currentState().appDailyLimits[packageName]
        if (existing != null && limitMinutes > existing) {
            return LimitUpdateStatus.REQUIRES_CHALLENGE
        }
        update { current ->
            current.copy(appDailyLimits = current.appDailyLimits + (packageName to limitMinutes))
        }
        return LimitUpdateStatus.APPLIED
    }

    fun setAppDailyLimitAfterChallenge(packageName: String, limitMinutes: Int) {
        val clamped = limitMinutes.coerceIn(
            FocusState.MIN_DAILY_LIMIT_MINUTES,
            FocusState.MAX_DAILY_LIMIT_MINUTES
        )
        update { current ->
            current.copy(appDailyLimits = current.appDailyLimits + (packageName to clamped))
        }
    }

    fun removeAppDailyLimit(packageName: String) {
        update { current ->
            current.copy(
                appDailyLimits = current.appDailyLimits - packageName,
                appDailyUsageMs = current.appDailyUsageMs - packageName
            )
        }
    }

    fun setDomainDailyLimit(rawDomain: String, limitMinutes: Int): Pair<LimitUpdateStatus, String?> {
        val normalized = DomainMatcher.normalizeDomain(rawDomain)
            ?: return LimitUpdateStatus.INVALID to null
        if (limitMinutes !in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES) {
            return LimitUpdateStatus.INVALID to normalized
        }
        val existing = currentState().domainDailyLimits[normalized]
        if (existing != null && limitMinutes > existing) {
            return LimitUpdateStatus.REQUIRES_CHALLENGE to normalized
        }
        update { current ->
            current.copy(domainDailyLimits = current.domainDailyLimits + (normalized to limitMinutes))
        }
        return LimitUpdateStatus.APPLIED to normalized
    }

    fun setDomainDailyLimitAfterChallenge(domain: String, limitMinutes: Int) {
        val clamped = limitMinutes.coerceIn(
            FocusState.MIN_DAILY_LIMIT_MINUTES,
            FocusState.MAX_DAILY_LIMIT_MINUTES
        )
        update { current ->
            current.copy(domainDailyLimits = current.domainDailyLimits + (domain to clamped))
        }
    }

    fun removeDomainDailyLimit(domain: String) {
        update { current ->
            current.copy(
                domainDailyLimits = current.domainDailyLimits - domain,
                domainDailyUsageMs = current.domainDailyUsageMs - domain
            )
        }
    }

    fun recordAppUsage(packageName: String, deltaMs: Long) {
        if (deltaMs <= 0L) return
        val cappedDelta = deltaMs.coerceAtMost(2 * 60 * 60_000L)
        update { current ->
            if (packageName !in current.appDailyLimits) return@update current
            val today = BlockEngine.localDateKey()
            val prev = if (current.usageDateKey == today) current.appDailyUsageMs[packageName] ?: 0L else 0L
            current.copy(
                usageDateKey = today,
                appDailyUsageMs = current.appDailyUsageMs + (packageName to (prev + cappedDelta))
            )
        }
    }

    fun recordDomainUsage(domain: String, deltaMs: Long) {
        if (deltaMs <= 0L) return
        val cappedDelta = deltaMs.coerceAtMost(2 * 60 * 60_000L)
        update { current ->
            if (domain !in current.domainDailyLimits) return@update current
            val today = BlockEngine.localDateKey()
            val prev = if (current.usageDateKey == today) current.domainDailyUsageMs[domain] ?: 0L else 0L
            current.copy(
                usageDateKey = today,
                domainDailyUsageMs = current.domainDailyUsageMs + (domain to (prev + cappedDelta))
            )
        }
    }

    fun grantTemporaryAppUnlock(packageName: String, durationMinutes: Int) {
        val expiresAt = System.currentTimeMillis() + durationMinutes * 60_000L
        update { current ->
            current.copy(appUnlocks = current.appUnlocks + (packageName to expiresAt))
        }
    }

    fun grantTemporaryDomainUnlock(domain: String, durationMinutes: Int) {
        val expiresAt = System.currentTimeMillis() + durationMinutes * 60_000L
        update { current ->
            current.copy(domainUnlocks = current.domainUnlocks + (domain to expiresAt))
        }
    }

    fun relockApp(packageName: String) {
        update { current -> current.copy(appUnlocks = current.appUnlocks - packageName) }
    }

    fun relockDomain(domain: String) {
        update { current -> current.copy(domainUnlocks = current.domainUnlocks - domain) }
    }

    fun pauseAll(durationMinutes: Int) {
        val expiresAt = System.currentTimeMillis() + durationMinutes * 60_000L
        update { current -> current.copy(pausedUntilMs = expiresAt) }
    }

    fun resumeAll() {
        update { current -> current.copy(pausedUntilMs = null) }
    }

    fun setPin(pin: String) {
        val digest = PinCrypto.hashPin(pin)
        update { current ->
            current.copy(pinHashHex = digest.hashHex, pinSaltHex = digest.saltHex)
        }
    }

    fun clearPin() {
        update { current -> current.copy(pinHashHex = null, pinSaltHex = null) }
    }

    fun setWaitSeconds(seconds: Int) {
        val clamped = seconds.coerceIn(FocusState.MIN_WAIT_SECONDS, FocusState.MAX_WAIT_SECONDS)
        update { current -> current.copy(waitSeconds = clamped) }
    }

    private fun persist(next: FocusState) {
        _state.value = next
        prefs?.edit { putString(KEY_STATE_JSON, serializeState(next)) }
    }

    private fun readFromPrefs(sharedPrefs: SharedPreferences): FocusState {
        val raw = sharedPrefs.getString(KEY_STATE_JSON, null) ?: return FocusState()
        return runCatching { deserializeState(raw) }.getOrDefault(FocusState())
    }

    private fun serializeState(state: FocusState): String {
        val root = JSONObject()
        val groupsArray = JSONArray()
        for (group in state.groups) {
            val gObj = JSONObject()
            gObj.put("id", group.id)
            gObj.put("name", group.name)
            gObj.put("mode", group.mode.name)
            if (group.blockedUntilMs != null) gObj.put("blockedUntilMs", group.blockedUntilMs)
            gObj.put("apps", JSONArray(group.apps.sorted()))
            gObj.put("domains", JSONArray(group.domains.sorted()))
            groupsArray.put(gObj)
        }
        root.put("groups", groupsArray)
        root.put("appDailyLimits", JSONObject(state.appDailyLimits))
        root.put("domainDailyLimits", JSONObject(state.domainDailyLimits))
        root.put("usageDateKey", state.usageDateKey)
        root.put("appDailyUsageMs", JSONObject(state.appDailyUsageMs))
        root.put("domainDailyUsageMs", JSONObject(state.domainDailyUsageMs))
        root.put("appUnlocks", JSONObject(state.appUnlocks))
        root.put("domainUnlocks", JSONObject(state.domainUnlocks))
        if (state.pausedUntilMs != null) root.put("pausedUntilMs", state.pausedUntilMs)
        root.put("waitSeconds", state.waitSeconds)
        if (state.pinHashHex != null) root.put("pinHashHex", state.pinHashHex)
        if (state.pinSaltHex != null) root.put("pinSaltHex", state.pinSaltHex)
        return root.toString()
    }

    private fun deserializeState(json: String): FocusState {
        val root = JSONObject(json)
        val groupsArray = root.optJSONArray("groups")
        val groups = if (groupsArray != null) {
            buildList {
                for (i in 0 until groupsArray.length()) {
                    val gObj = groupsArray.optJSONObject(i) ?: continue
                    val mode = runCatching { GroupMode.valueOf(gObj.optString("mode", "OFF")) }
                        .getOrDefault(GroupMode.OFF)
                    val apps = buildSet {
                        val arr = gObj.optJSONArray("apps")
                        if (arr != null) {
                            for (j in 0 until arr.length()) {
                                val pkg = arr.optString(j)
                                if (pkg.isNotBlank()) add(pkg)
                            }
                        }
                    }
                    val domains = buildSet {
                        val arr = gObj.optJSONArray("domains")
                        if (arr != null) {
                            for (j in 0 until arr.length()) {
                                DomainMatcher.normalizeDomain(arr.optString(j))?.let(::add)
                            }
                        }
                    }
                    add(
                        BlockGroup(
                            id = gObj.optString("id").ifBlank { UUID.randomUUID().toString() },
                            name = gObj.optString("name", "Grupo").take(FocusState.MAX_GROUP_NAME_LENGTH),
                            apps = apps,
                            domains = domains,
                            mode = mode,
                            blockedUntilMs = if (gObj.has("blockedUntilMs")) gObj.optLong("blockedUntilMs") else null
                        )
                    )
                }
            }
        } else {
            FocusState().groups
        }

        fun parseLongMap(obj: JSONObject?): Map<String, Long> {
            if (obj == null) return emptyMap()
            val map = LinkedHashMap<String, Long>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                map[key] = obj.optLong(key, 0L)
            }
            return map
        }

        fun parseIntMap(obj: JSONObject?): Map<String, Int> {
            if (obj == null) return emptyMap()
            val map = LinkedHashMap<String, Int>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val value = obj.optInt(key, 0)
                if (value > 0) map[key] = value
            }
            return map
        }

        return FocusState(
            groups = groups,
            appDailyLimits = parseIntMap(root.optJSONObject("appDailyLimits")),
            domainDailyLimits = parseIntMap(root.optJSONObject("domainDailyLimits")),
            usageDateKey = root.optString("usageDateKey", ""),
            appDailyUsageMs = parseLongMap(root.optJSONObject("appDailyUsageMs")),
            domainDailyUsageMs = parseLongMap(root.optJSONObject("domainDailyUsageMs")),
            appUnlocks = parseLongMap(root.optJSONObject("appUnlocks")),
            domainUnlocks = parseLongMap(root.optJSONObject("domainUnlocks")),
            pausedUntilMs = if (root.has("pausedUntilMs")) root.optLong("pausedUntilMs") else null,
            waitSeconds = root.optInt("waitSeconds", FocusState.DEFAULT_WAIT_SECONDS),
            pinHashHex = root.optString("pinHashHex").ifBlank { null },
            pinSaltHex = root.optString("pinSaltHex").ifBlank { null }
        )
    }
}
