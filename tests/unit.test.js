import {
  DEFAULT_WAIT_SECONDS,
  PIN_RESET_WAIT_SECONDS,
  clampWaitSeconds,
  createChallengeRecord,
  getRequiredWaitSeconds,
  isSettingsSessionActive,
  parseGroupTimerMinutes,
  validateChallengeTiming
} from "../src/lib/challenge.js";
import { hashPin, validatePinFormat, verifyPin } from "../src/lib/crypto.js";
import {
  extractHostname,
  findMatchingBlockedDomain,
  matchesBlockedDomain,
  normalizeDomain
} from "../src/lib/domain.js";
import {
  buildBlockingRules,
  getActiveGroupDomains,
  getActiveGroupsForDomain,
  getRemainingDailyQuotaMs,
  isBlockerPaused,
  isDomainActivelyBlocked,
  isDomainQuotaExhausted,
  isDomainTemporarilyUnlocked,
  isGroupActive
} from "../src/lib/rules.js";
import { sanitizeState, toPublicState } from "../src/lib/storage.js";
import { formatRemainingTime, getLocalDateKey } from "../src/lib/time.js";

const results = [];

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err?.stack || String(err) });
  }
}

function assertEqual(actual, expected, context = "") {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`${context ? context + ": " : ""}Expected ${expectedJson}, got ${actualJson}`);
  }
}

function assert(condition, message = "Assertion failed") {
  if (!condition) throw new Error(message);
}

await test("normalizeDomain strips protocol, www, path, query, and port", () => {
  assertEqual(normalizeDomain("https://www.YouTube.com/watch?v=abc"), "youtube.com");
  assertEqual(normalizeDomain("http://reddit.com:8080/r/programming?a=1"), "reddit.com");
  assertEqual(normalizeDomain("  WWW.X.COM  "), "x.com");
  assertEqual(normalizeDomain("news.ycombinator.com/newest"), "news.ycombinator.com");
});

await test("normalizeDomain rejects invalid inputs and non-http schemes", () => {
  assertEqual(normalizeDomain(""), null);
  assertEqual(normalizeDomain("not a domain"), null);
  assertEqual(normalizeDomain("localhost"), null);
  assertEqual(normalizeDomain("chrome://extensions"), null);
  assertEqual(normalizeDomain("javascript:alert(1)"), null);
});

await test("matchesBlockedDomain handles exact match, subdomains, and avoids partial suffixes", () => {
  assertEqual(matchesBlockedDomain("youtube.com", "youtube.com"), true);
  assertEqual(matchesBlockedDomain("m.youtube.com", "youtube.com"), true);
  assertEqual(matchesBlockedDomain("music.youtube.com", "youtube.com"), true);
  assertEqual(matchesBlockedDomain("notyoutube.com", "youtube.com"), false);
  assertEqual(matchesBlockedDomain("ycombinator.com", "news.ycombinator.com"), false);
});

await test("extractHostname and findMatchingBlockedDomain pick most specific match", () => {
  assertEqual(extractHostname("chrome://settings"), null);
  assertEqual(extractHostname("https://m.youtube.com/feed"), "m.youtube.com");
  assertEqual(
    findMatchingBlockedDomain("https://m.youtube.com/feed", ["youtube.com", "m.youtube.com"]),
    "m.youtube.com"
  );
  assertEqual(findMatchingBlockedDomain("https://example.org", ["youtube.com"]), null);
});

await test("validatePinFormat enforces 4-64 char length", () => {
  assertEqual(validatePinFormat("123").ok, false);
  assertEqual(validatePinFormat("1234").ok, true);
  assertEqual(validatePinFormat("a".repeat(65)).ok, false);
});

await test("hashPin and verifyPin work with PBKDF2-SHA256 and unique salts", async () => {
  const firstHash = await hashPin("mi-pin-2026");
  const secondHash = await hashPin("mi-pin-2026");

  assert(firstHash.saltHex !== secondHash.saltHex, "Salts must be random");
  assert(firstHash.hashHex !== secondHash.hashHex, "Hashes with different salts must differ");
  assertEqual(await verifyPin("mi-pin-2026", firstHash.hashHex, firstHash.saltHex), true);
  assertEqual(await verifyPin("mi-pin-2026", secondHash.hashHex, secondHash.saltHex), true);
  assertEqual(await verifyPin("wrong-pin", firstHash.hashHex, firstHash.saltHex), false);
});

