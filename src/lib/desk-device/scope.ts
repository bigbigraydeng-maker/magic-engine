/**
 * Desk device keys reuse `client_api_keys` (one client per key, sha256 at rest,
 * soft revoke, last_used_at). They carry ONLY this scope, so every other
 * client-key endpoint (MCP needs `read:all`, agent/Meta endpoints need their own
 * scopes) rejects them, and the device endpoint rejects every other key.
 */
export const DESK_DEVICE_SCOPE = 'read:device'

export function isDeskDeviceKey(scopes: readonly string[]): boolean {
  return scopes.length === 1 && scopes[0] === DESK_DEVICE_SCOPE
}
