/**
 * 卫青 · 主脑的客户配置（L4）。**整个主脑只有这一个文件允许写客户编号和客户事实**，
 * 守卫测试 __tests__/guard.test.ts 钉住其余文件。
 *
 * 加一家客户 = 在这里加一行；不改共享代码。合格客人怎么算（阶段）不在这里，
 * 读的是这家客户自己的广告设置（巡察那边已经按它算好了）。
 */
import type { HistoryReference } from './types'

export interface HeadClientConfig {
  clientId: string
  /** 消息抬头里的客户称呼 */
  label: string
  /** 每个合格客人的目标成本（账户币种）；PM 没定 = null，消息里照实说「还没定」，主脑不许自己定 */
  targetCostPerQualified: number | null
  /** 历史水平，只当参考，必须写清出处；没有 = null */
  history: HistoryReference | null
}

export const WEIQING_HEAD_CLIENTS: readonly HeadClientConfig[] = [
  {
    clientId: 'c0000000-0000-0000-0000-000000000000',
    label: 'CTS',
    // 12-05 查：广告设置、目标卡、计划里都没有「每个合格客人」的目标成本，等 PM 定。
    targetCostPerQualified: null,
    history: {
      value: 142,
      currency: 'NZD',
      source: '10-05~11-03 那 30 天的广告花费 ÷ 合格客人，12-04 查老版 ME',
    },
  },
]

export function headClientConfig(clientId: string): HeadClientConfig | null {
  return WEIQING_HEAD_CLIENTS.find(c => c.clientId === clientId) ?? null
}