await test("buildBlockingRules unions active permanent & timed groups, skips off/expired/unlocked", () => {
  const now = 1_000_000;
  const state = {
    groups: [
      {
        id: "social",
        name: "Redes",
        domains: ["instagram.com", "youtube.com"],
        mode: "permanent",
        blockedUntil: null
      },
      {
        id: "study",
        name: "Estudio 2h",
        domains: ["reddit.com", "youtube.com"],
        mode: "timer",
        blockedUntil: now + 7_200_000
      },
      {
        id: "expired",
        name: "Expirado",
        domains: ["twitch.tv"],
        mode: "timer",
        blockedUntil: now - 5_000
      },
      {
        id: "idle",
        name: "Inactivo",
        domains: ["netflix.com"],
        mode: "off",
        blockedUntil: null
      }
    ],
    unlocks: { "instagram.com": now + 60_000 },
    pausedUntil: null
  };

  assertEqual(isGroupActive(state.groups[0], now), true);
  assertEqual(isGroupActive(state.groups[1], now), true);
  assertEqual(isGroupActive(state.groups[2], now), false);
  assertEqual(isGroupActive(state.groups[3], now), false);

  assertEqual(getActiveGroupDomains(state, now), ["instagram.com", "reddit.com", "youtube.com"]);
  assertEqual(
    getActiveGroupsForDomain("youtube.com", state, now).map((group) => group.id),
    ["social", "study"]
  );
  assertEqual(isDomainTemporarilyUnlocked("instagram.com", state, now), true);
  assertEqual(isDomainActivelyBlocked("instagram.com", state, now), false);
  assertEqual(isDomainActivelyBlocked("reddit.com", state, now), true);
  assertEqual(isDomainActivelyBlocked("netflix.com", state, now), false);

  const rules = buildBlockingRules(state, now);
  assertEqual(rules.length, 2);
  assertEqual(rules[0].condition.urlFilter, "||reddit.com^");
  assertEqual(rules[1].condition.urlFilter, "||youtube.com^");

  const pausedState = { ...state, pausedUntil: now + 300_000 };
  assertEqual(isBlockerPaused(pausedState, now), true);
  assertEqual(buildBlockingRules(pausedState, now), []);
});

await test("challenge timing validation and timer bounds", () => {
  assertEqual(clampWaitSeconds(1), 5);
  assertEqual(clampWaitSeconds(999), 120);
  assertEqual(clampWaitSeconds("bad"), DEFAULT_WAIT_SECONDS);
  assertEqual(parseGroupTimerMinutes(4), null);
  assertEqual(parseGroupTimerMinutes(120), 120);
  assertEqual(parseGroupTimerMinutes(2000), null);
  assertEqual(getRequiredWaitSeconds("reset_pin", { waitSeconds: 10 }), PIN_RESET_WAIT_SECONDS);
  assertEqual(getRequiredWaitSeconds("deactivate_group", { waitSeconds: 25 }), 25);

  const startedAt = 10_000;
  const challenge = createChallengeRecord({
    id: "test-1",
    action: "deactivate_group",
    groupId: "study",
    requiredWaitSeconds: 20,
    now: startedAt
  });

  assertEqual(validateChallengeTiming(challenge, startedAt + 5_000).reason, "TOO_FAST");
  assertEqual(validateChallengeTiming(challenge, startedAt + 19_600).ok, true);
  assertEqual(validateChallengeTiming(challenge, startedAt + 20 * 60 * 1000).reason, "EXPIRED");
  assertEqual(isSettingsSessionActive(startedAt + 1000, startedAt), true);
  assertEqual(isSettingsSessionActive(startedAt - 1000, startedAt), false);
});

