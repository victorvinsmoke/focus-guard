export const MIN_WAIT_SECONDS = 5;
export const MAX_WAIT_SECONDS = 120;
export const DEFAULT_WAIT_SECONDS = 20;
export const PIN_RESET_WAIT_SECONDS = 120;

export const MIN_GROUP_TIMER_MINUTES = 5;
export const MAX_GROUP_TIMER_MINUTES = 24 * 60;
export const GROUP_TIMER_PRESETS = [30, 60, 120, 240];

export const MIN_DAILY_LIMIT_MINUTES = 1;
export const MAX_DAILY_LIMIT_MINUTES = 12 * 60;
export const DAILY_LIMIT_PRESETS = [15, 30, 45, 60];

export const CHALLENGE_TTL_MS = 15 * 60 * 1000;
export const SETTINGS_SESSION_TTL_MS = 5 * 60 * 1000;
// Allows minor setInterval drift between the challenge tab and the service worker clock.
const TIMING_TOLERANCE_MS = 500;

export const ALLOWED_UNLOCK_DURATIONS = [5, 10, 15];
export const ALLOWED_QUOTA_EXTRA_DURATIONS = [5];
export const ALLOWED_PAUSE_DURATIONS = [15, 30, 60];

export const CHALLENGE_ACTIONS = new Set([
  "unlock",
  "remove",
  "pause",
  "settings",
  "reset_pin",
  "deactivate_group",
  "delete_group",
  "remove_limit",
  "increase_limit"
]);

export function clampWaitSeconds(secondsInput) {
  const parsed = Number.parseInt(secondsInput, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_WAIT_SECONDS;
  return Math.min(MAX_WAIT_SECONDS, Math.max(MIN_WAIT_SECONDS, parsed));
}

export function parseGroupTimerMinutes(minutesInput) {
  const parsed = Number.parseInt(minutesInput, 10);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < MIN_GROUP_TIMER_MINUTES || parsed > MAX_GROUP_TIMER_MINUTES) {
    return null;
  }
  return parsed;
}

export function parseDailyLimitMinutes(minutesInput) {
  const parsed = Number.parseInt(minutesInput, 10);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < MIN_DAILY_LIMIT_MINUTES || parsed > MAX_DAILY_LIMIT_MINUTES) {
    return null;
  }
  return parsed;
}

export function getRequiredWaitSeconds(action, settings) {
  if (action === "reset_pin") return PIN_RESET_WAIT_SECONDS;
  return clampWaitSeconds(settings?.waitSeconds ?? DEFAULT_WAIT_SECONDS);
}

export function createChallengeRecord({
  id,
  action,
  domain = null,
  groupId = null,
  limitMinutes = null,
  requiredWaitSeconds,
  now = Date.now()
}) {
  if (!id || typeof id !== "string") {
    throw new Error("Challenge ID is required");
  }
  if (!CHALLENGE_ACTIONS.has(action)) {
    throw new Error(`Unsupported challenge action: ${action}`);
  }
  return {
    id,
    action,
    domain: domain || null,
    groupId: groupId || null,
    limitMinutes: limitMinutes != null ? parseDailyLimitMinutes(limitMinutes) : null,
    startedAt: now,
    requiredWaitSeconds: clampWaitSeconds(requiredWaitSeconds)
  };
}

export function validateChallengeTiming(challenge, now = Date.now()) {
  if (!challenge || typeof challenge.startedAt !== "number") {
    return { ok: false, reason: "MISSING_CHALLENGE" };
  }

  const elapsedMs = now - challenge.startedAt;
  if (elapsedMs < 0 || elapsedMs > CHALLENGE_TTL_MS) {
    return { ok: false, reason: "EXPIRED" };
  }

  const requiredMs = Math.max(0, challenge.requiredWaitSeconds * 1000 - TIMING_TOLERANCE_MS);
  if (elapsedMs < requiredMs) {
    return {
      ok: false,
      reason: "TOO_FAST",
      remainingMs: requiredMs - elapsedMs
    };
  }

  return { ok: true };
}

export function isSettingsSessionActive(expiresAt, now = Date.now()) {
  return typeof expiresAt === "number" && expiresAt > now;
}
