---
name: me-ads-frame-launch
description: 框内广告全自动开投（老版 ME，现在只开 CTS）的三个 agent 怎么跑、怎么查、怎么停：起草 agent（专用钥匙只能建全新暂停草稿）→ 开投前审核 agent（PASS 才自动开投）→ 数据 agent（第 1/3/7 天抓数），以及 PM 回「撤」怎么停。触发词：框内开投、自动开投、审核 agent、开投回执、撤、frame launch、frame-agent。只说明流程与核对方法；加钱、改框、改审核配置仍要 PM 本人。
---

# 框内广告全自动开投（老版 ME）

PM 2026-12-10 23:58 NZDT 回「直接投」：审核 agent 过了就自动开投花钱（每月框内），AI 也能自己起草广告。
设计：`docs/specs/2026-12-11-ads-frame-auto-launch-v0.md`；台账：`docs/ledger/2026-12-11-cts-ads-frame-auto-launch.md`。

## 三个 agent，一条线

| agent | 在哪跑 | 干什么 | 回执（flywheel_actions.action_type） |
|---|---|---|---|
| 起草 agent | 调 `POST /api/frame-agent/clients/<id>/drafts`，钥匙 scope 恰好 `ads:frame-launch` | 交一份全新单组草稿 `{ draft, dry_run? }`，老版 ME 按客户框建成**暂停** | `ads.paused_draft_hold`（origin=frame_agent） |
| 审核 agent | Inngest `cloud-ads-frame-review-launch`（事件 `ads.frame_draft.built`） | 逐项审，PASS 才走开投卡 → 原有开投执行；FAIL/读不到不开投；都推一行 Telegram | `ads.frame_review_receipt` + `ads.frame_launch_receipt` |
| 数据 agent | Inngest `cloud-ads-frame-launch-readout`（事件 `ads.frame_launch.live`） | 第 1/3/7 天读花费、按广告组自己的结果种类数结果、算每个结果成本 | `ads.frame_launch_readout` |
| 撤回巡看 | PM 电脑本机定时任务跑 `node scripts/ads/frame-revoke-watch.mjs --client <id>` | PM **回复开投那条 Telegram**「撤」→ 调撤回入口暂停那条 → Telegram 回结果 | `ads.frame_launch_revoke` |

## 审核项从哪来

客户配置一行：`client_automation_policies`，`action_key = client_frame.ads_review`，mode 必须 `auto_approve`，metadata 见设计稿。没有这行 / 读不到 / 不是 auto_approve = 一律不自动开投。客户事实只写在这行里，不写进代码。

## 怎么停

- 停一条：回复开投那条 Telegram「撤」。
- 全停自动开投：把这位客户 `client_frame.ads_review` 那行 mode 改成 `require_approval`（改生产数据，要 PM 本人点头）。草稿照样能建暂停，开投回到人点卡。

## 现状和已知缺口（2026-12-17 只读核）

- **从没开过**：老版 ME 框内回执（`ads.frame_*`）0 条；没有任何定时任务在调起草入口。客户框和审核配置两行都是 `auto_approve`。
- **通知走哪**：服务器用主机器人（和 PM 电脑上收信程序是同一个机器人）发一行 Telegram 给 PM。PM 12-11 起其他主动消息改进收件箱，这一条还走 Telegram，因为「撤」靠回复它。撤成没撤成的回话用 `send.sh`，现在写进 Ray 收件箱，不回 Telegram。
- **撤回巡看**：launchd `com.magicengine.frame-revoke-watch` 每 120 秒跑一次，12-17 日志在走、无报错；依赖 PM 的 Mac 开着、收信程序在跑。专用钥匙 2027-03-09 过期（台账卡 `2026-12-11-cts-frame-agent-key-renew`）。
- **审核补了一项**（改动单 4303）：每条素材必须是 PM 已批入素材池、推广期内的视频；只有图片、池子读不到都不开投。
- **还没查的**：账户付款状态、追踪体检页面项、「卍」纹样（不在客户画面规则里）、客人正脸片只许主页自然发布。加进客户画面规则要改生产数据，先问 PM。
- 和六步流程的对照见 `me-ads-launch-flow`「框内自动开投和六步的关系」。

## 核对一条有没有按规矩走

1. `ads.frame_review_receipt`：verdict、每项 checks、producer ≠ reviewer、dryRun=false。
2. `ads.frame_launch_receipt`：outcome=live 才算开了；held / blocked_* 都没花钱。
3. 开投卡批准人 = 「客户框常设授权」，spend 回执 basis = `frame_review_pass` 且带 review_receipt_id。
4. Meta 里读回：开了的是 ACTIVE；没开的仍 PAUSED。

## 不许

- 不用 Meta MCP 写工具建、开、停广告，一律走老版 ME 这条线。
- 不为了让一条过审去改审核配置；要改配置先问 PM。
- 试跑（dry_run）回执不能拿来开投。
