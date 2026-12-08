package com.focusguard.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val SlateBg = Color(0xFF0B1120)
val SlateElevated = Color(0xFF111827)
val SlateSurface = Color(0xFF172033)
val SlateBorder = Color(0x2E94A3B8)
val TextPrimary = Color(0xFFF8FAFC)
val TextMuted = Color(0xFF94A3B8)
val IndigoPrimary = Color(0xFF6366F1)
val IndigoSoft = Color(0x2B6366F1)
val CyanAccent = Color(0xFF22D3EE)
val CyanSoft = Color(0x2806B6D4)
val EmeraldAccent = Color(0xFF10B981)
val EmeraldSoft = Color(0x2610B981)
val AmberAccent = Color(0xFFF59E0B)
val AmberSoft = Color(0x26F59E0B)
val RoseDanger = Color(0xFFF43F5E)
val RoseSoft = Color(0x26F43F5E)

private val FocusDarkColorScheme = darkColorScheme(
    primary = IndigoPrimary,
    onPrimary = Color.White,
    secondary = CyanAccent,
    onSecondary = Color(0xFF082F49),
    tertiary = EmeraldAccent,
    background = SlateBg,
    onBackground = TextPrimary,
    surface = SlateElevated,
    onSurface = TextPrimary,
    surfaceVariant = SlateSurface,
    onSurfaceVariant = TextMuted,
    outline = SlateBorder,
    error = RoseDanger,
    onError = Color.White
)

@Composable
fun FocusGuardTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = FocusDarkColorScheme,
        content = content
    )
}
