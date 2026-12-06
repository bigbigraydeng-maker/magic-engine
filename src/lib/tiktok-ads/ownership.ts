/**
 * Does this TikTok advertiser belong to this client?
 *
 * Every client shares one TikTok access token (TIKTOK_ADS_ACCESS_TOKEN), so the
 * token alone can reach any advertiser it was granted on. A write path must
 * prove the advertiser is this client's before it touches anything, the way
 * clientOwnsGoogleAdsAccount does for Google.
 *
 * There is no registry of a client's TikTok advertiser yet: `clients` carries
 * only `tiktok_handle`, and nothing writes a `platform_oauth_connections` row
 * with provider 'tiktok'. Until one exists (a database change, PM-merged),
 * ownership cannot be proven, so this always answers false and callers refuse
 * with 403. Replace the body with a lookup once the registry exists; keep the
 * "exactly one client holds this id" rule from the Google check.
 */
export async function clientOwnsTikTokAdvertiser(
  clientId: string,
  advertiserId: unknown,
): Promise<boolean> {
  if (!clientId || typeof advertiserId !== 'string' || !advertiserId.trim()) return false
  return false
}
