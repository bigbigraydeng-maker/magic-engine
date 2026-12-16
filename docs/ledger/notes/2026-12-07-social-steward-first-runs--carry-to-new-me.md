# 社媒总管每日消息、自动补传私享版、本机挂纪录片：搬到新版 ME 要带走什么

对应台账卡：`2026-12-07-social-steward-first-runs`（改动单 4111，已合并）。
来由：PM 2026-12-08 要求（经统筹窗口转达）：老版给 CTS 做的功能以后都要搬新版，规则写成纯函数加客户配置，每件交付写清搬迁要带走什么。新版没 PM 点头不开工。
**每做完一步更新这一页。** 现在写到：改动单已合并；总管消息当时用真代码加只读生产数据真推过一次，服务器上两个定时函数的第一次自动运行还没核（台账卡验收日是 2026-12-10）。

## ① 功能做什么、做完用户看到什么
- 社媒这条线每天早上只推 PM 一条 Telegram：07:25 的社媒自测那一行并进新的「社媒总管」消息的最后。第一行先说今天要不要你动手、几件事，每件要动手的带直达链接。
- 总管三块：几条片等审；下一张周卡该哪天点、点没点；下一周排了日子的每条片在 YouTube 走到哪（还没传、传好没挂纪录片、被拦下带一句原因）。读不到的块写「今天读不到…，不代表没有」，不写成 0。
- 周卡上排了日子的片，每天 06:50（新西兰）自动补传 YouTube 私享版，一次最多 4 条。
- 本机定时任务一天两次在 PM 的 Chrome 里给这些片挂上对应那一集纪录片。
- 整条链上没有任何一步公开视频，公开只认人在周卡上点。

## ② 判断规则和各道闸
- 补传私享版（`src/lib/youtube-publish/auto-stage.ts`，纯函数）：只取下一张周卡上日期落在那一周内的片（没排日子的片点周卡不授权，所以也不传）；已有私享副本、有视频留在频道上、上传还在进行的不再排；被拦或失败且没留视频的，第二天再试，每条片每个新西兰日最多一次。
- 每次全部客户合计最多排 4 条（`AUTO_STAGE_PER_RUN_CAP`），理由是 YouTube 默认每天配额约够 6 次上传，留余量给审片触发的上传和公开调用；多的等一天。
- 排进去的事件交给原来的私享上传任务，那边的固定检查和纪录片匹配照旧，只传私享。
- 总管消息的数字口径：等审最多数到 50 条，再多写「50 条以上」（`REVIEW_COUNT_CAP`）；私享版传好超过 14 小时还没挂上纪录片，提醒开着电脑和 Chrome（`STALE_LINK_HOURS`）；消息最长 3900 字（`STEWARD_MESSAGE_MAX`）；片名最多显示 40 字。
- 周卡批卡日：默认周五（`approve_weekday` 默认 5），周卡关着（`WEEKLY_PACK_APPROVAL_ENABLED` 不是 `true`）就写「关」。
- 本机窗口红线：不公开任何东西、只改「相关视频」、只挂清单里允许的那几集、Chrome 没连就停下写回执、一次最多挂 6 条（SKILL 里 `MAX_PER_RUN` 默认值）。
- 每块单独兜底：读库失败不拖垮自测那一行；整轮读客户名单失败才算没跑完。

## ③ 开关和配置项
- 关闭自动补传：服务器上设 `YOUTUBE_AUTO_STAGE=off`，仍写一行 disabled 回执。手动事件 `youtube.auto_stage.requested`，数据里 `dry_run: true` 只规划不排队。
- 补传定时 `TZ=Pacific/Auckland 50 6 * * *`（函数 `youtube-auto-stage`，不重试）；自测定时仍是 07:25。
- 本机定时任务 `cts-youtube-documentary-link`：`30 8,20 * * *`（每天 08:30、20:30），提示词里给客户编号、频道名、频道编号、允许的纪录片、记录人名。任务文本在本机 `~/.claude/scheduled-tasks/`，不进仓库；通用步骤在 `.claude/skills/youtube-documentary-link-window/SKILL.md`。
- 客户配置：`clients.youtube_channel_id`、`publishing_calendar_config.weekly_pack`（批卡日等）、`factory_config.documentary_links`。
- 本机任务保存时没开「免确认」，以后到点运行可能停在权限确认上，要 PM 在桌面应用里点一次「立即运行」把工具批掉。

## ④ 用到哪些数据（表、事件、外部接口）
- 读：`content_work_orders`（等审状态 `in_review`）、`youtube_publish_receipts`、`clients`、周卡处理记录（`action_runs`、`authorization_decisions`，经 `loadHandledWeekPacks`）。
- 写：只有 `cron_run_logs`（`social-line-selftest` 和 `youtube-auto-stage` 各一行回执）；排队用 Inngest 事件 `youtube.staging.requested`。没加表。
- 接口：ME 的挂片接口 `/api/clients/[id]/youtube/long-video-link`；推送沿用服务器那条 Telegram 通道（`ADS_ALERT_OPS_CHAT_IDS`，只发不收）。
- 外部：YouTube 工作室（本机窗口在 Chrome 里点）；挂完要切回原频道、关掉自己开的标签。

## ⑤ 哪些是 CTS 专属口径
- 共享代码里没有客户名、客户编号、频道号：已用关键词在这次改动的源码里查过，没有；护栏测试扫 `social-steward/*.ts` 挡住。
- 专属的有两处：一是本机定时任务的提示词，里面写了 CTS 的频道和四集纪录片，不在仓库里；二是每个客户自己的周卡节奏（批卡日、发布时点），来自客户配置，不在代码里。
- 哪个客户参与：看有没有绑 YouTube 频道且授权有效，不看名字。

## ⑥ 新版 ME 里对应的零件或缺口
全部**未核**：我没有读过新版 ME 的代码。搬之前逐项核：
- 新版有没有「每天一条总管消息」这种合并推送，以及 Telegram 通道。未核。
- 新版有没有周卡和下一周片单、周卡处理记录。未核。
- 新版有没有私享上传任务和每天补传的定时。未核。
- 本机挂纪录片窗口依赖 PM 的 Chrome 和扩展，新版里谁来做这一步、放哪台电脑。未核。

## ⑦ 老版试出来的底数和教训
- 2026-12-07 08:45（新西兰）用只读生产数据拼出总管消息真推给 PM：输出 `sent`；当时等审 6 条、下周排了日子的 2 条片还没有 YouTube 回执，自测 6 站通 3 站、断在第 4 站。
- 本机任务当天 08:38 点「立即运行」成功，回执「清单空、正常结束」，唯一一条私享版本来就挂过。
- 服务器上的两个定时函数当时没上线，没法真跑。验收看 12-10 的运行记录三件：07:25 回执里 `steward` 和 `message` 有内容、06:50 补传回执写了排了哪几条跳过哪几条、本机回执不是「Chrome 没连」。
- 试跑时周卡是「到点自动公开」：点周卡只放行 Facebook、YouTube 不跟，消息里写了警告。这一条之后由 4117 改成「跟」。
- 前提靠推断：线上 `WEEKLY_PACK_APPROVAL_ENABLED`、`WEEKLY_PACK_REEL_SCHEDULED_PUBLIC` 为 `true` 是从已有回执反推的，没读服务器环境变量。
