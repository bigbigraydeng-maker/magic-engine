/**
 * 「有专属审批入口的动作」登记表 —— 全仓**唯一**一张。
 *
 * 🔴 为什么要有它：同一条等人点头的 run，早先会同时出现在
 *    ① 通用 handoff 待办（「审批入口还没上线，回我一句」，链接为空）和
 *    ② 动作自己的专属待办（链接直达专属批准页）里 —— 两条互相矛盾。
 *    通用审批页（`kernel-approval/`）还能对它点「同意」，但那里**只签不执行**，
 *    批完广告不会停，专属页那条随后反而批不了。
 *
 *    登记在这里 = 声明「这个动作的批准只走它自己的入口」。消费方：
 *      · `handoff.ts`         —— 等批准的这类 run 不再发通用待办（查询层就排除）；
 *                               标了 `ownsDeniedTodo` 的，被拒的也不再发；
 *      · `kernel-approval/`   —— 通用审批面对这类 run 服务端拒绝批准，界面给专属页链接；
 *      · 动作自己的待办生成器 —— 链接从这里取，不另写一份路径。
 *
 * 🔴 新增一行的前提（守卫测试盯着）：
 *      · `actionKey` 必须在 `ACTION_REGISTRY` 里；
 *      · `path()` 指向的页面文件必须真实存在；
 *      · 那个专属待办必须从 `action_runs` 读真相（不能只读自己的账表），
 *        否则通用待办一跳过，账表漏记的 run 就从所有待办里消失了。
 *
 * 纯数据 + 纯函数、零 import：服务端和客户端组件都能安全引用。
 */

export interface DedicatedApprovalEntry {
  readonly actionKey: string
  /** 给人看的入口名，出现在待办和通用审批页的链接文案里。 */
  readonly label: string
  /** 站内路径（不含域名）。入参只有 clientId。 */
  readonly path: (clientId: string) => string
  /**
   * true = 被拒（denied）的 run 也由专属待办列（它同样从 `action_runs` 读 denied 真相），
   * 通用 handoff 对这个动作的 denied 不再发「开发欠账」——否则同一件事 PM 看到两条。
   * 不写 = 被拒仍走通用 handoff。
   */
  readonly ownsDeniedTodo?: true
}

export const DEDICATED_APPROVAL_ENTRIES: readonly DedicatedApprovalEntry[] = [
  {
    actionKey: 'governance.p0_confirmation',
    label: '确认卡',
    path: (clientId) => `/dashboard/clients/${encodeURIComponent(clientId)}/confirmation-cards`,
  },
  {
    actionKey: 'ads.auto_pause_on_d3',
    label: '自动暂停',
    /**
     * 2026-11-10：Figma 41-397 独立自动暂停页；广告门「等你点头」标签仍嵌入同款列表。
     * 待办与侧栏链接走 `ad-health/auto-pause`（旧书签仍有效）。
     */
    path: (clientId) => `/dashboard/clients/${encodeURIComponent(clientId)}/ad-health/auto-pause`,
    // 2026-11-04：被拒的暂停建议由 `pm-todo/ads-auto-pause-items.ts` 的「被拦下」一栏列（读 action_runs denied）
    ownsDeniedTodo: true,
  },
  {
    actionKey: 'ads.undo_auto_action',
    label: '撤回自动处理',
    /**
     * 2026-12-06（PM 回「允许」）：撤回的批准只在广告门「今天」标签的「自动处理记录」里点——
     * 那里批了内核才执行撤回。通用审批页只签不执行，批了广告也不会变，所以不许在那里批。
     */
    path: (clientId) => `/dashboard/clients/${encodeURIComponent(clientId)}/ads-health?tab=today`,
  },
  {
    actionKey: 'reputation.reply_review',
    label: '谷歌评价回复',
    // 设置页里「谷歌评价自动回复」那一块：看原文、改字、发出 / 不发都在那里。
    path: (clientId) => `/dashboard/clients/${encodeURIComponent(clientId)}/settings?section=google-review-reply`,
  },
  {
    actionKey: 'reputation.reply_review_praise',
    label: '谷歌评价回复',
    path: (clientId) => `/dashboard/clients/${encodeURIComponent(clientId)}/settings?section=google-review-reply`,
    // 自动回被规则挡下时，同一轮就改排给人点（review-reply/run.ts），不再另发一条「被拒」。
    ownsDeniedTodo: true,
  },
]

export function dedicatedApprovalEntryFor(actionKey: string): DedicatedApprovalEntry | null {
  return DEDICATED_APPROVAL_ENTRIES.find((e) => e.actionKey === actionKey) ?? null
}

export function dedicatedApprovalActionKeys(): string[] {
  return DEDICATED_APPROVAL_ENTRIES.map((e) => e.actionKey)
}

/** 被拒的 run 也由专属待办负责的动作（通用 handoff 跳过它们的 denied）。 */
export function dedicatedDeniedActionKeys(): string[] {
  return DEDICATED_APPROVAL_ENTRIES.filter((e) => e.ownsDeniedTodo === true).map((e) => e.actionKey)
}
