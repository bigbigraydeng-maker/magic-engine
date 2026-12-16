/**
 * Remember, in this browser only, that a card was clicked and not yet answered.
 * A refresh or a second tab can then keep waiting instead of offering the button again.
 * Display only: the server still decides, and still writes at most once.
 */

/** Longer than a slow confirm, short enough that a closed page does not lock a card for long. */
export const CLICK_MARK_MS = 90_000

function keyOf(clientId: string, runId: string): string {
  return `me:card-click:${clientId}:${runId}`
}

export function markClick(clientId: string, runId: string): void {
  try {
    localStorage.setItem(keyOf(clientId, runId), String(Date.now()))
  } catch {
    // No storage: the page works as before, it just cannot remember across a refresh.
  }
}

export function clearClick(clientId: string, runId: string): void {
  try {
    localStorage.removeItem(keyOf(clientId, runId))
  } catch {
    // Same as above.
  }
}

export function clickedRecently(clientId: string, runId: string): boolean {
  try {
    const at = Number(localStorage.getItem(keyOf(clientId, runId)))
    const age = Date.now() - at
    return at > 0 && age >= 0 && age < CLICK_MARK_MS
  } catch {
    return false
  }
}
