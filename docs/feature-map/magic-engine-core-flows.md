# Magic Engine · 核心流程功能地图 v1

> 范围：**本仓库**（Magic Engine 后台 `/dashboard/**`、客户门户 `/portal/**`）。新版 Magic Engine 平台在另一个仓库，不在这里。
> 依据：主干提交 `ef62d21d0`（2026-12-26 晚 NZDT），**只读代码核对**，没打开线上页面、没点任何按钮。行号以该提交为准，代码改了以代码为准。
> 用法和字段说明见 [README](./README.md)；交付时按 [交付带证据模板](../templates/delivery-evidence-template.md) 附流程对照结果。
> 下文路径省略前缀 `src/`；`<客户编号>` 是占位，不写真实值。

## 0. 先读：谁能进哪里（几乎每条流程都受它影响）

鉴权集中在 `middleware.ts`（只管 `/`、`/dashboard/*`、`/portal/*`、`/prospect*`，见 `middleware.ts:256-264`）。

| 身份 | 能进哪里 | 依据 |
|---|---|---|
| 未登录 | 访问 `/dashboard/*` 会跳到 `/login?next=<原路径>` | `middleware.ts:121-125` |
| 全局管理员 | 全部 | `middleware.ts:128-153` |
| 受限管理员（只管某几个客户） | 只能进这些客户的 `/dashboard/clients/<客户编号>/**`；库里配置的那种另外放行客户列表页 | `middleware.ts:133-148, 170-192` |
| 客户账号 | 只能进自己的 `/dashboard/clients/<客户编号>/**`；付费客户另放行 `/dashboard/content`、`/dashboard/visuals` | `middleware.ts:228-249` |
| 门户账号 | 只能进 `/portal/<自己的客户编号>` | `middleware.ts:86-111` |
| 没有成员记录 | 跳 `/unauthorized` | `middleware.ts:196-198` |

**验收时的含义**：
- `/dashboard`、今日待办、视频工厂、等你点头的广告 / 动作、广告经验、AI 可见度这些全局页，只有全局管理员能进。
- 其中好几页（总览、等你点头的广告、广告经验、等你点头的动作）页面本身不再查权限，全靠 middleware 拦。改 middleware 时这几页必须重测「客户账号进不去」。
- 每条流程至少用**两种身份**测：一种能进的，一种不该进的。

## 1. 流程清单

| 编号 | 流程 | 谁用 | 入口 | 有外部副作用 |
|---|---|---|---|---|
| ME-F01 | 后台登录与登录后去向 | 所有人 | `/login` | 否 |
| ME-F02 | 总览与侧栏导航 | 全局管理员 | `/dashboard` | 否 |
| ME-F03 | 今日待办 | 全局管理员 | `/dashboard/today` | 否 |
| ME-F04 | 客户列表与客户首页 | 管理员 / 客户 | `/dashboard/clients`、`/dashboard/clients/<客户编号>` | **删客户** |
| ME-F05 | 社媒日常：审核 → 发布 → 自动发布 | 管理员 | `/dashboard/clients/<客户编号>/daily-plan` | **发 Facebook 帖** |
| ME-F06 | 内容工厂看板 | 管理员 / 客户 | `/dashboard/clients/<客户编号>/content-factory` | **传 YouTube（私密）** |
| ME-F07 | 视频工厂审片 | 全局管理员 | `/dashboard/factory` | **排入发布、改投放预算** |
| ME-F08 | 等你点头的广告（开投确认卡） | 全局管理员 | `/dashboard/ad-approval` | **开投花钱** |
| ME-F09 | 等你点头的动作（签授权） | 全局管理员 | `/dashboard/kernel-approvals` | 只写库 |
| ME-F10 | 广告健康：止损与处方 | 管理员 | `/dashboard/clients/<客户编号>/ads-health` | **改预算、停广告** |
| ME-F11 | 广告经验库 | 全局管理员 | `/dashboard/ad-engine` | 影响所有客户的 AI 提示 |
| ME-F12 | 客人跟进（CRM） | 管理员 / 付费客户 | `/dashboard/clients/<客户编号>/crm` | 抽屉里的发信动作未核 |
| ME-F13 | 商务收件箱 | 管理员 / 付费客户 | `/dashboard/clients/<客户编号>/business-inbox` | 否（只读） |
| ME-F14 | 推广计划 | 管理员 / 付费客户 | `/dashboard/clients/<客户编号>/promo-plan` | 只写库 |
| ME-F15 | AI 可见度追踪 | 全局管理员 | `/dashboard/ai-visibility` | **调外部 AI 引擎** |
| ME-F16 | 自助注册 | 访客 | `/portal/register` | **建客户、发验证码邮件** |
| ME-F17 | 客户门户登录与首页 | 门户客户 | `/portal/login`、`/portal/<客户编号>` | 否 |

