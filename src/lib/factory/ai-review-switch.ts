/**
 * Per-client opt-in: may an agent review this client's films and daily-plan image Posts
 * (clients.factory_config.ai_review.enabled)? One reader, so both approval endpoints and the morning message agree on
 * whose job a review is. Pure.
 * Anything but an explicit `true` means a person reviews.
 */
export function aiReviewEnabled(factoryConfig: unknown): boolean {
  if (!factoryConfig || typeof factoryConfig !== 'object' || Array.isArray(factoryConfig)) return false
  const section = (factoryConfig as Record<string, unknown>).ai_review
  if (!section || typeof section !== 'object' || Array.isArray(section)) return false
  return (section as Record<string, unknown>).enabled === true
}
