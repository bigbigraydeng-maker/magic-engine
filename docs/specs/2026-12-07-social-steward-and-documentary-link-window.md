# 社媒总管每日消息 + 周卡后自动补传私享版 + 本机按时挂纪录片（2026-12-07）

> 一句话：社媒这条线每天早上只推 PM 一条 Telegram（总管消息，自测那一行并在最后）；周卡上的片每天早上自动补传 YouTube 私享版；本机定时窗口一天两次在 PM 的 Chrome 里给这些片挂上对应那集纪录片。**整条链上没有任何一步会公开视频，公开只认人在周卡上点。**

风险级：A（新增定时函数 → 改定时任务登记表）。优先级：按 §11：频率 高 / IMPACT 高 / 收入 中 → P0。
读了的手册：社媒通用手册 §八「发布铁律」、§十三「Facebook 发布授权」。藏经阁：第三、四、六、十一、十三、十六部。

## 1. 三件东西

| 件 | 在哪 | 什么时候 | 做什么 | 不做什么 |
|---|---|---|---|---|
| 社媒总管消息 | `src/lib/social-steward/`，并进 `cloud-social-line-selftest` | 每天 07:25 | 读：几条片等审、下一张周卡该哪天点 / 点没点、周卡上每条片在 YouTube 走到哪；拼成一条推给 ME 自己人 | 不写任何业务表，不调平台接口，不给客户发东西 |
| 自动补传私享版 | `src/lib/youtube-publish/auto-stage*.ts` + `cloud-youtube-auto-stage` | 每天 06:50 | 给周卡上还没私享版的片排 `youtube.staging.requested`（一次最多 4 条，每条每天最多一次） | 不上传（上传由原来的私享上传任务做，照旧过固定检查和纪录片匹配），不公开 |
| 本机挂纪录片窗口 | 仓库 skill `.claude/skills/youtube-documentary-link-window/` + 本机定时任务 | 每天 08:30、20:30 | 在 PM 的 Chrome 里取待挂清单 → YouTube 工作室只改「相关视频」→ 刷新读回 → 用 ME 管理接口记下 → 切回原频道、关掉自己开的标签 | 不公开、不改别的设置、不读密钥文件；Chrome 没开或扩展没连就停下 |

## 2. 消息长什么样（单客户）

```
社媒总管｜12-11 周五：今天要你做 2 件事
1. 审片：3 条等你审 → https://app.magicengine.com.au/dashboard/factory?client=<客户>
2. 点周卡：下一周（12-14～12-20）的周卡今天该点了 → https://app.magicengine.com.au/dashboard/clients/<客户>/daily-plan?tab=overview#approve-week

审片：3 条等你审（见上面）
周卡：下一周（12-14～12-20）还没点（见上面）
YouTube（周卡上 4 条）：
· 被拦下：「…」——对不上纪录片：片名里没有有纪录片的城市，YouTube 不传也不发；Facebook 照常
· 已传私享、纪录片挂好，等点公开：2 条——「…」「…」
· 还没传（每天早上自动补传，一次最多 4 条）：1 条——「…」
⚠️ 周卡现在是「到点自动公开」：你点周卡只放行 Facebook，YouTube 不跟着发，要另外点
自测：6 站通了 3 站，断在第 4 站「发布」；Facebook 授权快到期、Instagram 没连、YouTube 通、TikTok 没接
```

「要你做」只算三种：有片等审、周卡今天该点（或过了批卡日还没点）、私享版传好超过 14 小时还没挂上纪录片（本机窗口两次都没挂上 = 多半电脑没开或 Chrome 没连）。每件带直达链接（第三种没有网页可点，写明「开着电脑和 Chrome」）。

## 3. 开工十问

