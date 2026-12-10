# 图文发布「每周方案」开关：搬到新版 ME 要带走什么

对应台账卡：`2026-12-10-image-post-week-plan-waiver`。
来由：PM 2026-12-08 要求（经统筹窗口转达）：老版给 CTS 做的功能以后都要搬新版，规则写成纯函数加客户配置，每件交付写清搬迁要带走什么。新版没 PM 点头不开工。
**每做完一步更新这一页。** 现在写到：代码和测试写完、复核意见改完，改动单待开、还没合并；开关还没给任何客户打开。

## ① 功能做什么、做完用户看到什么
- 老版图文发布前要查「排期那天所在那一周」的每周方案批没批（11-11 加的闸）。可后台没有按钮能批它，所以开了这道闸的客户图文一条也发不出去。
- 开关打开后：那一周没有方案、或方案还没人批，图文照样发；有人点了「先不发」的那周仍然不发。
- 用户看到的：图文页里逐条审过、授权过的帖子到点发出，不再报「WEEK_PACK_MISSING」。

## ② 判断规则和各道闸（纯函数，在 `src/lib/social/weekly-plan/publish-gate.ts`）
- `readWeekPlanWaiver(设置)`：只有 `enabled === true` 且写了 1–300 字的理由才算开；别的一律关。
- `weekPackApprovalRead(最新方案, 开没开)`：读不到方案 → 拦；方案已批 → 放；方案被拒 → 拦；方案被系统暂停（status = held）→ 拦；开关开着 → 放（记成 `waived`）；没方案 → 拦；方案没人批 → 拦。前四条开关都不改。
- `lookupWeekPackDecision`：开关放行前再查一次「这一周有没有任何一份方案被拒过」（`db.ts` 的 `hasDeclinedWeeklyPlan`），有就拦，查不了也拦。原因：方案内容一变就会新存一份没人批的，只看最新一份会把「先不发」悄悄抹掉。读客户设置失败 = 当作没开，仍要周卡。放行时把开关的依据一起交回。
- 手动发的发布函数（`daily-plan-publish-runner.ts`）把靠开关放行、而且真发出去的日期写进回执 `week_pack_waived`（日期、依据、时间），旧回执里的记录保留。自动发最后也走这个函数，所以两条路都有记录。开关开着却没有依据时直接拦，不发没记录的帖子。
- 手动发（`daily-plan-publish-runner.ts`）和自动发（`daily-plan-auto-publish-worker.ts`）都调这一个函数，所以两条路一起生效。逐条审核、排队回执、管理员授权、价格和海报检查都在别处，不受影响。

## ③ 开关和配置项
- `clients.publishing_calendar_config.image_post_week_plan_waiver = { enabled: true, basis: "<谁、哪天、原话>" }`。默认没有 = 关。关掉：删掉这一项，或把 enabled 改成 false。
- 没有总闸环境变量；自动发本身另有总闸 `DAILY_PLAN_AUTO_PUBLISH_LIVE` 和客户名单 `DAILY_PLAN_AUTO_PUBLISH_CLIENTS`。

## ④ 用到哪些数据
- 只读：`clients.publishing_calendar_config`、`social_plans`（planKind = weekly_slot_plan_v1）。
- 写：只在原有的图文发布回执（`social_plans` 里每日计划那一行的 `publish_meta`）多一个可选字段 `week_pack_waived`。没有新表、没有新列、没有新事件、没有外部接口。
- 已知缺口（以后再说）：读客户设置失败时拦下的原因写成 WEEK_PACK_MISSING，不是「设置读不到」；批准记录格式坏了会被当成没人批；没有总闸环境变量；开关没有设置页面，开要直接改库（必须 PM 点头）。

## ⑤ 哪些是 CTS 专属口径
- 共享代码里没有客户名、客户编号。开不开完全由客户设置决定；换一个客户，写上这一项就照样生效。

## ⑥ 搬到新版时
- 新版如果有「每周方案批准」，先确认它在界面上真有按钮能批；有的话这个开关可能不用搬。
- 要搬的话：带走上面三个纯函数的判断顺序（尤其「被拒的周开关也不放」「读不到设置当作没开」），开关放进新版的客户配置，理由必填。
