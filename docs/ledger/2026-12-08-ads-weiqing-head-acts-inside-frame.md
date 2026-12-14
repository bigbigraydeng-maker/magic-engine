---
id: 2026-12-08-ads-weiqing-head-acts-inside-frame
title: 卫青主脑在客户框里自己动手（第一刀只做两种少花钱的事）——框开了「AI 自己做」时，花钱没结果的广告组停掉、成本连续偏高的组日预算减两成，一律经内核；加钱、挪钱、新素材、新受众照旧先问 PM；做了什么写进早报，撤回走健康页
status: done
owner: agent
decided_on: 2026-12-08
source: session:c81525b1
verify_by: 2026-12-11
verify_how: 先查改动单合没合、上没上线；没上线只盖章写原因。上线后看之后第一个新西兰 07:40 的 cron_run_logs（job_name = ads-weiqing-head，trigger 是 cron、dry_run 是 false）——①步骤里有 plan-act；②summary.clients[0].act 不为空：框还是「要人批」时 act.blocked 写「框还没开」、act.outcomes 为空、by_design 四项都是 true、action_runs 里没有 triggered_by_ref 以 ads-weiqing-head 开头的行；③当天早报原文里有建议时出现「（框还没开「框里的事 AI 自己做」，下面只是提议）」。三条都在算成。框改成自动之后的第一次真动手另开卡验，不在这张
done_on: 2026-12-08
done_ref: pr:4131
check_note: 12-09 07:40 起的运行是 cron、非演练、act 有值、action_runs 无记录；判据后两条因框已提前改自动而不适用，整卡判不了，真动手由卡 2026-12-08-ads-cts-frame-on-first-real-act 验
last_checked: 2026-12-11
---
代码：src/lib/ads-strategy/agents/weiqing-head/act*.ts（挑哪几件、读广告组现状、早报那一段）、src/lib/action-submission/ads-frame-act.ts（交给内核）、src/lib/kernel/autonomy-envelope.ts（客户框信封，只对 AI 提交的停组 / 减预算放宽「学习期读不到」这一条，±20%、72 小时、日上限、实验、撤回照旧）。
框放不放行由信封事实解析器在服务端读框那一行（client_automation_policies，action_key = client_frame.ads，mode = auto_approve 才算开），提交方改不了。
上线后什么都不会自己动：要等 PM 单独点头把框那一行改成自动（改生产库，另问）。2026-12-08 只读核对：库里只有一家有框，mode = require_approval。
护栏（复审后补齐）：一天最多动两处、最多停一个、停完至少留一个组在投——主脑挑的时候把 36 小时内自己交过的单（action_runs）算进去，同一天第二轮也管用；内核在碰平台之前按刚抓的整份快照再查一次「停完还有没有别的组在投」，没有或读不到就拒。巡察标了「只提醒、不自动停」的组不停；框里「不许碰」写到的组不动。交了但结果没核实时，早报不说「没动任何广告」，指去健康页「自动处理记录」。
已知交互：本机脸书巡检 10 点也可能减同一个组；内核按平台上次改动时间卡 72 小时，主脑这边会被拦并照实写进早报，反过来巡检走人工按钮不受这条限制。搬到新版要带走什么（PM 12-08 要求，每步更新）见 docs/ledger/notes/2026-12-08-ads-weiqing-head-acts-inside-frame.md。
