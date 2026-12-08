---
id: 2026-12-08-ads-cts-frame-on-first-real-act
title: CTS 框改成「AI 自己做」后，卫青早报第一次真按框动手（或照实写明这次为什么一件没做）
status: decided
owner: agent
decided_on: 2026-12-08
source: session:c81525b1
verify_by: 2026-12-10
verify_how: 先查新代码上没上线：看 2026-12-09 新西兰 07:40 那次 cron_run_logs（job_name = ads-weiqing-head、trigger 是 cron、dry_run 是 false），步骤里没有 plan-act = 没上线，只盖章写原因。上线了再看四条：①summary.clients[0].act.blocked 为空（不再写「框还没开」）；②act.outcomes 里每一件在 action_runs 里都有对应行（triggered_by = agent、triggered_by_ref 以 ads-weiqing-head 开头），状态是 succeeded / already，或早报照实写了「还没出结果 / 没做成 / 出错」；outcomes 为空时早报写了每条建议为什么不做；③当天动的不超过 2 处、停的不超过 1 个，停完那个账户还有别的组在投；④动到的只有停组和减组预算，没有加钱、挪钱、新开、新人群、新素材。四条都对得上算成；有一条不对算不成，并当天告诉 PM
---
PM 2026-12-08 在 Claude 窗口 170 回「现在就开」：库里 CTS 框那一行（client_automation_policies，action_key = client_frame.ads）mode 从 require_approval 改成 auto_approve，policy_version 1 → 2，updated_by 记了原话；金额、不许碰清单没动。
代码是 PR 4131（只做停组、减组预算，经老版内核）；上一张卡 2026-12-08-ads-weiqing-head-acts-inside-frame 管「代码合进去、框关着时只提议」，框在第一次上线运行前就开了，所以上线后的运行改由这张卡验。
撤回：客户健康页「自动处理记录」里点「申请撤回」再点「批准撤回」，之后这一类动作改回要人批；Telegram 回「撤」目前收不到。要把框关回去 = 把这一行 mode 改回 require_approval（改生产库，PM 说一句就改）。
搬到新版要带走什么：见 docs/ledger/notes/2026-12-08-ads-weiqing-head-acts-inside-frame.md。
