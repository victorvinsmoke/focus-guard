export const MIN_WAIT_SECONDS = 5;
export const MAX_WAIT_SECONDS = 120;
export const DEFAULT_WAIT_SECONDS = 20;
export const PIN_RESET_WAIT_SECONDS = 120;

export const MIN_GROUP_TIMER_MINUTES = 5;
export const MAX_GROUP_TIMER_MINUTES = 24 * 60; // 24 hours
export const GROUP_TIMER_PRESETS = [30, 60, 120, 240];

export const CHALLENGE_TTL_MS = 15 * 60 * 1000;
export const SETTINGS_SESSION_TTL_MS = 5 * 60 * 1000;
const TIMING_TOLERANCE_MS = 500;

export const ALLOWED_UNLOCK_DURATIONS = [5, 10, 15];
export const ALLOWED_PAUSE_DURATIONS = [15, 30, 60];

export const CHALLENGE_ACTIONS = new Set([
  "unlock",
  "remove",
  "pause",
  "settings",
  "reset_pin",
  "deactivate_group",
  "delete_group"
]);

/**
 * Clamps waitSeconds to the allowed integer range [5, 120].
 *
 * @param {number} value
 * @returns {number}
 */
export function clampWaitSeconds(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_WAIT_SECONDS;
  return Math.min(MAX_WAIT_SECONDS, Math.max(MIN_WAIT_SECONDS, parsed));
}

/**
 * Clamps group timer duration in minutes to [5, 1440].
 *
 * @param {number} value
 * @returns {number | null}
 */
export function parseGroupTimerMinutes(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < MIN_GROUP_TIMER_MINUTES || parsed > MAX_GROUP_TIMER_MINUTES) {
    return null;
  }
  return parsed;
}

/**
 * Computes required wait duration in seconds for a given challenge action.
 *
 * @param {string} action
 * @param {{ waitSeconds?: number }} settings
 * @returns {number}
 */
export function getRequiredWaitSeconds(action, settings) {
  if (action === "reset_pin") {
    return PIN_RESET_WAIT_SECONDS;
  }
  return clampWaitSeconds(settings?.waitSeconds ?? DEFAULT_WAIT_SECONDS);
}

/**
 * Creates a validated challenge session record.
 *
 * @param {{ id: string, action: string, domain?: string | null, groupId?: string | null, requiredWaitSeconds: number, now?: number }} params
 */
export function createChallengeRecord({
  id,
  action,
  domain = null,
  groupId = null,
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
    startedAt: now,
    requiredWaitSeconds: clampWaitSeconds(requiredWaitSeconds)
  };
}

/**
 * Validates wall-clock timing for a challenge record to prevent trivial DOM bypasses.
 *
 * @param {{ startedAt: number, requiredWaitSeconds: number } | null | undefined} challenge
 * @param {number} [now]
 * @returns {{ ok: boolean, reason?: string, remainingMs?: number }}
 */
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

/**
 * Checks whether an unlocked settings editing session is still active.
 *
 * @param {number | null | undefined} expiresAt
 * @param {number} [now]
 * @returns {boolean}
 */
export function isSettingsSessionActive(expiresAt, now = Date.now()) {
  return typeof expiresAt === "number" && expiresAt > now;
}
