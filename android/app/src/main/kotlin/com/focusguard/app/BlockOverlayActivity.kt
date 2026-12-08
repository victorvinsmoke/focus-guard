package com.focusguard.app

import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.focusguard.app.core.BlockEngine
import com.focusguard.app.core.StateStore
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import com.focusguard.app.model.TargetType
import com.focusguard.app.ui.ChallengeCard
import com.focusguard.app.ui.theme.AmberAccent
import com.focusguard.app.ui.theme.CyanAccent
import com.focusguard.app.ui.theme.FocusGuardTheme
import com.focusguard.app.ui.theme.IndigoPrimary
import com.focusguard.app.ui.theme.RoseDanger
import com.focusguard.app.ui.theme.SlateBg

class BlockOverlayActivity : ComponentActivity() {

    private var targetType by mutableStateOf(TargetType.APP)
    private var targetId by mutableStateOf("")
    private var displayName by mutableStateOf("")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Prevent screenshots and Recents thumbnails from exposing PIN input.
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )
        StateStore.init(applicationContext)
        parseIntent(intent)

        setContent {
            FocusGuardTheme {
                val state by StateStore.state.collectAsState()
                val nowMs = System.currentTimeMillis()
                val blockingGroups = when (targetType) {
                    TargetType.APP -> BlockEngine.blockingGroupsForApp(targetId, state, nowMs)
                    TargetType.DOMAIN -> BlockEngine.blockingGroupsForDomain(targetId, state, nowMs)
                }
                val isQuotaExhausted = when (targetType) {
                    TargetType.APP -> BlockEngine.isAppQuotaExhausted(targetId, state, nowMs)
                    TargetType.DOMAIN -> BlockEngine.isDomainQuotaExhausted(targetId, state, nowMs)
                }
                val dailyLimitMinutes = when (targetType) {
                    TargetType.APP -> state.appDailyLimits[targetId]
                    TargetType.DOMAIN -> state.domainDailyLimits[targetId]
                }

                BackHandler { goHome() }

                val pills = buildList {
                    if (displayName.isNotBlank()) {
                        add(displayName to RoseDanger)
                    }
                    if (isQuotaExhausted && dailyLimitMinutes != null) {
                        add("Límite diario agotado ($dailyLimitMinutes min/día)" to AmberAccent)
                    }
                    blockingGroups.forEach { group ->
                        val label = if (group.mode == GroupMode.TIMER && group.blockedUntilMs != null) {
                            "Grupo «${group.name}» · ⏱ ${BlockEngine.formatRemainingTime(group.blockedUntilMs, nowMs)}"
                        } else {
                            "Grupo «${group.name}» · Permanente"
                        }
                        add(label to if (group.mode == GroupMode.TIMER) CyanAccent else IndigoPrimary)
                    }
                }

                val durationOptions = if (isQuotaExhausted) {
                    FocusState.QUOTA_EXTRA_DURATION_OPTIONS
                } else {
                    FocusState.UNLOCK_DURATION_OPTIONS
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(SlateBg)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 20.dp, vertical = 32.dp),
                    contentAlignment = Alignment.Center
                ) {
                    ChallengeCard(
                        badgeText = when {
                            isQuotaExhausted -> "Límite agotado"
                            targetType == TargetType.APP -> "App bloqueada"
                            else -> "Web bloqueada"
                        },
                        badgeColor = if (isQuotaExhausted) AmberAccent else IndigoPrimary,
                        title = if (isQuotaExhausted) {
                            "Has agotado tu tiempo diario en ${displayName.ifBlank { "este contenido" }}"
                        } else {
                            "¿Seguro que quieres abrir ${displayName.ifBlank { "este contenido" }}?"
                        },
                        subtitle = if (isQuotaExhausted) {
                            "Ya has consumido tus ${dailyLimitMinutes ?: 0} minutos de hoy. Si necesitas entrar, solo puedes pedir un máximo de 5 minutos extra pasando los filtros."
                        } else {
                            "Has bloqueado esto para proteger tu estudio. Supera los filtros si necesitas un acceso breve."
                        },
                        contextPills = pills,
                        requiredWaitSeconds = state.waitSeconds,
                        hasPin = state.hasPin,
                        pinHashHex = state.pinHashHex,
                        pinSaltHex = state.pinSaltHex,
                        durationOptions = durationOptions,
                        confirmButtonLabel = if (isQuotaExhausted) {
                            "Desbloquear 5 min extra"
                        } else {
                            "Desbloquear temporalmente"
                        },
                        onCancel = { goHome() },
                        onComplete = { minutes ->
                            val grantMins = if (isQuotaExhausted) {
                                (minutes ?: 5).coerceAtMost(5)
                            } else {
                                minutes ?: FocusState.UNLOCK_DURATION_OPTIONS.first()
                            }
                            when (targetType) {
                                TargetType.APP -> StateStore.grantTemporaryAppUnlock(targetId, grantMins)
                                TargetType.DOMAIN -> StateStore.grantTemporaryDomainUnlock(targetId, grantMins)
                            }
                            finish()
                        }
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        parseIntent(intent)
    }

    private fun parseIntent(source: Intent?) {
        val rawType = source?.getStringExtra(EXTRA_TARGET_TYPE)
        targetType = runCatching { TargetType.valueOf(rawType ?: "APP") }.getOrDefault(TargetType.APP)
        targetId = source?.getStringExtra(EXTRA_TARGET_ID).orEmpty()
        displayName = source?.getStringExtra(EXTRA_DISPLAY_NAME).orEmpty().ifBlank { targetId }
        if (targetId.isBlank()) {
            goHome()
        }
    }

    private fun goHome() {
        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        startActivity(homeIntent)
        finish()
    }

    companion object {
        const val EXTRA_TARGET_TYPE = "extra_target_type"
        const val EXTRA_TARGET_ID = "extra_target_id"
        const val EXTRA_DISPLAY_NAME = "extra_display_name"
    }
}
