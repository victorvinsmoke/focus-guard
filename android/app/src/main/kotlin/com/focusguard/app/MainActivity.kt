package com.focusguard.app

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.focusguard.app.core.StateStore
import com.focusguard.app.model.InstalledAppInfo
import com.focusguard.app.service.FocusAccessibilityService
import com.focusguard.app.ui.MainScreen
import com.focusguard.app.ui.theme.FocusGuardTheme

class MainActivity : ComponentActivity() {

    private var accessibilityEnabled by mutableStateOf(false)
    private var installedApps by mutableStateOf<List<InstalledAppInfo>>(emptyList())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Protect PIN creation and challenge dialogs from screenshots and Recents previews.
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )
        StateStore.init(applicationContext)
        installedApps = loadLaunchableApps()
        accessibilityEnabled = FocusAccessibilityService.isEnabled(this)

        setContent {
            FocusGuardTheme {
                MainScreen(
                    isAccessibilityEnabled = accessibilityEnabled,
                    installedApps = installedApps,
                    onOpenAccessibilitySettings = {
                        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                    }
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        accessibilityEnabled = FocusAccessibilityService.isEnabled(this)
        StateStore.currentState()
    }

    private fun loadLaunchableApps(): List<InstalledAppInfo> {
        val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val ownPackage = packageName
        return packageManager
            .queryIntentActivities(launcherIntent, 0)
            .mapNotNull { resolveInfo ->
                val pkg = resolveInfo.activityInfo?.packageName ?: return@mapNotNull null
                if (pkg == ownPackage) return@mapNotNull null
                val label = resolveInfo.loadLabel(packageManager).toString().trim()
                InstalledAppInfo(packageName = pkg, label = label.ifEmpty { pkg })
            }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase() }
    }
}
