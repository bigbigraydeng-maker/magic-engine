/**
 * Per-key call budget for the desk device endpoint: 6 calls per rolling minute.
 *
 * In-process only. A device polls once a minute, so this guards against a
 * runaway firmware loop, not against a determined attacker (the key itself is
 * the boundary). With several Render instances each instance keeps its own
 * window, which only makes the limit looser — never blocks a healthy device.
 */
export const DESK_CALLS_PER_MINUTE = 6
const WINDOW_MS = 60_000
const MAX_TRACKED_KEYS = 5_000

const calls = new Map<string, number[]>()

export function allowDeskCall(keyId: string, nowMs: number): boolean {
  const recent = (calls.get(keyId) ?? []).filter((t) => nowMs - t < WINDOW_MS)
  if (recent.length >= DESK_CALLS_PER_MINUTE) {
    calls.set(keyId, recent)
    return false
  }
  recent.push(nowMs)
  if (!calls.has(keyId) && calls.size >= MAX_TRACKED_KEYS) calls.clear()
  calls.set(keyId, recent)
  return true
}

/** Test hook. */
export function resetDeskRateLimit(): void {
  calls.clear()
}