## 2. 逐条流程

### ME-F01 后台登录与登录后去向

- **谁用**：所有人。`/login` 不经过 middleware。
- **入口**：`/login`（可带 `next`；`next` 以 `/meta-ads-ai/` 开头时显示中文版）
- **关键操作**：「Continue with Google」，或填邮箱密码点「Sign in →」。
- **预期结果**（`lib/auth/resolve-redirect.ts`）：
  - 管理员：`next` 以 `/dashboard` 开头就去 `next`，否则去 `/dashboard`（:61-63）；
  - 门户账号：去 `/portal/<客户编号>`（:104-106）；
  - 从扫描页来的：去 `/prospect`（:122-144）；
  - 自助账号：由 `resolveSelfServeLanding` 决定（**未核到**具体落点）。
- **验收标准**：
  - 错密码显示「Email or password is incorrect.」，不跳页；
  - 管理员带 `next=/dashboard/today` 登录后落在今日待办；
  - 客户账号登录后落在自己的客户页，手动改地址去别的客户被弹回；
  - 页面没有「忘记密码」，只有「Need a password? Ask your Magic Engine administrator…」。
- **副作用与红线**：自助客户首次验证会写一笔奖励额度（`resolve-redirect.ts:97-101`），用测试账号。
- **代码位置**：`app/login/page.tsx`、`app/login/login-form.tsx`、`lib/auth/resolve-redirect.ts`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F02 总览与侧栏导航

- **谁用**：全局管理员（`app/dashboard/layout.tsx:11` 要求登录）。
- **入口**：`/dashboard`
- **关键操作**：页面只有跳转链接（「Generate content」「Generate visuals」「All clients →」等）。左侧窄栏：首页、今日待办、客户、审批、视频工厂、系统健康（`app/dashboard/shell/global-platform-rail.tsx:7-30`）；平台侧栏分「今天 / 等你点头 / 客户 / 数据与报告 / 系统 / 其他业务」（`app/dashboard/admin-sections.ts:3-61`）。进入某客户后换成客户侧栏：概览、广告、社媒、客人、行业工具、更多（`app/dashboard/shell/client-fde-nav.ts:88-131`）。
- **预期结果**：标题「Overview」，汇总全部客户。
- **验收标准**：
  - 侧栏每个入口点开不是 404、不是空白页；
  - 客户账号访问 `/dashboard` 被弹回自己的客户页；
  - 没数据时各卡显示空状态（如「No clients yet」「No tracker data yet」），不报错；
  - 底部「Sign out」能退出，退出后访问 `/dashboard` 跳登录页。
- **副作用与红线**：无。
- **代码位置**：`app/dashboard/page.tsx`、`app/dashboard/layout.tsx`、`app/dashboard/dashboard-shell.tsx`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F03 今日待办

