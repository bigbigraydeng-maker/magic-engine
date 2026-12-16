/**
 * Per-client list of library assets that must never go out on a client's channels (another business's sign, people
 * who are not the client's own customers, a third party's watermark, …). A person used to keep this list in their
 * head while picking pictures; once nobody picks by hand any more, the publish gates have to check it.
 *
 * Setting: `publishing_calendar_config.publish_blocked_asset_ids = ["<client_assets id>", …]` (full ids).
 * Absent or empty = nothing blocked. A list that cannot be read (not an array, a non-id entry, too long) is
 * `readable: false`, and callers refuse to publish rather than guess: a typo must not silently let a picture through.
 * Pure: no I/O. Nothing here names a client.
 */

const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_BLOCKED_ASSETS = 500
export const BLOCKED_ASSET_SETTING = 'publish_blocked_asset_ids'

export type BlockedAssets = { readable: true; ids: ReadonlySet<string> } | { readable: false }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readBlockedAssetIds(calendarConfig: unknown): BlockedAssets {
  if (!isRecord(calendarConfig)) return { readable: true, ids: new Set() }
  const raw = calendarConfig[BLOCKED_ASSET_SETTING]
  if (raw === undefined || raw === null) return { readable: true, ids: new Set() }
  if (!Array.isArray(raw) || raw.length > MAX_BLOCKED_ASSETS) return { readable: false }
  const ids = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string' || !ASSET_ID.test(entry.trim())) return { readable: false }
    ids.add(entry.trim().toLowerCase())
  }
  return { readable: true, ids }
}

/** True when any of the given asset ids (the picture itself, the photo a poster was made from, …) is on the list. */
export function hitsBlockedAsset(blocked: ReadonlySet<string>, assetIds: ReadonlyArray<string | null | undefined>): string | null {
  for (const id of assetIds) {
    if (typeof id === 'string' && blocked.has(id.trim().toLowerCase())) return id
  }
  return null
}
