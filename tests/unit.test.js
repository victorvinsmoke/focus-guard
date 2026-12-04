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
  isBlockerPaused,
  isDomainActivelyBlocked,
  isDomainTemporarilyUnlocked,
  isGroupActive
} from "../src/lib/rules.js";
import { sanitizeState, toPublicState } from "../src/lib/storage.js";

const results = [];

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err?.stack || String(err) });
  }
}

function assertEqual(actual, expected, msg = "") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`${msg ? msg + ": " : ""}Expected ${e}, got ${a}`);
  }
}

function assert(cond, msg = "Assertion failed") {
  if (!cond) throw new Error(msg);
}

// --- domain.js tests ---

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

// --- crypto.js tests ---

await test("validatePinFormat enforces 4-64 char length", () => {
  assertEqual(validatePinFormat("123").ok, false);
  assertEqual(validatePinFormat("1234").ok, true);
  assertEqual(validatePinFormat("a".repeat(65)).ok, false);
});

await test("hashPin and verifyPin work with PBKDF2-SHA256 and unique salts", async () => {
  const h1 = await hashPin("mi-pin-2026");
  const h2 = await hashPin("mi-pin-2026");

  assert(h1.saltHex !== h2.saltHex, "Salts must be random");
  assert(h1.hashHex !== h2.hashHex, "Hashes with different salts must differ");
  assertEqual(await verifyPin("mi-pin-2026", h1.hashHex, h1.saltHex), true);
  assertEqual(await verifyPin("mi-pin-2026", h2.hashHex, h2.saltHex), true);
  assertEqual(await verifyPin("wrong-pin", h1.hashHex, h1.saltHex), false);
});

// --- rules.js tests (groups + timers + unlocks + pause) ---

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
    unlocks: {
      "instagram.com": now + 60_000
    },
    pausedUntil: null
  };

  assertEqual(isGroupActive(state.groups[0], now), true);
  assertEqual(isGroupActive(state.groups[1], now), true);
  assertEqual(isGroupActive(state.groups[2], now), false);
  assertEqual(isGroupActive(state.groups[3], now), false);

  assertEqual(getActiveGroupDomains(state, now), ["instagram.com", "reddit.com", "youtube.com"]);
  assertEqual(
    getActiveGroupsForDomain("youtube.com", state, now).map((g) => g.id),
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

// --- challenge.js tests ---

await test("challenge timing validation and timer bounds", () => {
  assertEqual(clampWaitSeconds(1), 5);
  assertEqual(clampWaitSeconds(999), 120);
  assertEqual(clampWaitSeconds("bad"), DEFAULT_WAIT_SECONDS);
  assertEqual(parseGroupTimerMinutes(4), null);
  assertEqual(parseGroupTimerMinutes(120), 120);
  assertEqual(parseGroupTimerMinutes(2000), null);
  assertEqual(getRequiredWaitSeconds("reset_pin", { waitSeconds: 10 }), PIN_RESET_WAIT_SECONDS);
  assertEqual(getRequiredWaitSeconds("deactivate_group", { waitSeconds: 25 }), 25);

  const start = 10_000;
  const rec = createChallengeRecord({
    id: "test-1",
    action: "deactivate_group",
    groupId: "study",
    requiredWaitSeconds: 20,
    now: start
  });

  assertEqual(validateChallengeTiming(rec, start + 5_000).reason, "TOO_FAST");
  assertEqual(validateChallengeTiming(rec, start + 19_600).ok, true);
  assertEqual(validateChallengeTiming(rec, start + 20 * 60 * 1000).reason, "EXPIRED");
  assertEqual(isSettingsSessionActive(start + 1000, start), true);
  assertEqual(isSettingsSessionActive(start - 1000, start), false);
});

// --- storage.js migration & sanitization tests ---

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

  const pub = toPublicState(migrated);
  assertEqual(pub.settings.hasPin, true);
  assertEqual(pub.settings.pinHash, undefined);
  assertEqual(pub.settings.pinSalt, undefined);
});

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;

const lines = [
  `FocusGuard Test Suite: ${passed} passed, ${failed} failed`,
  ...results.map((r) => (r.ok ? `PASS: ${r.name}` : `FAIL: ${r.name}\n  ${r.error}`))
];

const out = document.getElementById("test-output");
out.textContent = lines.join("\n");
document.body.dataset.testStatus = failed === 0 ? "PASS" : "FAIL";

if (new URLSearchParams(window.location.search).get("report") === "1") {
  fetch("/__test_report__", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passed, failed, output: lines.join("\n") })
  }).catch(() => {});
}
