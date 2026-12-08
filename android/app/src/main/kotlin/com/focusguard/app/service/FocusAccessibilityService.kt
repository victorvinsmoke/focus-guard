package com.focusguard.app.service

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.content.ContextCompat
import com.focusguard.app.BlockOverlayActivity
import com.focusguard.app.core.BlockEngine
import com.focusguard.app.core.StateStore
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.TargetType

/**
 * Event-driven blocker and daily-quota tracker with zero polling, zero wake locks, and zero network access.
 * Schedules a single delayed Handler callback only while the user is actively inside a limited app or website,
 * and flushes/cancels immediately on app switch or screen-off.
 */
class FocusAccessibilityService : AccessibilityService() {

    private data class ActiveSession(
        val targetType: TargetType,
        val targetId: String,
        val displayName: String,
        val startedElapsedMs: Long,
        val isCountingQuota: Boolean
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeSession: ActiveSession? = null
    private var pendingExpiryRunnable: Runnable? = null

    private var lastBrowserScanElapsedMs: Long = 0L
    private var lastBlockedKey: String? = null
    private var lastBlockedElapsedMs: Long = 0L
    private var screenReceiverRegistered = false

    private val screenOffReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_OFF) {
                flushAndClearSession()
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        StateStore.init(applicationContext)
        if (!screenReceiverRegistered) {
            ContextCompat.registerReceiver(
                this,
                screenOffReceiver,
                IntentFilter(Intent.ACTION_SCREEN_OFF),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            screenReceiverRegistered = true
        }
    }

    override fun onDestroy() {
        flushAndClearSession()
        if (screenReceiverRegistered) {
            runCatching { unregisterReceiver(screenOffReceiver) }
            screenReceiverRegistered = false
        }
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg.isEmpty() || pkg == SYSTEM_UI_PACKAGE) return
        if (pkg == applicationContext.packageName) {
            flushAndClearSession()
            return
        }

        val nowMs = System.currentTimeMillis()
        val state = StateStore.currentState(nowMs)
        if (!BlockEngine.hasAnyActiveRule(state, nowMs)) {
            flushAndClearSession()
            return
        }

        // 1. Blocked installed app (group or exhausted daily limit).
        if (BlockEngine.isAppActivelyBlocked(pkg, state, nowMs)) {
            flushAndClearSession()
            launchBlockOverlay(TargetType.APP, pkg, resolveAppLabel(pkg))
            return
        }

        // 2. Recognized browser: check blocked websites and web daily limits.
        val urlBarIds = BrowserCatalog.urlBarIdsFor(pkg)
        if (urlBarIds.isNotEmpty() && BlockEngine.hasAnyDomainWatch(state, nowMs)) {
            val elapsedNow = SystemClock.elapsedRealtime()
            val shouldScan = event.eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED ||
                elapsedNow - lastBrowserScanElapsedMs >= BROWSER_DEBOUNCE_MS
            if (shouldScan) {
                lastBrowserScanElapsedMs = elapsedNow
                val root = rootInActiveWindow
                if (root != null) {
                    val urlText = readUnfocusedUrlBarText(root, urlBarIds)
                    if (urlText != null) {
                        val blockedDomain = BlockEngine.findBlockedDomainInBrowserBar(urlText, state, nowMs)
                        if (blockedDomain != null) {
                            flushAndClearSession()
                            launchBlockOverlay(TargetType.DOMAIN, blockedDomain, blockedDomain)
                            return
                        }
                        val limitedDomain = BlockEngine.findLimitedDomainInBrowserBar(urlText, state, nowMs)
                        if (limitedDomain != null) {
                            trackTargetUsageOrUnlock(
                                targetType = TargetType.DOMAIN,
                                targetId = limitedDomain,
                                displayName = limitedDomain,
                                remainingQuotaMs = BlockEngine.remainingDomainQuotaMs(limitedDomain, state, nowMs),
                                unlockExpiresAtMs = state.domainUnlocks[limitedDomain],
                                nowMs = nowMs
                            )
                            return
                        }
                        // User navigated away from any limited domain in the browser.
                        if (activeSession?.targetType == TargetType.DOMAIN) {
                            flushAndClearSession()
                        }
                    }
                }
            } else if (activeSession?.targetType == TargetType.DOMAIN) {
                return
            }
        }

        // 3. Installed app with a daily limit (or active temporary unlock).
        val appRemainingMs = BlockEngine.remainingAppQuotaMs(pkg, state, nowMs)
        val appUnlockExpires = state.appUnlocks[pkg]
        if (appRemainingMs != null || (appUnlockExpires != null && appUnlockExpires > nowMs)) {
            trackTargetUsageOrUnlock(
                targetType = TargetType.APP,
                targetId = pkg,
                displayName = resolveAppLabel(pkg),
                remainingQuotaMs = appRemainingMs,
                unlockExpiresAtMs = appUnlockExpires,
                nowMs = nowMs
            )
            return
        }

        // Switched to an unlimited app.
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            flushAndClearSession()
        }
    }

    private fun trackTargetUsageOrUnlock(
        targetType: TargetType,
        targetId: String,
        displayName: String,
        remainingQuotaMs: Long?,
        unlockExpiresAtMs: Long?,
        nowMs: Long
    ) {
        val current = activeSession
        val isCountingQuota = remainingQuotaMs != null && remainingQuotaMs > 0L
        if (current != null &&
            current.targetType == targetType &&
            current.targetId == targetId &&
            current.isCountingQuota == isCountingQuota
        ) {
            return
        }

        flushAndClearSession()

        val delayMs = when {
            isCountingQuota -> remainingQuotaMs
            unlockExpiresAtMs != null && unlockExpiresAtMs > nowMs -> unlockExpiresAtMs - nowMs
            else -> return
        }

        val session = ActiveSession(
            targetType = targetType,
            targetId = targetId,
            displayName = displayName,
            startedElapsedMs = SystemClock.elapsedRealtime(),
            isCountingQuota = isCountingQuota
        )
        activeSession = session

        val runnable = Runnable {
            if (activeSession !== session) return@Runnable
            flushAndClearSession()
            val freshNow = System.currentTimeMillis()
            val freshState = StateStore.currentState(freshNow)
            val nowBlocked = when (targetType) {
                TargetType.APP -> BlockEngine.isAppActivelyBlocked(targetId, freshState, freshNow)
                TargetType.DOMAIN -> {
                    val active = BlockEngine.activeDomains(freshState, freshNow)
                    targetId in active && !BlockEngine.isDomainTemporarilyUnlocked(targetId, freshState, freshNow)
                }
            }
            if (nowBlocked) {
                launchBlockOverlay(targetType, targetId, displayName)
            }
        }
        pendingExpiryRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs.coerceAtLeast(250L))
    }

    private fun flushAndClearSession() {
        pendingExpiryRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingExpiryRunnable = null

        val session = activeSession ?: return
        activeSession = null
        if (!session.isCountingQuota) return

        val elapsedMs = (SystemClock.elapsedRealtime() - session.startedElapsedMs).coerceAtLeast(0L)
        if (elapsedMs < 500L) return

        when (session.targetType) {
            TargetType.APP -> StateStore.recordAppUsage(session.targetId, elapsedMs)
            TargetType.DOMAIN -> StateStore.recordDomainUsage(session.targetId, elapsedMs)
        }
    }

    private fun readUnfocusedUrlBarText(
        root: AccessibilityNodeInfo,
        urlBarIds: List<String>
    ): String? {
        for (viewId in urlBarIds) {
            val nodes = root.findAccessibilityNodeInfosByViewId(viewId)
            if (nodes.isNullOrEmpty()) continue
            for (node in nodes) {
                if (node.isPassword || node.isFocused) continue
                val text = node.text?.toString()
                if (!text.isNullOrBlank()) return text
            }
        }
        return null
    }

    private fun launchBlockOverlay(targetType: TargetType, targetId: String, displayName: String) {
        val elapsedNow = SystemClock.elapsedRealtime()
        val key = "${targetType.name}:$targetId"
        if (key == lastBlockedKey && elapsedNow - lastBlockedElapsedMs < LAUNCH_COOLDOWN_MS) {
            return
        }
        lastBlockedKey = key
        lastBlockedElapsedMs = elapsedNow

        val intent = Intent(this, BlockOverlayActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            )
            putExtra(BlockOverlayActivity.EXTRA_TARGET_TYPE, targetType.name)
            putExtra(BlockOverlayActivity.EXTRA_TARGET_ID, targetId)
            putExtra(BlockOverlayActivity.EXTRA_DISPLAY_NAME, displayName)
        }
        startActivity(intent)
    }

    private fun resolveAppLabel(packageName: String): String =
        runCatching {
            val appInfo = packageManager.getApplicationInfo(packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        }.getOrDefault(packageName)

    override fun onInterrupt() {
        flushAndClearSession()
    }

    companion object {
        private const val SYSTEM_UI_PACKAGE = "com.android.systemui"
        private const val BROWSER_DEBOUNCE_MS = 450L
        private const val LAUNCH_COOLDOWN_MS = 1_200L

        fun isEnabled(context: Context): Boolean {
            val expected = ComponentName(context, FocusAccessibilityService::class.java)
            val enabledServices = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false
            val targetShort = expected.flattenToShortString()
            val targetFull = expected.flattenToString()
            return enabledServices.split(':').any { entry ->
                entry.equals(targetShort, ignoreCase = true) ||
                    entry.equals(targetFull, ignoreCase = true)
            }
        }
    }
}
