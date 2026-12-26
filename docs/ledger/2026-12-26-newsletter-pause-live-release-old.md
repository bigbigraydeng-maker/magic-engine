---
id: 2026-12-26-newsletter-pause-live-release-old
title: 洽谈中暂停收群发信正式启用；以前别人打的旧标记里早没往来的 16 位也放回
status: done
owner: agent
decided_on: 2026-12-26
source: session:f36a1196
verify_by: 2026-12-27
verify_how: 只读查 cron_run_logs 里 mailchimp-conversation-pause 最近的回执：dry_run 为 false、没有 failed，released 里有名单上的 16 位（期间又来信的除外，写明），且之后已把 release_old 清空
done_on: 2026-12-27
done_ref: pr:4414
check_note: 功能在 pr:4398，核对收尾在 pr:4414；首次真实运行：暂停 47 位、摘旧标记 15 位、失败 0；另 1 位因以前说过不感兴趣按规则保留；release_old 已清空
---
PM 12-26 在卡片上选「启用，16 位旧标记也放回」。
代码 src/lib/mailchimp/conversation-pause.ts 的 release_old：只对点名的人、且没往来、没订位、没拒绝时才摘。
跑完要清空 release_old，不然会把以后人工重新打的标记也摘掉。
