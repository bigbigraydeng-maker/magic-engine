/**
 * 卫青 · 主脑的客户名单（L4）。**整个主脑只有这一个文件允许写客户编号和称呼**，
 * 守卫测试 __tests__/guard.test.ts 钉住其余文件。
 *
 * 加一家客户 = 在这里加一行；不改共享代码。这里只放编号和称呼，**不放任何钱数**：
 * 每个合格客人最多花多少、每月最多花多少（这家客户的「框」）是库里的客户配置，主脑每天从那里读
 * （src/lib/ads-strategy/frame/client-frame.ts）；没配就在早报里照实写「还没定」，主脑不许自己定。
 * 合格客人怎么算（阶段）也不在这里，读的是这家客户自己的广告设置（巡察那边已经按它算好了）。
 */
export interface HeadClientConfig {
  clientId: string
  /** 消息抬头里的客户称呼 */
  label: string
}

export const WEIQING_HEAD_CLIENTS: readonly HeadClientConfig[] = [
  { clientId: 'c0000000-0000-0000-0000-000000000000', label: 'CTS' },
]

export function headClientConfig(clientId: string): HeadClientConfig | null {
  return WEIQING_HEAD_CLIENTS.find(c => c.clientId === clientId) ?? null
}