- **谁用**：全局管理员（接口 `GET /api/workbench/today` 用 `guardGlobalAdmin`，受限管理员拿到 403）。
- **入口**：`/dashboard/today`
- **关键操作**：每行一个按钮，文字和链接来自数据（`action_label` / `href`），新标签页打开；没有链接的行不显示按钮。本页没有写操作。
- **预期结果**：标题「📋 今日待办 · 星期 日期 · N 件」。
- **验收标准**：
  - 每个按钮打开的是那件事真正要处理的页面（不是首页、不是 404）；
  - 没待办时显示「今天没有待办 ✅ 没有要你做的事。」；
  - 接口失败时显示「加载失败：<原因>」和「重试」，**不许显示成「没有待办」**；
  - 受限管理员打开时被拒，不泄露别的客户的待办。
- **副作用与红线**：无。
- **代码位置**：`app/dashboard/today/page.tsx`、`app/api/workbench/today/route.ts`、`lib/pm-todo/`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；按钮文字和链接的生成逻辑**未核到**

### ME-F04 客户列表与客户首页

- **谁用**：管理员；客户账号只能看自己的首页。
- **入口**：`/dashboard/clients` → 点卡片「Open →」进 `/dashboard/clients/<客户编号>`
- **关键操作**：
  - 列表：「+ Add client」、筛选 All clients / Active / Onboarding、搜索「Search clients…」、卡片上「Open brand brief」「View portal」「Open →」、🗑 删除（「Yes, delete」→ `DELETE /api/clients/<客户编号>`）。
  - 首页：管理员看到「现在怎么样 / 今天要你做 N 件 / 做到哪一步 / 想看细节再点开」；客户账号看到「概览 / 数据 / 工具」标签和右上「设置」。
- **预期结果**：列表显示全部（或有权看的）客户；首页按身份显示两种视图。
- **验收标准**：
  - 搜不到时显示「No clients match your filters.」和「Reset filters」；
  - 客户编号不存在时显示「Client not found.」和返回链接；
  - 没配 Master Brief 的客户首页提示「尚未配置 Master Brief」和配置入口；
  - 客户账号的首页**没有**「日志」标签和仅管理员可见的入口（例如 Story 自动发布）。
- **副作用与红线**：**删除客户会删掉该客户全部关联数据**（页面原话）。**验收时不许在线上点删除**，只在本机用测试客户测。
- **代码位置**：`app/dashboard/clients/page.tsx`、`app/dashboard/clients/[id]/page.tsx`、`app/api/clients/[id]/route.ts:33-40`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；列表接口 GET 本身怎么按身份过滤**未核到**

### ME-F05 社媒日常：审核 → 发布 → 自动发布

- **谁用**：管理员。「本周总览」「短视频」两个标签只给指定的全局管理员。
- **入口**：`/dashboard/clients/<客户编号>/daily-plan`，标签「本周总览 / 图文帖子 / 短视频」
- **前置条件**：该客户有进行中的推广活动；已登记 Facebook 主页。
- **关键操作**（图文帖子）：
  1. 逐条「按官网核对通过」→「Post 通过」或「Post 需修改」；
  2. 「生成发布准备回执」（只写回执，不发）；
  3. 「试发布（只看，不发）」→「确认发布这 N 条」→ 弹出「发出去就撤不回来了，确定？」→「确定，发」；
  4. 自动发布：「预览自动发布（先看，不授权）」→「授权真发 N 条」或「演练授权（不会真发）」；「停止自动发布」；
  5. 已发帖子下「推广这条帖子」（只出确认卡，不建广告）。
- **预期结果**：「✓ Post 已通过」「✓ 发布准备回执已生成」；发出后显示「MM-DD 已发出」和「在 Facebook 上打开 ↗」；推广后显示「已出确认卡，还没建广告。去广告页确认 ↗」。
- **验收标准**：
  - 没有推广活动时显示「该客户暂无进行中的推广活动」和去新建的引导；
  - 没登记主页时显示「这个客户还没登记 Facebook 主页，发不了。」，发布按钮不能真发；
  - 「试发布」和「演练授权」**不会**产生任何 Facebook 帖子；
  - 不点「确定，发」就不会发；发失败显示「MM-DD 没发出去：<原因>」，不显示成已发；
  - 「推广这条帖子」之后广告后台**没有**新建广告，只有确认卡。
