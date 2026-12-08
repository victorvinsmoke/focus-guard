package com.focusguard.app.service

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import com.focusguard.app.BlockOverlayActivity
import com.focusguard.app.core.BlockEngine
import com.focusguard.app.core.StateStore
import com.focusguard.app.model.TargetType

/**
 * Event-driven blocker with zero background polling, zero wake locks, and zero network access.
 * Only inspects the single address-bar node when the foreground app is a known browser and
 * at least one domain rule is active. Never reads password fields and never logs URLs.
 */
class FocusAccessibilityService : AccessibilityService() {

    private var lastBrowserScanElapsedMs: Long = 0L
    private var lastBlockedKey: String? = null
    private var lastBlockedElapsedMs: Long = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        StateStore.init(applicationContext)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg.isEmpty() || pkg == applicationContext.packageName || pkg == SYSTEM_UI_PACKAGE) {
            return
        }

        val nowMs = System.currentTimeMillis()
        val state = StateStore.currentState(nowMs)
        if (!BlockEngine.hasAnyActiveRule(state, nowMs)) return

        // 1. Fast O(1) check for blocked installed apps.
        if (BlockEngine.isAppActivelyBlocked(pkg, state, nowMs)) {
            val appLabel = resolveAppLabel(pkg)
            launchBlockOverlay(TargetType.APP, pkg, appLabel)
            return
        }

        // 2. Scoped URL-bar check only for recognized browsers when domain rules are active.
        val urlBarIds = BrowserCatalog.urlBarIdsFor(pkg)
        if (urlBarIds.isEmpty()) return
        if (BlockEngine.activeDomains(state, nowMs).isEmpty()) return

        val elapsedNow = SystemClock.elapsedRealtime()
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED &&
            elapsedNow - lastBrowserScanElapsedMs < BROWSER_DEBOUNCE_MS
        ) {
            return
        }
        lastBrowserScanElapsedMs = elapsedNow

        val root = rootInActiveWindow ?: return
        val matchedDomain = findBlockedDomainInRoot(root, urlBarIds, state, nowMs)
        if (matchedDomain != null) {
            launchBlockOverlay(TargetType.DOMAIN, matchedDomain, matchedDomain)
        }
    }

    private fun findBlockedDomainInRoot(
        root: android.view.accessibility.AccessibilityNodeInfo,
        urlBarIds: List<String>,
        state: com.focusguard.app.model.FocusState,
        nowMs: Long
    ): String? {
        for (viewId in urlBarIds) {
            val nodes = root.findAccessibilityNodeInfosByViewId(viewId)
            if (nodes.isNullOrEmpty()) continue
            for (node in nodes) {
                // Never inspect password nodes or an address bar while the user is actively typing.
                if (node.isPassword || node.isFocused) continue
                val matched = BlockEngine.findBlockedDomainInBrowserBar(
                    browserBarText = node.text?.toString(),
                    state = state,
                    nowMs = nowMs
                )
                if (matched != null) return matched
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
        // Nothing held in memory to release.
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
