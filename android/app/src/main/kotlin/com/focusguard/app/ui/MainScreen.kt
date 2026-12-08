package com.focusguard.app.ui

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.focusguard.app.core.BlockEngine
import com.focusguard.app.core.PinCrypto
import com.focusguard.app.core.StateStore
import com.focusguard.app.model.BlockGroup
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import com.focusguard.app.model.InstalledAppInfo
import com.focusguard.app.model.ProtectedAction
import com.focusguard.app.ui.theme.AmberAccent
import com.focusguard.app.ui.theme.AmberSoft
import com.focusguard.app.ui.theme.CyanAccent
import com.focusguard.app.ui.theme.CyanSoft
import com.focusguard.app.ui.theme.EmeraldAccent
import com.focusguard.app.ui.theme.EmeraldSoft
import com.focusguard.app.ui.theme.IndigoPrimary
import com.focusguard.app.ui.theme.IndigoSoft
import com.focusguard.app.ui.theme.RoseDanger
import com.focusguard.app.ui.theme.RoseSoft
import com.focusguard.app.ui.theme.SlateBg
import com.focusguard.app.ui.theme.SlateBorder
import com.focusguard.app.ui.theme.SlateElevated
import com.focusguard.app.ui.theme.SlateSurface
import com.focusguard.app.ui.theme.TextMuted
import com.focusguard.app.ui.theme.TextPrimary
import kotlinx.coroutines.delay

