---
id: 2026-10-05-seo-list-meta-bridge
title: 每周清单与自动改标题打通：系统改了页面标题并上线，清单里对应的任务自动记为"已执行"并带回执（MVP 闭环的"执行"环）
status: expired
owner: agent
decided_on: 2026-10-05
source: session:cdd5dbf9
verify_by: 2026-10-13
verify_how: 10/12（周一）每周清单第二次自动运行之后：①manual-cron-trial 的 seo-weekly-list 摘要里 verified_pass 大于 0，或者在 execution_items 里能找到状态 completed、steps_json.verify.reason 含"系统已自动改了这页的标题"的"点击率偏低 / 流量下滑"任务（前提是 10/5 周一那轮自动改标题改到了清单里的页面——没改到就等下一轮，不算失败）；②对应任务的回执能点到 seo_meta_log 的 PR 链接；③被撤回的改动不会让任务变成已执行
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
为什么：清单告诉人"这页点击率偏低"，而每周一的自动改标题流程会按同类页面（谷歌 4–20 名）自己改标题，两边之前互不知道，清单里的任务会一直挂着直到过期。现在核对类型 `page_changed` 接受两种证据：①seo_meta_log 里有这页创建任务之后、渠道为 pr、没被撤回的改动；②沿用旧的"正文变长 ≥100 字"。只证明"改了"，效果仍由排名采样（10/23 起）验收，不做点击归因。
范围：只改清单模块（核对、读 seo_meta_log、两类任务建任务时的核对类型）；不改自动改标题流程本身，不写网站。读 seo_meta_log 失败时只关闭这条捷径，不影响运行。
最早的第一次真闭环：10/12（周一）清单第二次运行；改了页面的任务才会被记为已执行。
