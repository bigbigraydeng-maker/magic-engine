# CRM：电话打完，AI 自动起草答应客人的那封信（第①单）v1

- 日期：2026-12-08　作者：76 号窗口（唯一写入者）
- 来源：统筹窗口 12-08 派活；PM 12-08 在本窗口回「开工」「先做第一步」
- 风险级：A（对外信的起草进放行页；数据库加列；新 Inngest 函数）　§11：频率 高 / IMPACT 高 / 收入 高 → P0
- 不做：不自动发信（只起草，人放行）；不改「今天联系谁」分桶；不碰广告/社媒/SEO；不真调收费模型试跑

## 1. 现状（12-08 主干 80f83bf 实查）

- 起草器已有：`generateFirstEmailDraft`（`src/lib/crm/email-compose/ai-draft.ts`）读这位客人最近几通电话的分析要点 + 公司资料库起草，被驳回的分析不用，通话里说过别联系就不起草。现在只在有人点「起草」时跑。
- 放行页已有，并已挂在 CRM 顶栏「AI 写的信」下：发目录 / 第 7 天跟进 / 聊过没下文 / 自动发的信（`workspace-shell-v2.ts` 53–56 行）。统筹窗口说 LetterBoard 没挂菜单，实查已挂；本单不用再挂，只加一个新页签。
- 「聊过没下文」页的名单规则（`letter-list.ts`）专门排除最近有人工接触的客人——刚打完电话的客人正好被它排除，所以电话后的信不能塞进那一页，要自己一页、自己一套放行前复核。
- 通话分析：每 10 分钟（dispatcher 直跑）+ 每小时（Inngest 补扫）跑 `runCallAnalysis`，做完写 `telephony_calls.summary_status='done'`，分析在 `telephony_call_analyses`。
- AI 写的信都记在 `crm_ai_letters`（AI 原稿 / 最终稿 / 谁放行），`surface` 只许 drawer / letters_page / day7_page，没有「作废」字段。

## 2. 做法

### 2.1 什么时候起草（纯函数 `post-call/eligibility.ts`，可单测）
一通电话分析做完后，同时满足才起草：
1. 这个客户开了开关：`clients.leads_config.post_call_draft.enabled = true`（宽松读，缺/坏 = 关）。CTS 是第一个打开的客户，共享代码里不出现 CTS。
2. 这通电话**接通且客人开口了**（`customerSpoke = yes`，或沿用 `call-reach.ts` 判定 reached）；分析没被驳回。
3. 客人有邮箱；不是「别联系」（联系人标记 + 通话里说的）；没表态「不感兴趣」。「现在还没准备好」照样起草（那封信正好是给他留资料），但信里不催。
4. 通话里有**要发信的理由**：有 `next_step` 事实，或客人问过的问题（`inquiries` 里 questionSpeaker=customer）。都没有 = 不起草（打招呼式电话不出信）。
5. 不是已订团的人：`bookedStageKeys` 阶段 + 有效订单 + 同名/同邮箱/同电话撞上已订客人（`booked-identity.ts`，Peter/Pete Jordan 事故）。
6. 这通电话结束后没有人已经给他发过信（发信记录 + 人工邮件触点），也没有一封还没处理的电话后草稿。
7. 同一通电话只起草一次（按通话 id 去重，库里唯一约束兜底）。

### 2.2 怎么串起来（Inngest，事件名业务可读）
- `runCallAnalysis` 做完（status=done）时，发事件 **`crm.call.analysis_done`**（`id = post-call:<call uuid>`，Inngest 按 id 去重）。改动只是在两处调用方（Inngest 函数、dispatcher 直跑路由）拿到 done 后多发一个事件；分析管线本身不改。
- 新函数 **`crm-post-call-draft`**：收事件 → 读 → 判 2.1 → 起草（复用 `generateFirstEmailDraft`，不另写提示词）→ 过跟进信检查（`checkFollowUpLetter` 同一套：价格口径、链接白名单、字数）→ 写 `crm_ai_letters`（`surface='post_call'`，`source_call_id`，`drafted_by='system:post-call'`）。每步回执写在这一行 + 函数返回值（client id、call id、结果/跳过原因）。并发按 contact 限 1。
- 兜底：同一函数挂每小时一次的补扫（最近 24 小时分析完、开关开、还没有电话后草稿也没有跳过记录的通话），防事件丢。跳过原因写进 `crm_post_call_draft_skips`？——**不建表**：跳过只记在函数返回值和日志里，补扫靠「这通电话还没有草稿且仍符合条件」重判，判不过就继续不出（幂等）。
- 起草失败（AI 不可用、资料库读不到）= 不出草稿，记失败原因，下次补扫再试，最多 3 次（以 Inngest 重试计）。**不发信、没有任何外发副作用**，所以 fail-closed 只需要「出不了草稿就不出」。

### 2.3 放行页（新页签「电话后要发的信」）
- 顶栏「AI 写的信」下加第 5 个页签，路径 `/crm/post-call-letters`，复用 `LetterBoard` 组件。
- 列出：`surface='post_call'`、没放行、没作废、起草不超过 7 天的草稿。每封显示客人名、这通电话时间、电话里的要点（来自分析，原话引用）、AI 起草的信（可改）。
- 放行：新路由 `POST /crm/post-call-letters/release`，放行前当场重查：2.1 的 3、5、6 条（别联系、已订团/撞名、通话后已有人发过信）+ 跟进信检查重跑（含人改过的字）→ 走现有 `sendTemplateEmail → sendMailNew`（7 天 2 封、退订、收件人核对全在里面）→ `linkAiLetterForSend` 记谁放行、改没改。
- 作废：每封有「不发了」按钮，写 `discarded_at / discarded_by`。超过 7 天没处理的自动不再显示（不删）。

### 2.4 数据库（一个改动单，留给 Ray 亲手合）
`crm_ai_letters`：
- `surface` 允许值加 `post_call`；
- 加 `source_call_id uuid null references telephony_calls(id)`，`unique (source_call_id) where source_call_id is not null`；
- 加 `discarded_at timestamptz null`、`discarded_by text null`（11 月底那 67 封旧草稿以后也用它作废，本单只出名单不动）。
RLS 不变（表已是 service_role 模板，迁移里核一遍）。

## 3. PM / 员工会看到什么
员工打完电话，十几到二十几分钟内（等录音分析），「AI 写的信 → 电话后要发的信」里多一封信，写的是电话里答应发的东西。员工看一眼、可改、点「放行」从 info@ 发出，或点「不发了」。没人点就不发。

## 4. 当场试跑（PR 里写结果）
- 不调收费模型：起草器换成替身，跑一遍真库只读判定——最近 14 天 CTS 已分析的通话，逐条给出「会起草 / 跳过 + 原因」的计数表（只数个数，不打印客人名）。
- Inngest 函数用测试事件在本地跑通（替身起草器，写入用测试客户 / 回滚事务）。

## 5. 复用说明（Reuse Statement 草稿）
复用：起草器、跟进信检查、发信闸门全套、`booked-identity`、`call-reach`、`LetterBoard`、`crm_ai_letters` 记录。新增共享：电话后判定纯函数、一个 Inngest 函数、一页放行页。客户专属：只有 `leads_config.post_call_draft` 开关。共享代码不出现客户名/ID。

## 6. 还没排、要提醒 PM 的
完全没人打的新客人靠邮件继续跟（PM 12-08 要求提醒）——不在本单；第①单交付时正式提方案。
