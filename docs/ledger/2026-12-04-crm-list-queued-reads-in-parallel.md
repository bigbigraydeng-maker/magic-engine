---
id: 2026-12-04-crm-list-queued-reads-in-parallel
title: CRM 两个客人名单把排队读的几处改成同时读，上线后要量是否真的变快
status: done
owner: agent
decided_on: 2026-12-04
source: session:d12cc804
verify_by: 2026-12-09
verify_how: 先确认改动单已合并且 crazycontent 已上线（没上线记判不了）；再算上线后两个名单服务器耗时中位数，对照证据文件的 5.6 秒（今天先联系）和 3.6 秒（全部客人），两个都降至少 0.5 秒记 verified，否则记 failed；任一名单成功请求少于 20 次记判不了
done_on: 2026-12-04
done_ref: commit:e0122c797
last_checked: 2026-12-11
check_note: 判不了：提交 e0122c797 已在主干；判据要上线后名单请求耗时中位数（网站请求日志），夜巡可用的取数方式拿不到
---
PM 2026-12-04 回「先改排队读取」，只做这一刀；原第三步（没变就不重读）量完上线结果再决定。
改前线上耗时与改后本机对比见 docs/ledger/evidence/2026-11-16-crm-list-read-shadow-compare--2026-12-04.md。
没动的排队读取：今天先联系里对话记录仍分页顺序读。