- **副作用与红线**：**「确定，发」和「授权真发」会在客户 Facebook 主页公开发帖，授权后每天新西兰时间 8:00 自动发。验收只用「试发布」和「演练授权」**；真发按客户已有的发布授权走，不借验收的名义发。
- **代码位置**：`app/dashboard/clients/[id]/daily-plan/page.tsx`、`app/dashboard/clients/[id]/_components/CampaignDailyPlanPanel.tsx`、`CampaignDailyPublishPanel.tsx`、`CampaignDailyAutoPublishPanel.tsx`、`PromotePostButton.tsx`、`WeekPackApproval.tsx`、`app/api/clients/[id]/campaign-daily-plan/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；「本周总览」里「同意这一周」点完会不会立刻对外发布**未核到**

### ME-F06 内容工厂看板

- **谁用**：管理员和客户（接口用 `requireDashboardClientAccess`）。
- **入口**：`/dashboard/clients/<客户编号>/content-factory`，五列：选题 → 备料 → 出片 → 发布 → 看表现
- **关键操作**：点卡片开右侧抽屉——选题「确认做 → 进备料」/「打回」；备料「⬆ 传成片（50MB 以内）」或粘视频链接；出片「满意 · 去发布」/「打回重做」/「换一条」；「暂存到 YouTube（私密）」。
- **预期结果**：卡片按操作换列，并有对应提示（例：「已通过 · 已进「发布」列」「成片已挂上 ✅」）。
- **验收标准**：
  - 空列显示空文案（例：「还没有选题 — 有新方向会出现在这里」）；
  - 超过 50MB 的文件被拦下，并提示改用粘链接；
  - 「暂存到 YouTube」之后视频是**私密**的，不公开；
  - 客户账号只看得到自己的看板。
- **副作用与红线**：写库；YouTube 暂存会真上传（私密）。验收用测试客户和测试频道。
- **代码位置**：`app/dashboard/clients/[id]/content-factory/page.tsx`、`app/api/clients/[id]/content-factory/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；「确认做」之后后台是否仍自动做片**未核到**（页面注释说旧做片线已退役）

### ME-F07 视频工厂审片

- **谁用**：全局管理员（接口用 `requireAdminScope`；通过只给内部员工）。
- **入口**：`/dashboard/factory`（每 30 秒自动刷新）
- **关键操作**：「✓ 通过·待发布」→ 弹窗「确定通过」；「打回」分「画面有问题」/「只改预算(不打回)」；「收入素材库」；「⚙️ 工厂配置」「刷新」。
- **预期结果**：审完的卡片消失并翻到下一条；「已收入素材库（这不是发布；…）」。
- **验收标准**：
  - 没片时显示「现在没有待审核的视频。…」；
  - 通过前一定有二次确认弹窗，弹窗写清会排入发布队列；
  - 改预算上限 $50，超过被拦；
  - 「收入素材库」不会触发发布。
- **副作用与红线**：**通过 = 排入发布队列，全局发布开关打开时会对外发；改预算改的是真实投放预算（跟钱有关）。验收不在线上点通过和改预算。** 全局发布开关当前取值**未核到**。
- **代码位置**：`app/dashboard/factory/page.tsx`、`app/dashboard/factory/_components/ReviewInbox.tsx`、`RejectDialog.tsx`、`app/api/factory/work-orders/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F08 等你点头的广告（开投确认卡）

- **谁用**：全局管理员。
- **入口**：`/dashboard/ad-approval`
- **关键操作**：每条暂停中的广告下有确认卡，按钮「确认」/「不做」。
- **预期结果**：页面写明「下面每条都已经建好了，但都是暂停的，一分钱没花。点确认卡上的「确认」才开始花钱。聊天里说确认不算。」；点完后卡片显示结果行。
- **验收标准**：
  - 没有等批的广告时显示「现在没有等你点的广告。」；
  - 确认卡读不出来时显示「确认卡读不出来。请刷新后再看。」，**不显示成「没有广告」**；
  - 点「确认」前后会再核对一次条件，不成立就拒绝（卡上原话）；
  - 「不做」不会激活广告。
- **副作用与红线**：**「确认」会在 Meta 激活广告并开始花钱。只有 PM 本人能点，AI 和验收一律不点。** 验收只核页面显示和「不做」路径（本机）。
- **代码位置**：`app/dashboard/ad-approval/page.tsx`、`components/go-live-card/GoLiveCardPanel.tsx`、`app/api/clients/[id]/go-live-cards/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F09 等你点头的动作（签授权）

