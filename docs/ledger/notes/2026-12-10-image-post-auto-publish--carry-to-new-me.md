# 图文常设授权全自动发：搬到新版 ME 要带走什么

对应台账卡：`2026-12-10-image-post-auto-publish`。
来由：PM 2026-12-08 要求（经统筹窗口转达）：老版给 CTS 做的功能以后都要搬新版，规则写成纯函数加客户配置，每件交付写清搬迁要带走什么。新版没 PM 点头不开工。
**每做完一步更新这一页。** 现在写到：代码和测试写完，两轮复核意见已改完；统筹 169 第二轮要求（发帖间隔、时间表、Telegram 并进 07:25）和第三轮（手动撞间隔整批不发的提示、昨晚不确定的日子也列进 07:25、旧十项清单结卡）已改完，改动单还没合并；开关还没给任何客户打开。

## ① 功能做什么、做完用户看到什么
- 以前：每份图文计划审完后，要有人点「出发布准备回执」，再点「授权自动发布」（每份计划一次，14 天，只能管理员点）。没人点，自动发布就没东西可发。
- 现在：客户打开常设授权后，每小时那一轮先替审完的计划出回执、以系统名义写授权，然后照旧逐天过闸、到点发。
- 一天出错只停那一天；每条帖子可以有自己的发布时间；黑名单里的图在图文和 Story 发前都拦；Story 周包里有问题的那条扣掉、其余照发。
- 同一客户两条图文之间至少隔客户设置的时间（默认 3 小时）：太近的那条当天不发、记原因、进清单，不往后挪、不猜。手动发和自动发都过这一道。
- 发布时间可以写在帖子上，也可以写在计划的时间表上（审过的内容不动，审核不作废）。
- 不另推 Telegram：社媒每天只推 07:25 那一条，里面多一块「图文」，只列放不了行的计划和被拦下的日子（写清卡在哪、怎么办、点哪里）；只演练时照实说「到点只演练、不会发」；读不到最近一轮就说读不到，不当成没事。

## ② 判断规则（纯函数）
- `daily-plan-auto-authorize-rules.ts`：`readImagePostAutoAuthorize`（`enabled === true` 且 1–300 字理由才算开）、`isImagePostAutoAuthorizeKilled`（总闸）、`grantableDates`（今天起、没发过、没收回过，最多 31 天）、`grantLifetimeDays`（最后一天再加 2 天，1–30 天）、`decideAutoGrant`（这份计划历史上有人撤过或被收回过 → 永远不再授权，看整段历史、不只看最新一条；没东西发 → 跳过；没回执 → 先出回执；回执对不上计划：人出的 → 跳过等人看，绝不覆盖，系统自己出的且计划还一条没发出去、没收回 → 换掉重出；有效授权在 → 不动；过期或计划改过 → 撤旧授权再写新的）。`hasFinalRevocation`：哪些撤销算「人撤的」（系统记账用的 superseded / authorize-failed 不算）。
- `publish-blocklist.ts`：`readBlockedAssetIds`（没写 = 不拦；写错 = 读不了 = 全拦）、`hitsBlockedAsset`。
- `daily-plan-publish.ts`：`parsePublishTime`（没写 = 08:00；写错 = 拒发，不猜）、`isSendablePublishTime`（写错的、夏令时开始那天不存在的钟点都拒，那一天记 `PUBLISH_TIME_INVALID`）、`resolvePublishSchedule` 按每条自己的时间排。
- `daily-plan-auto-publish-decide.ts` 的 `grantIsLive`：正式发布总开关 `DAILY_PLAN_AUTO_PUBLISH_LIVE` 不是 true → 一律演练；总开关开着时，系统授权看客户常设授权开没开，人点的授权看客户名单 `DAILY_PLAN_AUTO_PUBLISH_CLIENTS`。客户常设授权永远不会让人点的授权变真发。
- `daily-plan-post-times.ts`：`publishTimeFor`（帖子自己的时间优先，其次计划时间表，都没写 = 交给 08:00 默认；写坏的原样交出去让发布前的闸拒，绝不当成 08:00）、`readMinGapMinutes`（客户设置 30–1440 分钟的整数，否则 180）、`bookedSlots`（从各计划的发布回执里取已发和已排的时间；收回的不算；回执读不了 = 整份读不了，拒发）、`findSpacingClashes`（离已占的时间不到间隔 = 冲突，先到先得；同一批里过了的也算占位）。
- `daily-plan-auto-authorize-notice.ts`：`imagePostIssues`（从每小时那一轮的运行记录里挑出这个客户要人动手的：系统放不了行的计划、今天起被拦下的日子，按计划和原因合并；几分钟内自己会好的不列；不认识的原因照样列出带原因码，不吞；顺带看这一轮是不是只演练；再并上发布尝试记录里从昨天起结局是「不确定发没发 / 发不出去 / 错过」的日子——这几种系统不会再碰，后面每一轮只记成跳过，所以两处都要认）。不推送，由 07:25 社媒总管读。
- `story-lite/auto-authorize-rules.ts` 的 `systemVerdict`：过点的记错过；有问题的待发条目扣掉（记错过）；「图片一时打不开」不扣，发前发送器会再查；整包问题、非待发条目、扣完没东西发 → 整周不授权。

