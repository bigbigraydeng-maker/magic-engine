// Client-specific visual red lines for the 马良 frame check.
// They live in clients.factory_config.review_visual_redlines (client configuration),
// never in this shared code. Example for a client: "A kiwi must never show wings or fly".

const MAX_RULES = 10
const MAX_RULE_CHARS = 300

export const VISUAL_REDLINES_KEY = 'review_visual_redlines'

/** factory_config jsonb → cleaned list of rules. Anything malformed is dropped, never thrown. */
export function parseVisualRedlines(factoryConfig: unknown): string[] {
  if (!factoryConfig || typeof factoryConfig !== 'object' || Array.isArray(factoryConfig)) return []
  const raw = (factoryConfig as Record<string, unknown>)[VISUAL_REDLINES_KEY]
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const rule = item.trim().slice(0, MAX_RULE_CHARS)
    if (rule && !out.includes(rule)) out.push(rule)
    if (out.length >= MAX_RULES) break
  }
  return out
}