await test("sanitizeState migrates legacy blockedDomains and expires timed groups", () => {
  const now = 5_000_000;
  const migrated = sanitizeState(
    {
      blockedDomains: ["https://www.YouTube.com", "invalid", "x.com", "youtube.com"],
      unlocks: {
        "youtube.com": now + 10_000,
        "x.com": now - 5_000
      },
      settings: { waitSeconds: 30, pinHash: "abcd", pinSalt: "1234" }
    },
    now
  );

  assertEqual(migrated.groups.length, 1);
  assertEqual(migrated.groups[0].mode, "permanent");
  assertEqual(migrated.groups[0].domains, ["x.com", "youtube.com"]);
  assertEqual(migrated.unlocks, { "youtube.com": now + 10_000 });

  const withTimers = sanitizeState(
    {
      groups: [
        { id: "g1", name: "Estudio", domains: ["reddit.com"], mode: "timer", blockedUntil: now - 10 },
        { id: "g2", name: "Examen", domains: ["twitch.tv"], mode: "timer", blockedUntil: now + 60_000 }
      ]
    },
    now
  );
  assertEqual(withTimers.groups[0].mode, "off");
  assertEqual(withTimers.groups[0].blockedUntil, null);
  assertEqual(withTimers.groups[1].mode, "timer");

  const publicState = toPublicState(migrated);
  assertEqual(publicState.settings.hasPin, true);
  assertEqual(publicState.settings.pinHash, undefined);
  assertEqual(publicState.settings.pinSalt, undefined);
});

await test("formatRemainingTime formats seconds, minutes, and hours", () => {
  const now = 1_000_000;
  assertEqual(formatRemainingTime(now + 42_000, now), "42s");
  assertEqual(formatRemainingTime(now + 5 * 60_000, now), "5 min");
  assertEqual(formatRemainingTime(now + 120 * 60_000, now), "2h");
  assertEqual(formatRemainingTime(now + 115 * 60_000, now), "1h 55m");
});

await test("daily limits block only when quota is exhausted and reset on a new day", () => {
  const todayMs = new Date(2026, 11, 8, 12, 0, 0).getTime();
  const tomorrowMs = new Date(2026, 11, 9, 0, 5, 0).getTime();
  const state = {
    groups: [],
    dailyLimits: { "youtube.com": 30, "twitch.tv": 15 },
    dailyUsage: {
      date: getLocalDateKey(todayMs),
      domains: {
        "youtube.com": 30 * 60_000,
        "twitch.tv": 10 * 60_000
      }
    },
    unlocks: {},
    pausedUntil: null
  };

  assertEqual(isDomainQuotaExhausted("youtube.com", state, todayMs), true);
  assertEqual(isDomainQuotaExhausted("twitch.tv", state, todayMs), false);
  assertEqual(getRemainingDailyQuotaMs("twitch.tv", state, todayMs), 5 * 60_000);
  assertEqual(isDomainActivelyBlocked("youtube.com", state, todayMs), true);
  assertEqual(isDomainActivelyBlocked("twitch.tv", state, todayMs), false);
  assertEqual(buildBlockingRules(state, todayMs).length, 1);

  // Next calendar day resets usage automatically
  assertEqual(isDomainQuotaExhausted("youtube.com", state, tomorrowMs), false);
  assertEqual(buildBlockingRules(state, tomorrowMs).length, 0);
});

const passed = results.filter((entry) => entry.ok).length;
const failed = results.filter((entry) => !entry.ok).length;

const lines = [
  `FocusGuard Test Suite: ${passed} passed, ${failed} failed`,
  ...results.map((entry) =>
    entry.ok ? `PASS: ${entry.name}` : `FAIL: ${entry.name}\n  ${entry.error}`
  )
];

const outputEl = document.getElementById("test-output");
outputEl.textContent = lines.join("\n");
document.body.dataset.testStatus = failed === 0 ? "PASS" : "FAIL";

if (new URLSearchParams(window.location.search).get("report") === "1") {
  fetch("/__test_report__", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passed, failed, output: lines.join("\n") })
  }).catch(() => {});
}