## ③ 开关和配置项
- `clients.publishing_calendar_config.image_post_auto_authorize = { enabled: true, basis: "<谁、哪天、原话>" }`。默认没有 = 关。
- `clients.publishing_calendar_config.publish_blocked_asset_ids = ["<client_assets 完整编号>", …]`，最多 500 个。
- 总闸环境变量 `IMAGE_POST_AUTO_AUTHORIZE_OFF`：设成任何值（除了空和 false）就不写也不认系统授权。
- 真发还要正式发布总开关 `DAILY_PLAN_AUTO_PUBLISH_LIVE=true`（Render 上，合并时问 PM）。总开关开着时，客户常设授权开着的客户不必再进 `DAILY_PLAN_AUTO_PUBLISH_CLIENTS` 名单；人点的授权仍照旧看那两个环境变量。
- `clients.publishing_calendar_config.image_post_min_gap_minutes`（可选，30–1440 的整数）：两条图文最小间隔，没写是 180。
- 不新增推送：社媒总管（07:25）已有的那一条 Telegram 里加「图文」一块。

## ④ 用到哪些数据
- 读：`clients`（设置、状态、主页编号、客户名）、`campaign_briefs`（只看进行中的推广，暂停的不授权也不进清单）、`social_plans`（每日计划）、`daily_plan_auto_publish_auth`（整段授权历史，最多 100 条，超了报错不猜）、`daily_plan_auto_publish_attempts`、`client_assets`。
- 写（都是原有的表和字段）：`social_plans.plan_data.publish_queue_meta`（发布准备回执，系统写时创建者是固定的系统编号）、`daily_plan_auto_publish_auth`（授权行，授权人 `system:image-post-auto-authorize`）、`daily_plan_auto_publish_attempts`（每天的结果）、Story 条目状态（扣掉的记成 MISSED，原因 `CHECK_FAILED_AT_AUTHORIZE`）。
- 事件：沿用 `daily_plan.publish_queue.ready`、`daily_plan.auto_publish.authorized`（多带一个 basis）。每小时那一轮的运行记录多一段 `auto_authorize`（要人看的逐条列，已授权、人撤过这类常态只计数）；社媒总管 07:25 读最近 2 小时内跑完的那一轮。
- 读：社媒总管多读 `cron_run_logs`（job_name = daily-plan-auto-publish，只读 summary）和 `daily_plan_auto_publish_attempts`（这个客户从昨天起 status 是 unknown_outcome / failed_final / missed_window 的 plan_id、date）。发布前的间隔闸多读这个客户全部每日计划的发布回执（`plan_data->publish_meta`）。
- 每日计划的帖子多一个可选字段 `publish_time`（"HH:MM"，新西兰时间）；或计划顶层 `publish_schedule_meta = { schema_version: 1, times: { "YYYY-MM-DD": "HH:MM" }, set_at, basis }`，在审核内容之外，写它不作废审核。写计划的地方要填，不填就是 08:00。

## ⑤ 哪些是 CTS 专属口径
- 共享代码里没有客户名、客户编号。开不开、拦哪些图全由客户设置决定。

## ⑥ 搬到新版时
- 新版内容发布是「起草 → 提案 → 确认 + 常设授权」，这里的客户常设授权对应新版的常设授权；带走 `decideAutoGrant` 的顺序（尤其「有人撤过、收回过就不再授权」「回执对不上不覆盖」）。
- 黑名单和每条帖子的发布时间直接搬成新版的客户配置和帖子字段。
- 撞间隔时：手动点「确认发布」一次可发几天，撞上就整批不发；自动发布每次只送一天，只停那一天。
- 已知缺口：间隔闸只看已写进发布回执的帖子；同一时刻手动发和自动发并行、或另一份计划正在发还没写回执时看不见，靠每小时那一轮串行处理把这个窗口压小。
- 已知缺口：Story 条目没记来源素材编号，只能按图片网址去素材库对，不是素材库出的图查不到；以后建 Story 时把来源编号存下来更稳。
