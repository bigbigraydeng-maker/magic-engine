# social-cadence — 社媒发布节奏 + 爆款拆解 + 学习（代码管理的流水线）

写入者：Mac Claude（claude/ 分支）。对外发布**只用登记表里写明授权依据的账号**；本流水线自己不发布任何东西。

## 一份登记表 = 唯一真相
`registry.json`：账号 × 平台 × 每天目标条数（`null`=PM 还没定，脚本不会替 PM 填）× 授权依据 × 负责任务 × 读数来源。改节奏/加账号只改这里。

## 每个账号的现行标准（出处在 registry.json 的 standard_source）
| 账号 | 标准 | 状态 |
|---|---|---|
| CTS 脸书 | Reel 每周 3 + 图文每周 3（Story 每天 3 条另由 story 核查任务管）；出处 docs/clients/cts/2026-11-05-cts-facebook-execution-plan-nov-dec.md，比 10-14 日历（Post 每天 2）新 | 已定；实际每天 4 条（08:00/12:30/16:00/19:30）对不上，原因未核 |
| CTS Instagram / YouTube | 没查到发布标准（文档只写出复用文件、不发布） | 没查到 |
| ChinaExpress 脸书 | 每天 6 条（1 图文+2 Reel+3 快拍），PM 2026-12-06 | 已定 |
| ChinaExpress TikTok / YouTube | 各每天 1 条（每日任务+队列规矩） | 已定 |
| 大瑞 YouTube | 每周 3 条（dari-platform-cut，PM 2026-12-15 回「定」，只限这份规范） | 已定，复盘日 2026-12-29 |
| 大瑞 TikTok | 没查到（playbook 无 TikTok 频率行） | 没查到 |
| 大瑞小红书 | 暂停到 2026-12-21 | 暂停 |

## 脚本 `cadence.py`
| 命令 | 做什么 |
|---|---|
| `validate` | 检查登记表（发布类账号必须写授权依据；draft_only 账号不能有发布目标；暂停账号要有日期） |
| `check` | 每个账号：目标 / 今天已发 / 日均 / 缺几条 / 存货够几天；读不到显示「未知」不是 0 |
| `board [--write] [--learning f.md]` | 把结果写进 ME 客户待办大屏条目 `cadence-gap`（周报结论写 `cadence-learning`），写前自动备份 |
| `render-tasks` / `sync-check [--apply]` | 从 `tasks/*.md` 生成并对比 `~/.claude/scheduled-tasks/<id>/SKILL.md`，发现被改动（drift）或缺失 |
| `install` | 复制到 `~/.claude/skills/social-cadence/`（全局，所有窗口可见） |

测试：`cd scripts/social-cadence && python3 -m unittest -q`

## 流水线（4 个新任务 + 复用的既有任务）
| 任务 | 时间（新西兰） | 输入 → 输出 | 失败怎么办 |
|---|---|---|---|
| social-cadence-facts-daily | 每天 8:20 | 老版库 CTS 发布记录、新版库 ChinaExpress/大瑞快照 → `~/.claude/social-cadence/facts/日期.json` | 读不到的项标缺不补 0；全失败写收件箱 |
| social-cadence-stock-daily | 每天 8:40 | facts + ChinaExpress 队列文件 → 大屏 `cadence-gap`、存货<3 天补货提醒 | facts 超 2 天没更新就标「数据没读到」并写收件箱 |
| social-viral-teardown-weekly | 每周一 10:00 | 自己近 14 天好作品 + 同行爆款（skill tiktok-account-teardown / xhs-account-teardown / dari-platform-cut）→ `learnings/周-账号.md` | 没读到写「没读到+原因」，Chrome 被占就只做不用浏览器的部分 |
| social-learning-writeback-weekly | 每周一 14:30 | learnings → `templates/<账号>-rules.md` + 大屏 `cadence-learning` | 写前备份，冲突规则保留两条不自己裁决 |
| 复用：chinaexpress-tiktok-youtube-daily | 每天 19:30 | 队列 → TikTok/YouTube 各发 1 条（既有授权） | 见该任务 |
| 复用：dari-channels-daily-data / dari-good-posts-weekly / daily-youtube-ads-learning | 既有 | 大瑞视频号数据、好作品表、每月广告学习 | 见各任务 |
| CTS 发布 | 服务器自动 | 老版 ME 自动发（12-11 常设授权） | 不在本机任务里 |
| 大瑞个人号发布 | Grok 开发布单 | 12-12 常设授权；本流水线不发布 | — |

## 红线
不新增授权；每条对外片必须带 logo、走视频工厂和独立审查；不花钱、不改广告；大瑞小红书 12-21 前不发；每天目标条数由 PM 定。

## Reuse Statement
复用：既有定时任务/技能（chinaexpress 发布、dari 数据与好作品、teardown 技能）、待办大屏的 routine 登记、台账。新增的只是本机运营层编排（登记表+核对脚本+4 个只读任务），不是 ME 平台能力，没有客户名写进共享运行时代码（客户差异全在 registry.json 配置里）。

## 阶段诊断（skill `social-stage-diagnosis`，2026-12-16 加）
`stages.json` = 平台共享的阶段规则（冷启动 / 找方向 / 放量 / 稳定守成 / 暂停 / 样本不足）；账号差异只进 `registry.json`（已定标准、授权）和 `~/.claude/social-cadence/profiles.json`（实测数字，null=未知）。`python3 cadence.py diagnose` 出每个账号的阶段、依据、未知项和建议；每天的核对任务把阶段写进大屏「发布节奏」，每周拆解任务按阶段决定拆什么。已定标准是底线，阶段数字只是建议，高于标准的部分要 PM 点头，不自动改发布量。
Tier gate（Inline）：阶段判定规则属平台共享的运营层配置，无客户名；客户差异只在 registry/profiles；不新增 ME 能力线，不 Build 新服务。
