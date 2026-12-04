/**
 * Minimal robots.txt reader (the repository has none). Handles User-agent groups,
 * Allow / Disallow with `*` and `$`, longest match wins, Allow wins ties.
 * Input is attacker-supplied: sizes are capped and no pattern runs unbounded.
 */

const MAX_LINES = 2000
const MAX_PATTERN = 200
const MAX_PATH = 500

interface Rule {
  allow: boolean
  pattern: string
}

interface Group {
  agents: string[]
  rules: Rule[]
}

function parseGroups(robotsTxt: string): Group[] {
  const groups: Group[] = []
  let current: Group | null = null
  let lastWasAgent = false
  const lines = robotsTxt.split(/\r?\n/).slice(0, MAX_LINES)
  for (const raw of lines) {
    const line = raw.split('#')[0]?.trim() ?? ''
    const idx = line.indexOf(':')
    if (idx === -1) continue
    const key = line.slice(0, idx).trim().toLowerCase()
    const value = line.slice(idx + 1).trim()
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current) continue
    if (key === 'allow' || key === 'disallow') {
      current.rules.push({ allow: key === 'allow', pattern: value.slice(0, MAX_PATTERN) })
    }
  }
  return groups
}

function patternMatches(pattern: string, path: string): boolean {
  if (pattern === '') return false
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const parts = body.split('*')
  let pos = 0
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? ''
    if (i === 0) {
      if (!path.startsWith(part)) return false
      pos = part.length
      continue
    }
    const found = path.indexOf(part, pos)
    if (found === -1) return false
    pos = found + part.length
  }
  if (!anchored) return true
  const last = parts[parts.length - 1] ?? ''
  return parts.length === 1 ? path === body : path.endsWith(last)
}

/** True when `path` may be fetched by the agent whose token is `uaToken`. */
export function robotsAllows(robotsTxt: string, path: string, uaToken: string): boolean {
  const groups = parseGroups(robotsTxt)
  const token = uaToken.toLowerCase()
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && a !== '' && token.includes(a)))
  const chosen = specific.length > 0 ? specific : groups.filter((g) => g.agents.includes('*'))
  const rules = chosen.flatMap((g) => g.rules)
  const target = path.slice(0, MAX_PATH) || '/'
  let best: Rule | null = null
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, target)) continue
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule
    }
  }
  return best ? best.allow : true
}
