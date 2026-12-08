package com.focusguard.app.ui

import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.focusguard.app.core.PinCrypto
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
import com.focusguard.app.ui.theme.SlateBorder
import com.focusguard.app.ui.theme.SlateElevated
import com.focusguard.app.ui.theme.SlateSurface
import com.focusguard.app.ui.theme.TextMuted
import com.focusguard.app.ui.theme.TextPrimary
import kotlinx.coroutines.delay
import kotlin.math.ceil

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ChallengeCard(
    badgeText: String,
    badgeColor: Color,
    title: String,
    subtitle: String,
    contextPills: List<Pair<String, Color>> = emptyList(),
    requiredWaitSeconds: Int,
    hasPin: Boolean,
    skipPinStep: Boolean = false,
    pinHashHex: String?,
    pinSaltHex: String?,
    durationOptions: List<Int> = emptyList(),
    confirmButtonLabel: String,
    isDangerConfirm: Boolean = false,
    cancelButtonLabel: String = "Volver al estudio",
    onCancel: () -> Unit,
    onComplete: (selectedMinutes: Int?) -> Unit
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var isResumed by remember { mutableStateOf(true) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> isResumed = true
                Lifecycle.Event.ON_PAUSE -> isResumed = false
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    var currentStep by remember { mutableIntStateOf(1) }
    var countdownStarted by remember { mutableStateOf(false) }
    var activeElapsedMs by remember { mutableLongStateOf(0L) }
    val totalWaitMs = requiredWaitSeconds * 1_000L

    var pinInput by remember { mutableStateOf("") }
    var showPin by remember { mutableStateOf(false) }
    var pinError by remember { mutableStateOf<String?>(null) }
    var pinCooldownSeconds by remember { mutableIntStateOf(0) }

    var selectedDuration by remember(durationOptions) {
        mutableStateOf(durationOptions.firstOrNull())
    }

    // Monotonic elapsedRealtime() loop pauses automatically when app leaves foreground.
    LaunchedEffect(countdownStarted, isResumed, currentStep) {
        if (!countdownStarted || currentStep != 1) return@LaunchedEffect
        var lastTick = SystemClock.elapsedRealtime()
        while (currentStep == 1 && countdownStarted) {
            delay(100L)
            val now = SystemClock.elapsedRealtime()
            val delta = (now - lastTick).coerceIn(0L, 250L)
            lastTick = now
            if (isResumed) {
                activeElapsedMs = (activeElapsedMs + delta).coerceAtMost(totalWaitMs)
                if (activeElapsedMs >= totalWaitMs) {
                    currentStep = if (hasPin && !skipPinStep) 2 else 3
                }
            }
        }
    }

    LaunchedEffect(pinCooldownSeconds) {
        if (pinCooldownSeconds > 0) {
            delay(1_000L)
            pinCooldownSeconds -= 1
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(SlateElevated)
            .border(1.dp, SlateBorder, RoundedCornerShape(18.dp))
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "FocusGuard",
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp
            )
            StatusBadge(text = badgeText, color = badgeColor)
        }

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = title,
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 20.sp,
                lineHeight = 25.sp
            )
            Text(
                text = subtitle,
                color = TextMuted,
                fontSize = 13.sp,
                lineHeight = 18.sp
            )
            if (contextPills.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.padding(top = 4.dp)
                ) {
                    contextPills.forEach { (text, color) ->
                        StatusBadge(text = text, color = color)
                    }
                }
            }
        }

        // Stepper
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            StepIndicator(
                number = 1,
                label = "Espera",
                state = if (currentStep > 1) StepVisual.DONE else StepVisual.ACTIVE,
                modifier = Modifier.weight(1f)
            )
            StepIndicator(
                number = 2,
                label = if (skipPinStep || !hasPin) "Sin PIN" else "PIN",
                state = when {
                    currentStep > 2 -> StepVisual.DONE
                    currentStep == 2 -> StepVisual.ACTIVE
                    else -> StepVisual.PENDING
                },
                modifier = Modifier.weight(1f)
            )
            StepIndicator(
                number = 3,
                label = "Confirmar",
                state = if (currentStep == 3) StepVisual.ACTIVE else StepVisual.PENDING,
                modifier = Modifier.weight(1f)
            )
        }

        when (currentStep) {
            1 -> {
                val remainingMs = (totalWaitMs - activeElapsedMs).coerceAtLeast(0L)
                val remainingSec = ceil(remainingMs / 1000.0).toInt()
                val progressFraction = if (totalWaitMs > 0) remainingMs.toFloat() / totalWaitMs else 0f

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier.size(144.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Canvas(modifier = Modifier.size(144.dp)) {
                            val stroke = Stroke(width = 8.dp.toPx(), cap = StrokeCap.Round)
                            drawArc(
                                color = Color(0x2894A3B8),
                                startAngle = -90f,
                                sweepAngle = 360f,
                                useCenter = false,
                                style = stroke
                            )
                            drawArc(
                                color = if (!isResumed && countdownStarted) AmberAccent else IndigoPrimary,
                                startAngle = -90f,
                                sweepAngle = 360f * progressFraction,
                                useCenter = false,
                                style = stroke
                            )
                        }
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "$remainingSec",
                                color = TextPrimary,
                                fontSize = 34.sp,
                                fontWeight = FontWeight.ExtraBold
                            )
                            Text(
                                text = if (!isResumed && countdownStarted) "en pausa" else "segundos",
                                color = TextMuted,
                                fontSize = 11.sp
                            )
                        }
                    }
                }

                Text(
                    text = if (countdownStarted) {
                        "Permanece en esta pantalla hasta que el contador llegue a 0."
                    } else {
                        "La cuenta atrás se pausa automáticamente si cambias de aplicación."
                    },
                    color = TextMuted,
                    fontSize = 12.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth()
                )

                Button(
                    onClick = onCancel,
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                ) {
                    Text(cancelButtonLabel, fontWeight = FontWeight.SemiBold)
                }

                if (!countdownStarted) {
                    OutlinedButton(
                        onClick = { countdownStarted = true },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Iniciar filtros (${requiredWaitSeconds}s)", color = TextPrimary)
                    }
                }
            }

            2 -> {
                InfoBanner(
                    text = "Filtro 1 superado. Introduce tu PIN o contraseña personal.",
                    bgColor = EmeraldSoft,
                    textColor = EmeraldAccent
                )

                OutlinedTextField(
                    value = pinInput,
                    onValueChange = {
                        pinInput = it
                        pinError = null
                    },
                    label = { Text("PIN o contraseña personal") },
                    singleLine = true,
                    enabled = pinCooldownSeconds == 0,
                    visualTransformation = if (showPin) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    trailingIcon = {
                        TextButton(onClick = { showPin = !showPin }) {
                            Text(if (showPin) "Ocultar" else "Ver", fontSize = 12.sp)
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                )

                if (pinError != null) {
                    Text(text = pinError!!, color = RoseDanger, fontSize = 12.sp)
                }

                Button(
                    onClick = {
                        val verified = PinCrypto.verifyPin(pinInput, pinHashHex, pinSaltHex)
                        if (verified) {
                            pinInput = ""
                            pinError = null
                            currentStep = 3
                        } else {
                            pinInput = ""
                            pinError = "PIN o contraseña incorrectos."
                            pinCooldownSeconds = 2
                        }
                    },
                    enabled = pinCooldownSeconds == 0 && pinInput.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = IndigoPrimary)
                ) {
                    Text(
                        if (pinCooldownSeconds > 0) "Espera ${pinCooldownSeconds}s…" else "Verificar PIN",
                        fontWeight = FontWeight.SemiBold
                    )
                }

                TextButton(onClick = onCancel, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(cancelButtonLabel, color = TextMuted)
                }
            }

            3 -> {
                if (!hasPin && !skipPinStep) {
                    InfoBanner(
                        text = "No tienes PIN configurado todavía. Añade uno en Ajustes para activar el 2.º filtro.",
                        bgColor = AmberSoft,
                        textColor = AmberAccent
                    )
                } else {
                    InfoBanner(
                        text = "Filtros superados.",
                        bgColor = EmeraldSoft,
                        textColor = EmeraldAccent
                    )
                }

                if (durationOptions.isNotEmpty()) {
                    Text(
                        text = "Elige la duración",
                        color = TextMuted,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        durationOptions.forEach { mins ->
                            val selected = selectedDuration == mins
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(if (selected) IndigoSoft else SlateSurface)
                                    .border(
                                        1.dp,
                                        if (selected) IndigoPrimary else SlateBorder,
                                        RoundedCornerShape(12.dp)
                                    )
                                    .clickable { selectedDuration = mins }
                                    .padding(vertical = 12.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Text(
                                    text = "$mins",
                                    color = TextPrimary,
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 18.sp
                                )
                                Text("min", color = TextMuted, fontSize = 11.sp)
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(2.dp))

                Button(
                    onClick = { onComplete(selectedDuration) },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (isDangerConfirm) RoseDanger else IndigoPrimary
                    )
                ) {
                    Text(confirmButtonLabel, fontWeight = FontWeight.SemiBold)
                }

                TextButton(onClick = onCancel, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(cancelButtonLabel, color = TextMuted)
                }
            }
        }
    }
}