- **谁用**：全局管理员（接口用 `requireApprovalActor`，内部条件**未核到**）。
- **入口**：`/dashboard/kernel-approvals`
- **关键操作**：「看哪个客户」下拉 →「同意（只签授权，不执行）」或「先不做」（理由必填）；有专属批准页的动作显示「去「…」处理」。
- **预期结果**：「已签上授权 / 已否决」，并说明「这条动作现在停在「已授权」——它还没有被执行」。
- **验收标准**：
  - 「先不做」不填理由交不出去；
  - 点「同意」后这条动作只是状态变成已授权，**没有被执行**；
  - 客户名单读不出时显示「客户名单读不出来…这不是「没有客户」」；
  - 没权限的账号看到「只有 PM 本人能批」或「你的账号权限不够」。
- **副作用与红线**：只写库。跟钱有关的授权仍只有 PM 本人能签。
- **代码位置**：`app/dashboard/kernel-approvals/page.tsx`、`_components/DecisionPanel.tsx`、`ApprovalQueue.tsx`、`app/api/kernel/approvals/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F10 广告健康：止损与处方

- **谁用**：管理员（止损、执行处方要内部账号，否则提示「需要内部账号操作。广告没有变更。」）。
- **入口**：`/dashboard/clients/<客户编号>/ads-health`，标签「今天 / 每条广告 / 当前广告样板 / 多维数据 / 等你点头 / 目标与设置」
- **关键操作**：
  - 「执行」（处方）→ 弹窗确认 → 只往里加**暂停状态**的新素材，并出确认卡；
  - 「先按住钱」：「预算降 20%」「先全停」「先不动」；
  - 「目标与设置」：每日上限、可投素材批准、策略配置。
- **预期结果**：「已出 N 张确认卡。点确认之后才会建成暂停广告，不会直接开投。」；止损成功显示「已降到每天 $X（原来 $Y）。」或「已停投」。
- **验收标准**：
  - 没在投的广告时显示「现在没有在投的广告。」；
  - 广告账户没连上时止损给出明确原因，不显示成功；
  - 「执行」处方不会改动现有广告；
  - 客户账号点止损被拒，广告没变。
- **副作用与红线**：**「预算降 20%」「先全停」会真的改 Meta 预算或停广告。** AI 能不能自己点止损，按各客户现有的书面授权；验收不在线上点，加预算类动作一律 PM 本人。
- **代码位置**：`app/dashboard/clients/[id]/ads-health/page.tsx`、`autonomy-settings.tsx`、`app/api/clients/[id]/ad-health/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；「今天」「多维数据」「当前广告样板」标签和 `/ad-health/auto-pause` 专页**未核到**

### ME-F11 广告经验库

- **谁用**：全局管理员。
- **入口**：`/dashboard/ad-engine`（侧栏名「广告经验」）
- **关键操作**：每条经验「停用 / 恢复」；「让 AI 全部试一遍」「试一下」「检查这个站」「回测一下」。
- **预期结果**：页面写明「系统自己不开广告、不花钱」；切换后页面刷新。
- **验收标准**：
  - 没经验时显示「暂无生效经验。」；
  - 停用后，这条经验不再进入 AI 提示（要在测试环境读回）；
  - 「试一下」只在本页记一笔，不启用经验（「经验还没有启用…」）。
- **副作用与红线**：停用 / 恢复会影响**所有客户**的广告 AI 判断。验收只在本机。
- **代码位置**：`app/dashboard/ad-engine/page.tsx`、`_components/LessonToggle.tsx`、`app/api/ad-engine/lessons/[key]/route.ts`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F12 客人跟进（CRM）

