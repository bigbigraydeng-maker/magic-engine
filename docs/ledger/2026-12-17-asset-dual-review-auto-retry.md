---
id: 2026-12-17-asset-dual-review-auto-retry
title: 仅素材片三关没过的，系统每 6 小时自动重审，不再等员工去点按钮
status: decided
owner: agent
decided_on: 2026-12-17
source: session:ca3e0d15
verify_by: 2026-12-19
verify_how: 看 factory-asset-dual-review-retry 的运行记录，12-18 起每 6 小时有一条且 ok；同时 4 张 3 月价格片补好官网出处后，下一轮应有 passed 大于 0
---
PM 12-17 要求：生产完的东西交独立审查，不再让 PM 去点「重跑三关」。重审只重跑官网事实和配乐两关，画面一关沿用旧结论，不另花模型费。
每张单最多自动试 4 次、每轮最多 10 张；试满的列在运行记录里。入池仍记「AI 审过」，不冒充真人批准。
真实数据试跑：4 张 3 月价格片画面和配乐已过，官网这关仍过不了，因为单子里没写引用官网哪一句；需出片方补出处。