@Composable
fun MainScreen(
    isAccessibilityEnabled: Boolean,
    installedApps: List<InstalledAppInfo>,
    onOpenAccessibilitySettings: () -> Unit
) {
    val state by StateStore.state.collectAsState()
    val appLabelsByPackage = remember(installedApps) {
        installedApps.associate { it.packageName to it.label }
    }

    var selectedTab by remember { mutableIntStateOf(0) }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var settingsUnlockedUntilElapsed by remember { mutableLongStateOf(0L) }
    var pendingChallenge by remember { mutableStateOf<ProtectedAction?>(null) }
    var pickerGroup by remember { mutableStateOf<BlockGroup?>(null) }
    var showAppLimitPicker by remember { mutableStateOf(false) }
    var pendingLimitMinutesForApp by remember { mutableIntStateOf(30) }
    var showCreateGroupDialog by remember { mutableStateOf(false) }
    var feedbackMessage by remember { mutableStateOf<Pair<String, Color>?>(null) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(15_000L)
            nowMs = System.currentTimeMillis()
            StateStore.currentState(nowMs)
        }
    }

    val settingsUnlocked = SystemClock.elapsedRealtime() < settingsUnlockedUntilElapsed
    val isPaused = BlockEngine.isPaused(state, nowMs)
    val activeGroupCount = state.groups.count { BlockEngine.isGroupActive(it, nowMs) }
    val totalDailyLimits = state.appDailyLimits.size + state.domainDailyLimits.size

    Scaffold(containerColor = SlateBg) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "FocusGuard",
                        color = TextPrimary,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 20.sp
                    )
                    Text(
                        text = "Espera: ${state.waitSeconds}s · ${if (state.hasPin) "PIN activo" else "Sin PIN"}",
                        color = TextMuted,
                        fontSize = 12.sp
                    )
                }

                when {
                    !isAccessibilityEnabled -> StatusBadge("Sin permiso", AmberAccent)
                    isPaused -> StatusBadge("En pausa", AmberAccent)
                    activeGroupCount > 0 -> StatusBadge(
                        if (activeGroupCount == 1) "1 grupo activo" else "$activeGroupCount activos",
                        EmeraldAccent
                    )
                    totalDailyLimits > 0 -> StatusBadge(
                        if (totalDailyLimits == 1) "1 límite" else "$totalDailyLimits límites",
                        CyanAccent
                    )
                    else -> StatusBadge("Inactivo", TextMuted)
                }
            }

            PrimaryTabRow(
                selectedTabIndex = selectedTab,
                containerColor = SlateElevated,
                contentColor = TextPrimary
            ) {
                Tab(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    text = { Text("Grupos (${state.groups.size})", fontSize = 12.5.sp) }
                )
                Tab(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    text = { Text("Límites ($totalDailyLimits)", fontSize = 12.5.sp) }
                )
                Tab(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    text = { Text("Ajustes", fontSize = 12.5.sp) }
                )
            }

            if (feedbackMessage != null) {
                Box(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    InfoBanner(
                        text = feedbackMessage!!.first,
                        bgColor = if (feedbackMessage!!.second == RoseDanger) RoseSoft else EmeraldSoft,
                        textColor = feedbackMessage!!.second
                    )
                }
            }

            when (selectedTab) {
                0 -> GroupsTab(
                    state = state,
                    nowMs = nowMs,
                    isAccessibilityEnabled = isAccessibilityEnabled,
                    appLabelsByPackage = appLabelsByPackage,
                    onOpenAccessibilitySettings = onOpenAccessibilitySettings,
                    onCreateGroupClick = { showCreateGroupDialog = true },
                    onPickAppForGroup = { pickerGroup = it },
                    onRequestChallenge = { pendingChallenge = it },
                    onFeedback = { msg, color -> feedbackMessage = msg to color }
                )
                1 -> DailyLimitsTab(
                    state = state,
                    nowMs = nowMs,
                    appLabelsByPackage = appLabelsByPackage,
                    onPickAppForLimit = { mins ->
                        pendingLimitMinutesForApp = mins
                        showAppLimitPicker = true
                    },
                    onRequestChallenge = { pendingChallenge = it },
                    onFeedback = { msg, color -> feedbackMessage = msg to color }
                )
                else -> SettingsTab(
                    state = state,
                    isAccessibilityEnabled = isAccessibilityEnabled,
                    settingsUnlocked = settingsUnlocked,
                    onOpenAccessibilitySettings = onOpenAccessibilitySettings,
                    onRequestChallenge = { pendingChallenge = it },
                    onFeedback = { msg, color -> feedbackMessage = msg to color }
                )
            }
        }
    }

    if (showCreateGroupDialog) {
        CreateGroupDialog(
            onCreate = { name, mode, mins ->
                StateStore.createGroup(name, mode, mins)
                nowMs = System.currentTimeMillis()
                showCreateGroupDialog = false
                feedbackMessage = "Grupo «$name» creado." to EmeraldAccent
            },
            onDismiss = { showCreateGroupDialog = false }
        )
    }

    pickerGroup?.let { group ->
        val freshGroup = state.groups.find { it.id == group.id } ?: group
        AppPickerDialog(
            groupName = freshGroup.name,
            installedApps = installedApps,
            alreadyBlocked = freshGroup.apps,
            onSelectApp = { app ->
                StateStore.addAppToGroup(freshGroup.id, app.packageName)
                feedbackMessage = "${app.label} añadida a «${freshGroup.name}»." to EmeraldAccent
            },
            onDismiss = { pickerGroup = null }
        )
    }

    if (showAppLimitPicker) {
        AppPickerDialog(
            groupName = "Límite (${pendingLimitMinutesForApp} min/día)",
            installedApps = installedApps,
            alreadyBlocked = emptySet(),
            onSelectApp = { app ->
                when (StateStore.setAppDailyLimit(app.packageName, pendingLimitMinutesForApp)) {
                    StateStore.LimitUpdateStatus.APPLIED -> {
                        feedbackMessage =
                            "${app.label} limitada a $pendingLimitMinutesForApp min/día." to EmeraldAccent
                    }
                    StateStore.LimitUpdateStatus.REQUIRES_CHALLENGE -> {
                        pendingChallenge = ProtectedAction.IncreaseAppLimit(
                            packageName = app.packageName,
                            appLabel = app.label,
                            newLimitMinutes = pendingLimitMinutesForApp
                        )
                    }
                    StateStore.LimitUpdateStatus.INVALID -> {
                        feedbackMessage = "Duración no válida (1–720 min)." to RoseDanger
                    }
                }
                showAppLimitPicker = false
            },
            onDismiss = { showAppLimitPicker = false }
        )
    }

    pendingChallenge?.let { action ->
        ProtectedActionDialog(
            action = action,
            state = state,
            onDismiss = { pendingChallenge = null },
            onConfirmed = { selectedMinutes ->
                when (action) {
                    is ProtectedAction.DeactivateGroup -> {
                        StateStore.deactivateGroupAfterChallenge(action.groupId)
                        feedbackMessage = "Grupo «${action.groupName}» desactivado." to EmeraldAccent
                    }
                    is ProtectedAction.DeleteGroup -> {
                        StateStore.deleteGroup(action.groupId)
                        feedbackMessage = "Grupo «${action.groupName}» eliminado." to EmeraldAccent
                    }
                    is ProtectedAction.RemoveApp -> {
                        StateStore.removeAppFromGroup(action.groupId, action.packageName)
                        feedbackMessage = "${action.appLabel} eliminada de «${action.groupName}»." to EmeraldAccent
                    }
                    is ProtectedAction.RemoveDomain -> {
                        StateStore.removeDomainFromGroup(action.groupId, action.domain)
                        feedbackMessage = "${action.domain} eliminado de «${action.groupName}»." to EmeraldAccent
                    }
                    is ProtectedAction.RemoveAppLimit -> {
                        StateStore.removeAppDailyLimit(action.packageName)
                        feedbackMessage = "Límite diario de ${action.appLabel} eliminado." to EmeraldAccent
                    }
                    is ProtectedAction.IncreaseAppLimit -> {
                        StateStore.setAppDailyLimitAfterChallenge(action.packageName, action.newLimitMinutes)
                        feedbackMessage =
                            "Límite de ${action.appLabel} subido a ${action.newLimitMinutes} min/día." to EmeraldAccent
                    }
                    is ProtectedAction.RemoveDomainLimit -> {
                        StateStore.removeDomainDailyLimit(action.domain)
                        feedbackMessage = "Límite diario de ${action.domain} eliminado." to EmeraldAccent
                    }
                    is ProtectedAction.IncreaseDomainLimit -> {
                        StateStore.setDomainDailyLimitAfterChallenge(action.domain, action.newLimitMinutes)
                        feedbackMessage =
                            "Límite de ${action.domain} subido a ${action.newLimitMinutes} min/día." to EmeraldAccent
                    }
                    ProtectedAction.PauseAll -> {
                        val mins = selectedMinutes ?: FocusState.PAUSE_DURATION_OPTIONS.first()
                        StateStore.pauseAll(mins)
                        feedbackMessage = "FocusGuard pausado durante $mins min." to AmberAccent
                    }
                    ProtectedAction.UnlockSettings -> {
                        settingsUnlockedUntilElapsed = SystemClock.elapsedRealtime() + 5 * 60_000L
                        feedbackMessage = "Ajustes desbloqueados durante 5 minutos." to EmeraldAccent
                    }
                    ProtectedAction.ResetForgottenPin -> {
                        StateStore.clearPin()
                        settingsUnlockedUntilElapsed = SystemClock.elapsedRealtime() + 5 * 60_000L
                        feedbackMessage = "PIN restablecido. Crea uno nuevo abajo." to EmeraldAccent
                    }
                }
                nowMs = System.currentTimeMillis()
                pendingChallenge = null
            }
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DailyLimitsTab(
    state: FocusState,
    nowMs: Long,
    appLabelsByPackage: Map<String, String>,
    onPickAppForLimit: (minutes: Int) -> Unit,
    onRequestChallenge: (ProtectedAction) -> Unit,
    onFeedback: (String, Color) -> Unit
) {
    var minutesInput by remember { mutableStateOf("30") }
    var domainInput by remember { mutableStateOf("") }

    val appLimitEntries = remember(state.appDailyLimits, appLabelsByPackage) {
        state.appDailyLimits.entries.sortedBy { (pkg, _) ->
            (appLabelsByPackage[pkg] ?: pkg).lowercase()
        }
    }
    val domainLimitEntries = remember(state.domainDailyLimits) {
        state.domainDailyLimits.entries.sortedBy { it.key }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(SlateElevated)
                    .border(1.dp, SlateBorder, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "Añadir límite diario individual",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
                Text(
                    text = "Ejemplo: YouTube 30 min/día. Al agotar el tiempo del día se bloquea automáticamente y solo podrás pedir máx. 5 min extra superando los filtros.",
                    color = TextMuted,
                    fontSize = 12.sp,
                    lineHeight = 17.sp
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = minutesInput,
                        onValueChange = { minutesInput = it.filter(Char::isDigit).take(3) },
                        label = { Text("Min/día") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.width(104.dp)
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FocusState.DAILY_LIMIT_PRESETS.forEach { preset ->
                            val label = if (preset == 60) "1h" else "${preset}m"
                            ActionChip(label = label, bg = CyanSoft, textColor = CyanAccent) {
                                minutesInput = preset.toString()
                            }
                        }
                    }
                }

                Button(
                    onClick = {
                        val mins = minutesInput.toIntOrNull()
                        if (mins == null || mins !in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES) {
                            onFeedback("Introduce entre 1 y 720 minutos diarios.", RoseDanger)
                        } else {
                            onPickAppForLimit(mins)
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                ) {
                    Text("+ Elegir app instalada (${minutesInput.ifBlank { "30" }} min/día)")
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = domainInput,
                        onValueChange = { domainInput = it },
                        placeholder = { Text("o web (ej. youtube.com)", fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(onClick = {
                        val mins = minutesInput.toIntOrNull()
                        if (mins == null || mins !in FocusState.MIN_DAILY_LIMIT_MINUTES..FocusState.MAX_DAILY_LIMIT_MINUTES) {
                            onFeedback("Introduce entre 1 y 720 minutos diarios.", RoseDanger)
                            return@OutlinedButton
                        }
                        val (status, normalized) = StateStore.setDomainDailyLimit(domainInput, mins)
                        when (status) {
                            StateStore.LimitUpdateStatus.APPLIED -> {
                                domainInput = ""
                                onFeedback("$normalized limitado a $mins min/día.", EmeraldAccent)
                            }
                            StateStore.LimitUpdateStatus.REQUIRES_CHALLENGE -> {
                                if (normalized != null) {
                                    onRequestChallenge(ProtectedAction.IncreaseDomainLimit(normalized, mins))
                                }
                            }
                            StateStore.LimitUpdateStatus.INVALID -> {
                                onFeedback("Introduce un dominio válido (ej. youtube.com).", RoseDanger)
                            }
                        }
                    }) {
                        Text("+ Web", color = TextPrimary, fontSize = 12.sp)
                    }
                }
            }
        }

        if (appLimitEntries.isEmpty() && domainLimitEntries.isEmpty()) {
            item {
                InfoBanner(
                    text = "Aún no tienes límites diarios. Añade una app o una web arriba para controlar su uso diario.",
                    bgColor = SlateSurface,
                    textColor = TextMuted
                )
            }
        }

        items(appLimitEntries, key = { "app:${it.key}" }) { (pkg, limitMins) ->
            val label = appLabelsByPackage[pkg] ?: pkg
            val usedMs = BlockEngine.appUsedTodayMs(pkg, state, nowMs)
            val remainingMs = BlockEngine.remainingAppQuotaMs(pkg, state, nowMs) ?: 0L
            val exhausted = BlockEngine.isAppQuotaExhausted(pkg, state, nowMs)
            val unlocked = exhausted && BlockEngine.isAppTemporarilyUnlocked(pkg, state, nowMs)

            DailyLimitItemCard(
                title = "📱 $label",
                usedMs = usedMs,
                limitMinutes = limitMins,
                remainingMs = remainingMs,
                exhausted = exhausted,
                unlockExpiresAtMs = if (unlocked) state.appUnlocks[pkg] else null,
                nowMs = nowMs,
                onRelock = { StateStore.relockApp(pkg) },
                onRemove = { onRequestChallenge(ProtectedAction.RemoveAppLimit(pkg, label)) }
            )
        }

        items(domainLimitEntries, key = { "dom:${it.key}" }) { (domain, limitMins) ->
            val usedMs = BlockEngine.domainUsedTodayMs(domain, state, nowMs)
            val remainingMs = BlockEngine.remainingDomainQuotaMs(domain, state, nowMs) ?: 0L
            val exhausted = BlockEngine.isDomainQuotaExhausted(domain, state, nowMs)
            val unlocked = exhausted && BlockEngine.isDomainTemporarilyUnlocked(domain, state, nowMs)

            DailyLimitItemCard(
                title = "🌐 $domain",
                usedMs = usedMs,
                limitMinutes = limitMins,
                remainingMs = remainingMs,
                exhausted = exhausted,
                unlockExpiresAtMs = if (unlocked) state.domainUnlocks[domain] else null,
                nowMs = nowMs,
                onRelock = { StateStore.relockDomain(domain) },
                onRemove = { onRequestChallenge(ProtectedAction.RemoveDomainLimit(domain)) }
            )
        }
    }
}

@Composable
private fun DailyLimitItemCard(
    title: String,
    usedMs: Long,
    limitMinutes: Int,
    remainingMs: Long,
    exhausted: Boolean,
    unlockExpiresAtMs: Long?,
    nowMs: Long,
    onRelock: () -> Unit,
    onRemove: () -> Unit
) {
    val limitMs = limitMinutes * 60_000L
    val progress = (usedMs.toFloat() / limitMs.toFloat()).coerceIn(0f, 1f)
    val usedMinutes = (usedMs / 60_000L).toInt().coerceAtMost(limitMinutes)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(SlateElevated)
            .border(
                1.dp,
                if (exhausted) RoseDanger.copy(alpha = 0.45f) else CyanAccent.copy(alpha = 0.35f),
                RoundedCornerShape(14.dp)
            )
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = title,
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 14.5.sp,
                modifier = Modifier.weight(1f)
            )
            when {
                unlockExpiresAtMs != null ->
                    StatusBadge("5m extra · ${BlockEngine.formatRemainingTime(unlockExpiresAtMs, nowMs)}", EmeraldAccent)
                exhausted -> StatusBadge("Agotado hoy", RoseDanger)
                else -> StatusBadge("Quedan ${BlockEngine.formatDurationMs(remainingMs)}", CyanAccent)
            }
        }

        LinearProgressIndicator(
            progress = { progress },
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(RoundedCornerShape(999.dp)),
            color = if (exhausted) RoseDanger else CyanAccent,
            trackColor = SlateSurface
        )

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "$usedMinutes / $limitMinutes min usados hoy · reinicio 00:00",
                color = TextMuted,
                fontSize = 11.5.sp
            )
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (unlockExpiresAtMs != null) {
                    ActionChip(label = "Re-bloquear", bg = EmeraldSoft, textColor = EmeraldAccent, onClick = onRelock)
                }
                TextButton(
                    onClick = onRemove,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text("Quitar", color = TextMuted, fontSize = 12.sp)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupsTab(
    state: FocusState,
    nowMs: Long,
    isAccessibilityEnabled: Boolean,
    appLabelsByPackage: Map<String, String>,
    onOpenAccessibilitySettings: () -> Unit,
    onCreateGroupClick: () -> Unit,
    onPickAppForGroup: (BlockGroup) -> Unit,
    onRequestChallenge: (ProtectedAction) -> Unit,
    onFeedback: (String, Color) -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (!isAccessibilityEnabled) {
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(AmberSoft)
                        .border(1.dp, AmberAccent.copy(alpha = 0.4f), RoundedCornerShape(14.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Activa el servicio de FocusGuard",
                        color = AmberAccent,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp
                    )
                    Text(
                        text = "Android requiere activar Accesibilidad para detectar cuándo abres una app o web bloqueada. FocusGuard no tiene permiso de Internet y no guarda tu historial.",
                        color = TextPrimary,
                        fontSize = 12.5.sp,
                        lineHeight = 17.sp
                    )
                    Button(
                        onClick = onOpenAccessibilitySettings,
                        colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                    ) {
                        Text("Abrir Ajustes de Accesibilidad")
                    }
                }
            }
        }

        if (BlockEngine.isPaused(state, nowMs) && state.pausedUntilMs != null) {
            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(AmberSoft)
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Bloqueo pausado (${BlockEngine.formatRemainingTime(state.pausedUntilMs, nowMs)})",
                        color = AmberAccent,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp
                    )
                    OutlinedButton(onClick = {
                        StateStore.resumeAll()
                        onFeedback("Bloqueo reanudado.", EmeraldAccent)
                    }) {
                        Text("Reanudar", color = TextPrimary, fontSize = 12.sp)
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = onCreateGroupClick,
                    colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                ) {
                    Text("+ Nuevo grupo", fontWeight = FontWeight.SemiBold)
                }

                if (!BlockEngine.isPaused(state, nowMs)) {
                    TextButton(onClick = { onRequestChallenge(ProtectedAction.PauseAll) }) {
                        Text("Pausar todo…", color = TextMuted)
                    }
                }
            }
        }

        if (state.groups.isEmpty()) {
            item {
                InfoBanner(
                    text = "Todavía no tienes grupos. Pulsa «+ Nuevo grupo» para crear uno (por ejemplo Redes sociales o Estudio 2h).",
                    bgColor = SlateSurface,
                    textColor = TextMuted
                )
            }
        }

        items(state.groups, key = { it.id }) { group ->
            GroupCard(
                group = group,
                state = state,
                nowMs = nowMs,
                appLabelsByPackage = appLabelsByPackage,
                onPickApp = { onPickAppForGroup(group) },
                onRequestChallenge = onRequestChallenge,
                onFeedback = onFeedback
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupCard(
    group: BlockGroup,
    state: FocusState,
    nowMs: Long,
    appLabelsByPackage: Map<String, String>,
    onPickApp: () -> Unit,
    onRequestChallenge: (ProtectedAction) -> Unit,
    onFeedback: (String, Color) -> Unit
) {
    val active = BlockEngine.isGroupActive(group, nowMs)
    var expanded by remember(group.id) { mutableStateOf(true) }
    var domainInput by remember(group.id) { mutableStateOf("") }
    var customMinutes by remember(group.id) { mutableStateOf("") }

    val borderColor = when {
        group.mode == GroupMode.PERMANENT -> IndigoPrimary.copy(alpha = 0.5f)
        active -> CyanAccent.copy(alpha = 0.5f)
        else -> SlateBorder
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(SlateElevated)
            .border(1.dp, borderColor, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { expanded = !expanded },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "${if (expanded) "▼" else "▶"} ${group.name}",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
                Text(
                    text = "${group.apps.size} apps · ${group.domains.size} webs",
                    color = TextMuted,
                    fontSize = 11.5.sp
                )
            }

            when {
                group.mode == GroupMode.PERMANENT -> StatusBadge("Permanente", IndigoPrimary)
                active && group.blockedUntilMs != null ->
                    StatusBadge("⏱ ${BlockEngine.formatRemainingTime(group.blockedUntilMs, nowMs)}", CyanAccent)
                else -> StatusBadge("Inactivo", TextMuted)
            }
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (!active) {
                FocusState.GROUP_TIMER_PRESETS.forEach { mins ->
                    val label = if (mins < 60) "${mins}m" else "${mins / 60}h"
                    ActionChip(label = label, bg = CyanSoft, textColor = CyanAccent) {
                        StateStore.activateGroup(group.id, GroupMode.TIMER, mins)
                        onFeedback("«${group.name}» bloqueado durante $label.", EmeraldAccent)
                    }
                }
                ActionChip(label = "Permanente", bg = IndigoSoft, textColor = IndigoPrimary) {
                    StateStore.activateGroup(group.id, GroupMode.PERMANENT)
                    onFeedback("«${group.name}» activado permanentemente.", EmeraldAccent)
                }
                ActionChip(label = "Borrar", bg = SlateSurface, textColor = TextMuted) {
                    StateStore.deleteGroup(group.id)
                    onFeedback("Grupo «${group.name}» eliminado.", EmeraldAccent)
                }
            } else if (group.mode == GroupMode.TIMER) {
                ActionChip(label = "+30m", bg = CyanSoft, textColor = CyanAccent) {
                    StateStore.extendGroupTimer(group.id, 30)
                    onFeedback("Temporizador de «${group.name}» ampliado +30m.", EmeraldAccent)
                }
                ActionChip(label = "+1h", bg = CyanSoft, textColor = CyanAccent) {
                    StateStore.extendGroupTimer(group.id, 60)
                    onFeedback("Temporizador de «${group.name}» ampliado +1h.", EmeraldAccent)
                }
                ActionChip(label = "Hacer perm.", bg = IndigoSoft, textColor = IndigoPrimary) {
                    StateStore.activateGroup(group.id, GroupMode.PERMANENT)
                    onFeedback("«${group.name}» pasó a bloqueo permanente.", EmeraldAccent)
                }
                ActionChip(label = "Desactivar", bg = RoseSoft, textColor = RoseDanger) {
                    onRequestChallenge(ProtectedAction.DeactivateGroup(group.id, group.name))
                }
            } else {
                ActionChip(label = "Desactivar", bg = RoseSoft, textColor = RoseDanger) {
                    onRequestChallenge(ProtectedAction.DeactivateGroup(group.id, group.name))
                }
                ActionChip(label = "Eliminar", bg = SlateSurface, textColor = RoseDanger) {
                    onRequestChallenge(ProtectedAction.DeleteGroup(group.id, group.name))
                }
            }
        }

        if (!active && expanded) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = customMinutes,
                    onValueChange = { customMinutes = it.filter(Char::isDigit).take(4) },
                    placeholder = { Text("Min (5-1440)", fontSize = 12.sp) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f)
                )
                OutlinedButton(onClick = {
                    val mins = customMinutes.toIntOrNull()
                    if (mins == null || mins !in FocusState.MIN_TIMER_MINUTES..FocusState.MAX_TIMER_MINUTES) {
                        onFeedback("Introduce entre 5 y 1440 minutos.", RoseDanger)
                    } else {
                        StateStore.activateGroup(group.id, GroupMode.TIMER, mins)
                        customMinutes = ""
                        onFeedback("«${group.name}» bloqueado $mins min.", EmeraldAccent)
                    }
                }) {
                    Text("Activar min", color = TextPrimary, fontSize = 12.sp)
                }
            }
        }

        if (expanded) {
            HorizontalDivider(color = SlateBorder)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedButton(onClick = onPickApp) {
                    Text("+ App", color = TextPrimary, fontSize = 12.sp)
                }
                OutlinedTextField(
                    value = domainInput,
                    onValueChange = { domainInput = it },
                    placeholder = { Text("youtube.com", fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                Button(
                    onClick = {
                        val added = StateStore.addDomainToGroup(group.id, domainInput)
                        if (added == null) {
                            onFeedback("Introduce un dominio válido (ej. youtube.com).", RoseDanger)
                        } else {
                            domainInput = ""
                            onFeedback("$added añadido a «${group.name}».", EmeraldAccent)
                        }
                    },
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                ) {
                    Text("+ Web", fontSize = 12.sp)
                }
            }

            group.apps.sorted().forEach { pkg ->
                val label = appLabelsByPackage[pkg] ?: pkg
                val unlocked = active && BlockEngine.isAppTemporarilyUnlocked(pkg, state, nowMs)
                TargetRow(
                    title = "📱 $label",
                    subtitle = if (unlocked) {
                        "Temporal · ${BlockEngine.formatRemainingTime(state.appUnlocks[pkg]!!, nowMs)}"
                    } else {
                        pkg
                    },
                    isUnlocked = unlocked,
                    onRelock = { StateStore.relockApp(pkg) },
                    onRemove = {
                        if (active) {
                            onRequestChallenge(ProtectedAction.RemoveApp(group.id, group.name, pkg, label))
                        } else {
                            StateStore.removeAppFromGroup(group.id, pkg)
                        }
                    }
                )
            }

            group.domains.sorted().forEach { domain ->
                val unlocked = active && BlockEngine.isDomainTemporarilyUnlocked(domain, state, nowMs)
                TargetRow(
                    title = "🌐 $domain",
                    subtitle = if (unlocked) {
                        "Temporal · ${BlockEngine.formatRemainingTime(state.domainUnlocks[domain]!!, nowMs)}"
                    } else {
                        "Sitio web"
                    },
                    isUnlocked = unlocked,
                    onRelock = { StateStore.relockDomain(domain) },
                    onRemove = {
                        if (active) {
                            onRequestChallenge(ProtectedAction.RemoveDomain(group.id, group.name, domain))
                        } else {
                            StateStore.removeDomainFromGroup(group.id, domain)
                        }
                    }
                )
            }
        }
    }
}

@Composable
private fun TargetRow(
    title: String,
    subtitle: String,
    isUnlocked: Boolean,
    onRelock: () -> Unit,
    onRemove: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(9.dp))
            .background(SlateSurface)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, color = TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            Text(
                text = subtitle,
                color = if (isUnlocked) EmeraldAccent else TextMuted,
                fontSize = 11.sp
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (isUnlocked) {
                ActionChip(label = "Re-bloquear", bg = EmeraldSoft, textColor = EmeraldAccent, onClick = onRelock)
            }
            TextButton(
                onClick = onRemove,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
            ) {
                Text("Quitar", color = TextMuted, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun ActionChip(label: String, bg: Color, textColor: Color, onClick: () -> Unit) {
    Text(
        text = label,
        color = textColor,
        fontSize = 11.5.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp)
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SettingsTab(
    state: FocusState,
    isAccessibilityEnabled: Boolean,
    settingsUnlocked: Boolean,
    onOpenAccessibilitySettings: () -> Unit,
    onRequestChallenge: (ProtectedAction) -> Unit,
    onFeedback: (String, Color) -> Unit
) {
    var pinInput by remember { mutableStateOf("") }
    var pinConfirm by remember { mutableStateOf("") }
    var waitInput by remember(state.waitSeconds) { mutableStateOf(state.waitSeconds.toString()) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(SlateElevated)
                .border(1.dp, SlateBorder, RoundedCornerShape(14.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Estado y privacidad", color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                StatusBadge(
                    if (isAccessibilityEnabled) "Protección activa" else "Desactivado",
                    if (isAccessibilityEnabled) EmeraldAccent else AmberAccent
                )
            }
            Text(
                text = "• Sin permiso de Internet: ningún dato puede salir del teléfono.\n• Sin backups en la nube (allowBackup=false).\n• Pantalla de PIN protegida contra capturas (FLAG_SECURE).\n• Sin procesos en bucle: solo actúa al cambiar de ventana.",
                color = TextMuted,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
            OutlinedButton(onClick = onOpenAccessibilitySettings) {
                Text(
                    if (isAccessibilityEnabled) "Revisar permiso de Accesibilidad" else "Activar permiso de Accesibilidad",
                    color = TextPrimary
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(SlateElevated)
                .border(1.dp, SlateBorder, RoundedCornerShape(14.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("1. PIN o contraseña personal", color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                StatusBadge(
                    if (state.hasPin) "Activo" else "Sin configurar",
                    if (state.hasPin) EmeraldAccent else AmberAccent
                )
            }

            if (!state.hasPin || settingsUnlocked) {
                OutlinedTextField(
                    value = pinInput,
                    onValueChange = { pinInput = it },
                    label = { Text(if (state.hasPin) "Nuevo PIN (mín. 4 caracteres)" else "Crear PIN (mín. 4 caracteres)") },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = pinConfirm,
                    onValueChange = { pinConfirm = it },
                    label = { Text("Confirmar PIN") },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val err = PinCrypto.validatePinFormat(pinInput)
                            when {
                                err != null -> onFeedback(err, RoseDanger)
                                pinInput.trim() != pinConfirm.trim() -> onFeedback("Los dos campos del PIN no coinciden.", RoseDanger)
                                else -> {
                                    StateStore.setPin(pinInput)
                                    pinInput = ""
                                    pinConfirm = ""
                                    onFeedback("PIN guardado con PBKDF2-SHA256.", EmeraldAccent)
                                }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                    ) {
                        Text(if (state.hasPin) "Actualizar PIN" else "Guardar PIN")
                    }
                    if (state.hasPin) {
                        OutlinedButton(onClick = {
                            StateStore.clearPin()
                            onFeedback("PIN eliminado.", AmberAccent)
                        }) {
                            Text("Quitar PIN", color = RoseDanger)
                        }
                    }
                }
            } else {
                Text(
                    text = "Tu PIN está protegido con PBKDF2-SHA256 (120.000 iteraciones). Para cambiarlo o quitarlo, supera los filtros.",
                    color = TextMuted,
                    fontSize = 12.5.sp
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { onRequestChallenge(ProtectedAction.UnlockSettings) }) {
                        Text("Desbloquear ajustes", color = TextPrimary)
                    }
                    TextButton(onClick = { onRequestChallenge(ProtectedAction.ResetForgottenPin) }) {
                        Text("¿Olvidaste tu PIN? (120s)", color = TextMuted)
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(SlateElevated)
                .border(1.dp, SlateBorder, RoundedCornerShape(14.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text("2. Cuenta atrás activa (5–120s)", color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            Text(
                text = "Aumentar el tiempo es inmediato. Reducirlo exige desbloquear los ajustes.",
                color = TextMuted,
                fontSize = 12.sp
            )

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = waitInput,
                    onValueChange = { waitInput = it.filter(Char::isDigit).take(3) },
                    label = { Text("Segundos") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.width(120.dp)
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(15, 20, 30, 60).forEach { sec ->
                        ActionChip(label = "${sec}s", bg = SlateSurface, textColor = TextPrimary) {
                            waitInput = sec.toString()
                        }
                    }
                }
            }

            Button(
                onClick = {
                    val requested = waitInput.toIntOrNull()?.coerceIn(
                        FocusState.MIN_WAIT_SECONDS,
                        FocusState.MAX_WAIT_SECONDS
                    )
                    if (requested == null) {
                        onFeedback("Introduce un valor entre 5 y 120 segundos.", RoseDanger)
                    } else if (requested < state.waitSeconds && !settingsUnlocked) {
                        onFeedback("Reducir el tiempo requiere desbloquear los ajustes primero.", RoseDanger)
                        onRequestChallenge(ProtectedAction.UnlockSettings)
                    } else {
                        StateStore.setWaitSeconds(requested)
                        onFeedback("Cuenta atrás guardada en ${requested}s.", EmeraldAccent)
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
            ) {
                Text("Guardar duración")
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CreateGroupDialog(
    onCreate: (name: String, mode: GroupMode, durationMinutes: Int?) -> Unit,
    onDismiss: () -> Unit
) {
    var name by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf(GroupMode.TIMER) }
    var minutesInput by remember { mutableStateOf("120") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = SlateElevated,
        title = { Text("Nuevo grupo de bloqueo", color = TextPrimary, fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(FocusState.MAX_GROUP_NAME_LENGTH) },
                    label = { Text("Nombre (ej. Redes sociales, Estudio)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                Text("Modo inicial", color = TextMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(
                        GroupMode.TIMER to "Temporizador",
                        GroupMode.PERMANENT to "Permanente",
                        GroupMode.OFF to "Inactivo"
                    ).forEach { (itemMode, label) ->
                        val selected = mode == itemMode
                        ActionChip(
                            label = label,
                            bg = if (selected) IndigoSoft else SlateSurface,
                            textColor = if (selected) IndigoPrimary else TextMuted
                        ) { mode = itemMode }
                    }
                }

                if (mode == GroupMode.TIMER) {
                    OutlinedTextField(
                        value = minutesInput,
                        onValueChange = { minutesInput = it.filter(Char::isDigit).take(4) },
                        label = { Text("Duración en minutos (5–1440)") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.fillMaxWidth()
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FocusState.GROUP_TIMER_PRESETS.forEach { mins ->
                            val label = if (mins < 60) "${mins}m" else "${mins / 60}h"
                            ActionChip(label = label, bg = CyanSoft, textColor = CyanAccent) {
                                minutesInput = mins.toString()
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val cleanName = name.trim()
                    if (cleanName.isNotEmpty()) {
                        val mins = if (mode == GroupMode.TIMER) {
                            (minutesInput.toIntOrNull() ?: 120).coerceIn(
                                FocusState.MIN_TIMER_MINUTES,
                                FocusState.MAX_TIMER_MINUTES
                            )
                        } else {
                            null
                        }
                        onCreate(cleanName, mode, mins)
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
            ) {
                Text("Crear")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancelar") }
        }
    )
}

@Composable
private fun ProtectedActionDialog(
    action: ProtectedAction,
    state: FocusState,
    onDismiss: () -> Unit,
    onConfirmed: (Int?) -> Unit
) {
    val isResetPin = action is ProtectedAction.ResetForgottenPin
    val waitSeconds = if (isResetPin) FocusState.PIN_RESET_WAIT_SECONDS else state.waitSeconds

    val meta = when (action) {
        is ProtectedAction.DeactivateGroup -> ChallengeMeta(
            "Grupo activo",
            "¿Desactivar «${action.groupName}»?",
            "Supera los filtros para pasar este grupo a inactivo.",
            "Desactivar grupo",
            true,
            emptyList()
        )
        is ProtectedAction.DeleteGroup -> ChallengeMeta(
            "Grupo activo",
            "¿Eliminar «${action.groupName}»?",
            "Este grupo está activo. Supera los filtros para eliminarlo.",
            "Eliminar grupo",
            true,
            emptyList()
        )
        is ProtectedAction.RemoveApp -> ChallengeMeta(
            "Protección de lista",
            "¿Quitar ${action.appLabel}?",
            "Pertenece al grupo activo «${action.groupName}». Supera los filtros para quitarla.",
            "Quitar app",
            true,
            emptyList()
        )
        is ProtectedAction.RemoveDomain -> ChallengeMeta(
            "Protección de lista",
            "¿Quitar ${action.domain}?",
            "Pertenece al grupo activo «${action.groupName}». Supera los filtros para quitarlo.",
            "Quitar web",
            true,
            emptyList()
        )
        is ProtectedAction.RemoveAppLimit -> ChallengeMeta(
            "Límite diario",
            "¿Quitar límite de ${action.appLabel}?",
            "Supera los filtros para eliminar el límite de uso diario de esta app.",
            "Quitar límite",
            true,
            emptyList()
        )
        is ProtectedAction.IncreaseAppLimit -> ChallengeMeta(
            "Límite diario",
            "¿Subir límite de ${action.appLabel} a ${action.newLimitMinutes} min/día?",
            "Aumentar un límite diario ya activo exige superar los filtros.",
            "Subir a ${action.newLimitMinutes} min/día",
            false,
            emptyList()
        )
        is ProtectedAction.RemoveDomainLimit -> ChallengeMeta(
            "Límite diario",
            "¿Quitar límite de ${action.domain}?",
            "Supera los filtros para eliminar el límite diario de esta web.",
            "Quitar límite",
            true,
            emptyList()
        )
        is ProtectedAction.IncreaseDomainLimit -> ChallengeMeta(
            "Límite diario",
            "¿Subir límite de ${action.domain} a ${action.newLimitMinutes} min/día?",
            "Aumentar un límite diario ya activo exige superar los filtros.",
            "Subir a ${action.newLimitMinutes} min/día",
            false,
            emptyList()
        )
        ProtectedAction.PauseAll -> ChallengeMeta(
            "Pausa global",
            "¿Pausar todo FocusGuard?",
            "Supera los filtros y elige la duración de la pausa.",
            "Confirmar pausa",
            false,
            FocusState.PAUSE_DURATION_OPTIONS
        )
        ProtectedAction.UnlockSettings -> ChallengeMeta(
            "Ajustes protegidos",
            "Desbloquear edición de ajustes",
            "Se habilitará una ventana de 5 minutos para reducir la espera o cambiar el PIN.",
            "Desbloquear ajustes",
            false,
            emptyList()
        )
        ProtectedAction.ResetForgottenPin -> ChallengeMeta(
            "Recuperación de PIN",
            "Restablecer PIN olvidado",
            "Completa la espera activa de 120 segundos para borrar el PIN anterior y crear uno nuevo.",
            "Restablecer PIN",
            true,
            emptyList()
        )
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .verticalScroll(rememberScrollState())
        ) {
            ChallengeCard(
                badgeText = meta.badge,
                badgeColor = if (meta.isDanger) RoseDanger else AmberAccent,
                title = meta.title,
                subtitle = meta.subtitle,
                requiredWaitSeconds = waitSeconds,
                hasPin = state.hasPin,
                skipPinStep = isResetPin,
                pinHashHex = state.pinHashHex,
                pinSaltHex = state.pinSaltHex,
                durationOptions = meta.durations,
                confirmButtonLabel = meta.confirmLabel,
                isDangerConfirm = meta.isDanger,
                cancelButtonLabel = "Cancelar",
                onCancel = onDismiss,
                onComplete = onConfirmed
            )
        }
    }
}

private data class ChallengeMeta(
    val badge: String,
    val title: String,
    val subtitle: String,
    val confirmLabel: String,
    val isDanger: Boolean,
    val durations: List<Int>
)