- **谁用**：管理员和付费客户（接口用 `requirePaidClientAccess`）。
- **入口**：`/dashboard/clients/<客户编号>/crm`（自动转到 `/crm/all`，带上原查询参数）
- **关键操作**：列表、搜索、分组视图「今天先联系」、置顶星标；顶部「更多入口」：我的待跟进、客户消息、商务收件箱、同行渠道（只有旅游行业）；付款总览等只在有权限时出现。
- **预期结果**：标题「全部客人」；星标点完马上变色。
- **验收标准**：
  - 没客人时显示「还没有客人。」，某分组空时显示「这一段现在没有人。」；
  - 网络失败显示「加载失败，检查网络后再试。」；
  - 置顶失败提示「置顶失败，请重试」，星标恢复原样；
  - 页面崩溃时显示「这一页没能正常打开，请点「重试」…」，不白屏。
- **副作用与红线**：**客人抽屉里的回复、邮件、WhatsApp、批量发信动作本次未核**。补核之前，验收一律不在线上点任何发送按钮。
- **代码位置**：`app/dashboard/clients/[id]/crm/page.tsx`、`crm/all/page.tsx`、`crm/_components/`、`app/api/clients/[id]/crm/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码（只核了列表和置顶）

### ME-F13 商务收件箱

- **谁用**：管理员和付费客户；自助客户看到「商务收件箱是付费功能…」。
- **入口**：`/dashboard/clients/<客户编号>/business-inbox`
- **关键操作**：「刷新」「往下再看一页」、点一条对话看详情。
- **预期结果**：「共 N 条 · 已显示 M」；页面写明「这里只看，不回信」。
- **验收标准**：
  - 没同步到邮件时显示「还没有同步到任何邮件对话。」和原因说明；
  - 页面上**没有任何发信按钮**；
  - 出错显示错误框和「重试」。
- **副作用与红线**：无（只读）。
- **代码位置**：`app/dashboard/clients/[id]/business-inbox/page.tsx`、`app/api/clients/[id]/business-inbox/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F14 推广计划

- **谁用**：管理员和付费客户能看；批准、核实、保存要内部账号（否则提示「批准、核实、保存需要 Magic Lab 内部账号。」）。
- **入口**：`/dashboard/clients/<客户编号>/promo-plan`
- **关键操作**：「新建空白草稿」→ 选目标 →「确认新建」；「批准计划」→ 弹窗「确认批准这份计划？批准后只会派出内部待办，广告不会自动投放。」；「确认这一周」「标为稳住 / 改回试投」「生成放量草稿」、核实检查项。
- **预期结果**：「✓ 计划已批准。」；「✓ 已生成一份放量草稿。正在跑的计划没有改，也没有自动批准。」
- **验收标准**：
  - 没计划时显示「这个客户还没有可用的计划。」和新建引导；
  - 有未核实项时按钮显示「批准计划（N 项未核实）」或「暂时不能批」；
  - 批准后**没有**任何广告被开投或加预算；
  - 「标为稳住」后预算和每日上限不变（页面原话写明）。
