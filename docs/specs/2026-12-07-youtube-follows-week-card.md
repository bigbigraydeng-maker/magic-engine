# 周卡点同意 = YouTube 也点了头，到点跟着 Facebook 发（2026-12-07，PM 回「跟」）

## 0. PM 原话与范围

统筹转述给 PM 的选项，PM 回「跟」：

> 你点了同意，就算这几条片的 YouTube 你也点了头，到点一起发。纪录片没挂好、检查没过的照样不发。你撤掉哪条 Facebook，那条的 YouTube 也不发。

这是放宽 10-18 那条「YouTube 公开要人对这条片当场授权」的规矩，**只按这句话的范围放宽，不能更宽**：

| 范围 | 怎么守住 |
|---|---|
| 只算周卡「同意这一周」那一下 | 点头只在周卡路径记（`approveReelsFromWeekList` → `decideDailyList` → `authorizeFromList` 带 `youtubeFollows`）。每日清单、重新授权、人点「转公开」都不带，到点照旧不跟 |
| 只算那张卡、那一刻勾上的片 | 点头写在每条片自己的到点授权上（`scheduled_go_public.youtube_follows.week_card_run_id` = 那张周卡的运行号），不是客户级开关；下周的卡、后加的片没有这一笔 |
| 记下谁、什么时候、哪张卡 | 授权本来就记 authorized_by / authorized_at；新加 week_card_run_id。到点 YouTube 那边的授权记录 `authorizationBasis: 'week_card'` + `weekCardRunId` |
| 点的时候 YouTube 没接上 | 不记点头（回执写「授权没接上，这次只放行 Facebook」），之后接上也不补 |
| Facebook 真发出去才跟 | 只在到点执行结果是 `promoted`（Facebook 真公开了）时才通知 YouTube；Facebook 失败、被撤、重放都不通知 |
| 七项检查到点再跑一遍 | YouTube 走原来的 `runGoPublic` → `runPublicStep`，七项检查（含挂没挂纪录片）一项不少；没过不发，原因写进回执 |
| 撤掉 Facebook → YouTube 不发 | 撤回（`revokeGrant`）让那条到点不跑，自然不会通知 YouTube |
| 不重复上传、不重复公开 | YouTube 事件编号 = Facebook 那次到点执行的编号：同一事件 id 去重 + Inngest 幂等键 + 一次性授权的唯一约束，三层 |

## 1. 到点那一刻怎么走

1. 到点执行器认领授权（`claimUnderGrant`），Facebook 公开成功 → `tellYouTube` → `scheduledRan(run)`。
2. `runOf` 只在授权带 `youtube_follows` 且授权的 attempt_id 等于这次执行编号时，带上周卡点头（谁点的、什么时候点的、哪张卡）；否则照旧写 `scheduled_no_click`。
3. `goPublicEventFromWeekCardRun` 组出 YouTube 公开事件：nonce = 执行编号，clickedBy = 点周卡的人，clickedAt = 到点执行时间，weekCard = {卡号, 点的时间}。
4. `verifyClick` 走周卡分支 `isRecordedWeekCardRun`：库里必须同时对得上 ①这次到点执行的授权记录（编号、片、人、点的时间、认领时间）②这条片的到点授权（状态已认领/已用完、attempt_id、片、人、点的时间、周卡号）。任何一项对不上 → `click_not_found`，不发。
5. 30 分钟时效照旧（从到点执行时间算）；之后找私享版 → 记一次性授权 → 七项检查 → 改公开 → 读回。

## 2. PM 看得到的地方

- **周卡（到点自动公开模式）**：说明句改成「点同意＝勾上的视频到点 Facebook 真发出去之后，YouTube Shorts 跟着发；发前再核一遍检查，没过的、纪录片没挂好的照样不发。你撤掉哪条 Facebook，那条 YouTube 也不发。」每条勾上的片下面一句：跟着发 / 现在不跟 + 差哪一步（纪录片没挂、还没传私享版、上传前检查没过哪几项、已经公开过）。按钮：「同意这一周（视频 N 条，其中 X 条到点同时发 YouTube）」，X 只数现在纪录片已挂好的。读不到 YouTube 进度时按钮不报数，单独一句说读不到。
- **点完的回执**：YouTube 一行，说跟不跟、为什么。
- **第二天早上社媒总管消息**：「昨天到点自动公开的 N 条，YouTube：· 跟着公开了：… / · 没跟上：「片名」——原因」；读不到照实说。
- **YouTube 结果文字**：被检查拦下时写几项没过、是哪几项（原来只写一句「没过」）。

## 3. 没改的

七项检查规则、Facebook 发布逻辑、Instagram / TikTok、人点「转公开」那条路、每日清单的授权口径、数据库表结构（点头存在已有的 `flywheel_actions.payload` 里）。

## 4. 平台层级（跟班）

L1 社媒支柱 · 发布环节的授权口径扩展，不新增能力线、不新增表。共享代码里没有客户名、客户编号、频道号；哪个客户会跟 = 它绑了 YouTube 频道且点周卡时授权接得上。

## 5. 已知风险

- CTS 12-14 那周的两条片（12-14、12-18）私享上传时都被「标题对得上画面」拦下（片名里的词画面里看不到、话里也没说）。不改标题重传，到点 YouTube 会写「还没传私享版」不跟；Facebook 照常。
- 到点到 YouTube 排上队超过 30 分钟会过期不发（回执写明、第二天消息里说）。
