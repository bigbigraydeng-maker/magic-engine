/**
 * 重新授权不许让一条连接「变弱」（纯函数）。
 *
 * WHY（2026-12-11，169 提的硬要求）：重新授权回来，回调原本直接用这次 Meta 给的权限盖掉旧记录。
 * 换了个账号点、或者在授权页把某项关掉，这一行就少了权限——表单客人、留言回复、快拍都靠这一行，
 * 断了不报错，没人会马上发现。所以：这次给的权限比这条连接原来有的少，就不换上，原来那份照常用，
 * 回跳页上标红写明少了哪几项。
 *
 * 「原来有的」就是这一行现在存的权限，不是代码里写死的清单：换成别的客户、别的平台都一样成立。
 * 存下来的记录要是真少了 ME 功能要用的那几项（不管怎么少的），设置页标红、07:25 四平台体检报「要处理」，
 * 那条走 social-onboarding.ts 的 required 清单，只读 scopes 这一列。
 */

/**
 * 原来有、这次没给的权限（按原来的顺序）。
 * `prior` 为 null = 这条连接以前不存在（第一次连），没有可比的，返回空。
 */
export function droppedScopes(prior: readonly string[] | null, granted: readonly string[]): string[] {
  if (!prior) return []
  const now = new Set(granted)
  return [...new Set(prior)].filter((scope) => !now.has(scope))
}

/** 要求有、记录里没有的权限。记录本身读不懂（不是字符串数组）时返回 null，调用方按「读不懂」处理，不当成齐了。 */
export function missingScopes(have: unknown, required: readonly string[]): string[] | null {
  if (!Array.isArray(have) || !have.every((item) => typeof item === 'string')) return null
  return required.filter((scope) => !(have as string[]).includes(scope))
}