1. **IMPACT 哪一段？外环业务数？** Act（发布）+ Check（读回）。外环数：周卡上的片在 YouTube 真公开的条数（`youtube_publish_receipts` stage=public_step、status=published）。
2. **哪些确定、写成代码？哪些交给模型？** 全部确定、写成代码：等审条数、批卡日、片子状态都按库里的记录算；挂纪录片的那一集由 `matchDocumentary` 按片名定，ME 接口只收这一集。本机窗口里的 Claude 只负责照步骤点页面、读回，不做判断。
3. **对外动作和授权级？** 本刀没有对外公开动作。私享上传 = 频道上多一条只有自己看得见的视频，沿用 4101 已批的上传任务；挂纪录片 = 改私享视频的「相关视频」一栏。公开仍只认 PM 在周卡上点。关、发、花钱都没有。
4. **完成证据？** 自动补传：`cron_run_logs`（job youtube-auto-stage）summary 写排了哪几条、跳过哪几条和原因；上传本身的回执照旧在 `youtube_publish_receipts`。挂纪录片：读回文字记在私享上传那条回执的 `detail.long_video_link`（谁挂的、几点、哪一集、刷新后看到的文字）。总管消息：`cron_run_logs`（job social-line-selftest）summary 里 `steward` + `message` + `line_sent`。
5. **谁来验证？** 挂纪录片：窗口自己刷新读回 + ME 接口核对这一集是不是片名对上的那一集（对不上 422 拒收）+ 公开那一步的「已挂关联长视频」检查再核一次。总管消息：生产方是代码，验收方是 PM 本人读消息 + 台账夜巡按台账卡核。
6. **学到的东西写哪层？** 本刀不学习，不写记忆。
7. **考卷？** 社媒线六站考卷（`docs/specs/2026-12-06-social-line-six-station-exam.md`）第 4 站「发布」——YouTube 第一次 published 时第 4 站会通。消息格式的「考题」写在 `src/lib/social-steward/__tests__/message.test.ts`。
8. **PM 纠正落到哪？** 消息说法：改 `message.ts` 的固定句子并补测试。哪几种算「要你做」：同一文件 `clientTodos`。
9. **读不到时说什么？** 每块单独兜底，读不到就写「今天读不到…，不代表没有 / 不代表不用点 / 不代表没事」，不写成 0 条；一块读不到不连累别的块和自测那一行。自动补传读不到某个客户 → 回执记 unread、运行记录记失败，第二天早上再看。本机窗口 Chrome 没开 → 停下，第二天总管消息里那条会落进「超过 14 小时没挂上」。
10. **占 PM 多少注意力？** 每天 1 条消息（原来自测那一行并进来，不多一条）；每周批 1 张周卡（本来就要批）。没有新增 agent：总管是给现有 07:25 自测加了一块读数；挂纪录片是给现有「先传私享版 → 挂纪录片 → 点公开」流程补上按时执行的那一手。

## 4. 平台层级（跟班）

L1 平台能力（社媒支柱 · 发布环节的读数与提醒），不新增能力线、不新增表。共享代码里没有客户名、客户编号、频道号；哪个客户开 YouTube = 它绑没绑频道（`clients.youtube_channel_id`），纪录片清单 = 客户配置 `factory_config.documentary_links`，批卡日 = 客户配置 `publishing_calendar_config.weekly_pack`。本机定时任务的提示词里才写具体客户（只给 CTS 挂 CTS 自己的纪录片），不进仓库。

## 5. 已知限制

- 正式环境周卡是「到点自动公开」模式（`WEEKLY_PACK_REEL_SCHEDULED_PUBLIC=true`）：点周卡只授权 Facebook 到点发，YouTube 到点时只写一条 `scheduled_no_click` 回执，不跟着发。要不要让 YouTube 跟着周卡走是规则改动，等 PM 拍板，不在本刀里改。总管消息里照实写出这一点。
- YouTube 上传额度：默认一个项目每天约 6 条，自动补传一次最多排 4 条，剩下的第二天再排。
- 本机窗口依赖 PM 的电脑开着、Chrome 开着且扩展连着；做不到时不绕路，靠第二天的总管消息提醒。
