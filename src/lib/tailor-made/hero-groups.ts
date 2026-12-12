/**
 * Grouping and search for the cover picker.
 *
 * Labels follow "<place> · <detail>" (e.g. "日本 · 京都清水寺（秋景）"); the part before " · "
 * is the group. Groups are derived from the labels themselves, so adding a picture with a new
 * place automatically adds a new filter chip — nothing to register here.
 */

export type HeroChoice = { name: string; label: string }
export type HeroGroup = { key: string; count: number }

const SEP = ' · '

export function heroGroupOf(label: string): string {
  const i = label.indexOf(SEP)
  return (i === -1 ? label : label.slice(0, i)).trim()
}

/** Bigger places first so the chip row scans easily; ties keep the curated list order. */
export function groupHeroChoices(choices: HeroChoice[]): HeroGroup[] {
  const counts = new Map<string, number>()
  for (const c of choices) {
    const g = heroGroupOf(c.label)
    counts.set(g, (counts.get(g) ?? 0) + 1)
  }
  return Array.from(counts, ([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count)
}

/**
 * Filter by group (null = all) and free-text query. A non-empty query searches every group,
 * so typing "京都" finds it even when another chip is selected.
 */
export function filterHeroChoices(
  choices: HeroChoice[],
  group: string | null,
  query: string,
): HeroChoice[] {
  const q = query.trim().toLowerCase()
  if (q) {
    return choices.filter(
      (c) => c.label.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    )
  }
  if (!group) return choices
  return choices.filter((c) => heroGroupOf(c.label) === group)
}
