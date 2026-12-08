package com.focusguard.app

import com.focusguard.app.core.BlockEngine
import com.focusguard.app.core.DomainMatcher
import com.focusguard.app.core.PinCrypto
import com.focusguard.app.model.BlockGroup
import com.focusguard.app.model.FocusState
import com.focusguard.app.model.GroupMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreLogicTest {

    @Test
    fun domainNormalizationAndBrowserBarParsing() {
        assertEquals("youtube.com", DomainMatcher.normalizeDomain("https://www.YouTube.com/watch?v=123"))
        assertEquals("reddit.com", DomainMatcher.normalizeDomain("  reddit.com/r/android  "))
        assertEquals("news.ycombinator.com", DomainMatcher.normalizeDomain("news.ycombinator.com"))
        assertNull(DomainMatcher.normalizeDomain("not a domain"))
        assertNull(DomainMatcher.normalizeDomain("chrome://settings"))

        assertEquals("m.youtube.com", DomainMatcher.extractHostFromBrowserBar("m.youtube.com/shorts/abc"))
        assertNull(DomainMatcher.extractHostFromBrowserBar("how to study faster"))
        assertNull(DomainMatcher.extractHostFromBrowserBar("chrome://extensions"))

        assertTrue(DomainMatcher.matchesBlockedDomain("m.youtube.com", "youtube.com"))
        assertFalse(DomainMatcher.matchesBlockedDomain("notyoutube.com", "youtube.com"))
        assertEquals(
            "youtube.com",
            DomainMatcher.findMatchingDomain("m.youtube.com/watch?v=1", setOf("youtube.com", "x.com"))
        )
    }

    @Test
    fun pinCryptoUsesRandomSaltAndConstantTimeVerify() {
        assertNotNull(PinCrypto.validatePinFormat("123"))
        assertNull(PinCrypto.validatePinFormat("2468"))

        val first = PinCrypto.hashPin("estudio2026")
        val second = PinCrypto.hashPin("estudio2026")
        assertNotEquals(first.saltHex, second.saltHex)
        assertNotEquals(first.hashHex, second.hashHex)

        assertTrue(PinCrypto.verifyPin("estudio2026", first.hashHex, first.saltHex))
        assertTrue(PinCrypto.verifyPin("estudio2026", second.hashHex, second.saltHex))
        assertFalse(PinCrypto.verifyPin("wrong-pin", first.hashHex, first.saltHex))
    }

    @Test
    fun blockEngineHandlesAppsDomainsTimersOverlapsAndUnlocks() {
        val now = 10_000_000L
        val social = BlockGroup(
            id = "social",
            name = "Redes",
            apps = setOf("com.instagram.android"),
            domains = setOf("instagram.com", "youtube.com"),
            mode = GroupMode.PERMANENT
        )
        val study = BlockGroup(
            id = "study",
            name = "Estudio 2h",
            apps = setOf("com.google.android.youtube"),
            domains = setOf("reddit.com", "youtube.com"),
            mode = GroupMode.TIMER,
            blockedUntilMs = now + 7_200_000L
        )
        val expired = BlockGroup(
            id = "expired",
            name = "Expirado",
            apps = setOf("com.netflix.mediaclient"),
            domains = setOf("twitch.tv"),
            mode = GroupMode.TIMER,
            blockedUntilMs = now - 5_000L
        )

        val state = FocusState(
            groups = listOf(social, study, expired),
            appUnlocks = mapOf("com.instagram.android" to now + 60_000L),
            domainUnlocks = mapOf("reddit.com" to now + 60_000L)
        )

        // Instagram is temporarily unlocked, YouTube app is blocked, Netflix group expired
        assertFalse(BlockEngine.isAppActivelyBlocked("com.instagram.android", state, now))
        assertTrue(BlockEngine.isAppActivelyBlocked("com.google.android.youtube", state, now))
        assertFalse(BlockEngine.isAppActivelyBlocked("com.netflix.mediaclient", state, now))

        // Reddit web temporarily unlocked, YouTube web blocked by 2 groups, Twitch expired
        assertNull(BlockEngine.findBlockedDomainInBrowserBar("reddit.com/r/all", state, now))
        assertEquals("youtube.com", BlockEngine.findBlockedDomainInBrowserBar("m.youtube.com/watch?v=1", state, now))
        assertEquals(2, BlockEngine.blockingGroupsForDomain("youtube.com", state, now).size)
        assertNull(BlockEngine.findBlockedDomainInBrowserBar("twitch.tv/live", state, now))

        // Anti-impulse activation checks
        assertFalse(BlockEngine.canActivateWithoutChallenge(social, GroupMode.TIMER, 60, now))
        assertFalse(BlockEngine.canActivateWithoutChallenge(study, GroupMode.TIMER, 30, now))
        assertTrue(BlockEngine.canActivateWithoutChallenge(study, GroupMode.TIMER, 180, now))
        assertTrue(BlockEngine.canActivateWithoutChallenge(study, GroupMode.PERMANENT, null, now))
        assertTrue(BlockEngine.canActivateWithoutChallenge(expired, GroupMode.TIMER, 60, now))

        // Pruning transitions expired timer group to OFF
        val pruned = BlockEngine.pruneExpired(state, now)
        assertEquals(GroupMode.OFF, pruned.groups.first { it.id == "expired" }.mode)
        assertNull(pruned.groups.first { it.id == "expired" }.blockedUntilMs)
    }

    @Test
    fun remainingTimeFormatting() {
        val now = 1_000_000L
        assertEquals("45s", BlockEngine.formatRemainingTime(now + 45_000L, now))
        assertEquals("10 min", BlockEngine.formatRemainingTime(now + 10 * 60_000L, now))
        assertEquals("2h", BlockEngine.formatRemainingTime(now + 120 * 60_000L, now))
        assertEquals("1h 55m", BlockEngine.formatRemainingTime(now + 115 * 60_000L, now))
    }
}