enum class StepVisual { PENDING, ACTIVE, DONE }

@Composable
private fun StepIndicator(
    number: Int,
    label: String,
    state: StepVisual,
    modifier: Modifier = Modifier
) {
    val bg = when (state) {
        StepVisual.DONE -> EmeraldSoft
        StepVisual.ACTIVE -> IndigoSoft
        StepVisual.PENDING -> SlateSurface
    }
    val borderColor = when (state) {
        StepVisual.DONE -> EmeraldAccent.copy(alpha = 0.45f)
        StepVisual.ACTIVE -> IndigoPrimary.copy(alpha = 0.6f)
        StepVisual.PENDING -> SlateBorder
    }
    val textColor = when (state) {
        StepVisual.DONE -> EmeraldAccent
        StepVisual.ACTIVE -> TextPrimary
        StepVisual.PENDING -> TextMuted
    }

    Row(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .border(1.dp, borderColor, RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Text("$number.", color = textColor, fontWeight = FontWeight.Bold, fontSize = 11.sp)
        Text(label, color = textColor, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
fun StatusBadge(text: String, color: Color) {
    val bg = when (color) {
        EmeraldAccent -> EmeraldSoft
        CyanAccent -> CyanSoft
        AmberAccent -> AmberSoft
        RoseDanger -> RoseSoft
        IndigoPrimary -> IndigoSoft
        else -> SlateSurface
    }
    Text(
        text = text,
        color = color,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 9.dp, vertical = 3.dp)
    )
}

@Composable
fun InfoBanner(text: String, bgColor: Color, textColor: Color) {
    Text(
        text = text,
        color = textColor,
        fontSize = 12.sp,
        lineHeight = 17.sp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(bgColor)
            .padding(horizontal = 12.dp, vertical = 9.dp)
    )
}
