export function formatRemainingTime(expiresAtMs, now = Date.now()) {
  return formatDurationMs(Math.max(0, expiresAtMs - now));
}

export function formatDurationMs(durationMs) {
  const remainingSeconds = Math.max(0, Math.ceil(durationMs / 1000));
  if (remainingSeconds < 60) return `${remainingSeconds}s`;

  const totalMinutes = Math.ceil(remainingSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function getLocalDateKey(nowMs = Date.now()) {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getNextLocalMidnightMs(nowMs = Date.now()) {
  const next = new Date(nowMs);
  next.setHours(24, 0, 1, 0);
  return next.getTime();
}