- **副作用与红线**：只写库。计划里的预算数字由 PM 本人批。
- **代码位置**：`app/dashboard/clients/[id]/promo-plan/page.tsx`、`_client.tsx`、`_components/`、`app/api/clients/[id]/marketing-plan/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码；批准后派出哪些待办**未核到**

### ME-F15 AI 可见度追踪

- **谁用**：全局管理员。
- **入口**：`/dashboard/ai-visibility` → 点客户进 `/dashboard/ai-visibility/<客户编号>`
- **关键操作**：「▶ Run Now」（后台约 10 分钟）；Queries 标签里开关追踪问句。
- **预期结果**：「✓ Tracker 已在后台启动（约 10 分钟）。…」，约 11 分钟后自动刷新。
- **验收标准**：
  - 没数据时显示「No data yet. Click ▶ Run Now above…」；
  - 没追踪问句时提示先跑一次发现；
  - 连不上服务器显示「Error: failed to connect to server」，不显示成启动成功。
- **副作用与红线**：**「Run Now」会调外部 AI 引擎，有费用**（调哪些、花多少**未核到**）。验收不在线上点，按 AI 可见度预算闸的规矩走。
- **代码位置**：`app/dashboard/ai-visibility/page.tsx`、`[clientId]/page.tsx`、`app/api/ai-tracker/*`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F16 自助注册

- **谁用**：访客。
- **入口**：`/portal/register`（`tool=ads-check` 时显示中文「免费注册，开始体检」）
- **关键操作**：填资料点「Create account — free」→ 收验证码 →「Verify & continue →」；可「Resend code」「Use a different email」或「Continue with Google」。
- **预期结果**：验证后跳到 `/dashboard`（体检模式跳 `/meta-ads-ai/mine`）。
- **验收标准**：
  - 邮箱已注册、公司名已被注册、验证码错或过期时都有明确提示；
  - 重发成功提示「A new code is on its way.」；
  - 注册成功后这个账号是自助身份，侧栏有带锁的付费功能。
- **副作用与红线**：**会新建一个客户和一个账号，并给注册邮箱发验证码邮件。** 只在本机或预览环境用测试邮箱测；线上测会多出一个真实客户记录。
- **代码位置**：`app/portal/register/page.tsx`、`register-form.tsx`、`app/api/auth/self-register/route.ts`、`app/api/auth/verify-otp/`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

### ME-F17 客户门户登录与首页

- **谁用**：门户客户（只能进自己的门户）。
- **入口**：`/portal/login` → `/portal/<客户编号>`
- **关键操作**：登录同 ME-F01；门户首页只有链接：「Discovery report」「Browse content」「Read full report →」；导航 Overview / Discovery report / Monthly report / Content library / Wallet。
- **预期结果**：标题「Your growth cockpit」。
- **验收标准**：
  - 门户客户改地址去别的客户门户被拦（跳 `/unauthorized`）；
  - 非门户身份访问 `/portal/<客户编号>` 被跳到后台对应客户页；
  - 导航每个入口都能打开（**目前「Wallet」指向的 `/portal/<客户编号>/wallet` 在代码里没有对应页面，疑似 404，未实际打开验证**）。
- **副作用与红线**：无。
- **代码位置**：`app/portal/login/page.tsx`、`app/portal/[clientId]/page.tsx`、`app/portal/[clientId]/_components/PortalNav.tsx:17`
- **最后核对**：2026-12-27 · `ef62d21d0` · 只读代码

## 3. 这次核对顺带发现的问题（本单不修，只登记）

| 发现 | 影响 | 建议 |
|---|---|---|
| 门户导航「Wallet」链接没有对应页面 | 门户客户点了大概率看到 404 | 另开单：要么补页面，要么去掉链接；先在预览环境打开确认 |
| 总览、等你点头的广告、广告经验、等你点头的动作这几页本身不查权限，全靠 middleware | middleware 路径匹配一旦改漏，这几页会对非管理员敞开 | 改 middleware 时必须按第 0 节重测；要不要在页面层补一道检查另开单评估 |

## 4. 还没核到、下一版要补的

- 自助账号登录后的落点（`resolveSelfServeLanding`）。
- 各权限函数（`requireApprovalActor`、`requirePlanApproverAccess`、`requireStopLossAccess`、`requirePaidClientAccess`、`requireDashboardClientAccess`）内部的判定条件。
- CRM 客人抽屉里所有发送类动作的按钮、接口和对外副作用。
- 广告健康的「今天 / 多维数据 / 当前广告样板」标签和自动暂停专页。
- 社媒日常「本周总览」各按钮点完是否立即对外发布。
- 视频工厂全局发布开关的当前取值；AI 可见度「Run Now」调哪些引擎、花多少钱。
- 今日待办每行按钮的文字和链接怎么生成。
