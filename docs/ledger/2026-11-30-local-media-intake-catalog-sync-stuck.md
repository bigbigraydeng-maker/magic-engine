---
id: 2026-11-30-local-media-intake-catalog-sync-stuck
title: 本机素材入库任务从 10-16 起每 30 秒失败一次，素材目录没再更新（P3，PM 11-30 回「修」已修）
status: done
owner: agent
decided_on: 2026-11-30
source: session:96c91041
verify_by: 2026-12-07
verify_how: 修好后看本机日志 Library/Logs/Magic Engine/media-intake-local-error.log 不再新增「Intake scan failed」，且素材目录 inventory.json 修改时间晚于修复日、10-16 那 32 个文件出现在目录里
done_on: 2026-11-30
done_ref: pr:4007
---
根因：本机定时任务 com.magiclab.media-intake-local 跑的是一个从没合进主干的旧文件夹（magic-engine-media-storage）里的脚本。合并目录那步遇到 18 个文件的旧「未分类」记录和目录里已分类的记录对不上，直接报错，错误还被吞成一句「scan failed」。
影响：10-16 放进收件箱的 32 个文件没进目录；10-16 之后收件箱没再放新素材，所以没有别的影响。
修法（pr:4007）：把任务改成跑主干 scripts/media-library 的脚本；合并时跳过被已分类记录取代的旧未分类记录；把真实错误写进日志。旧文件夹还在用，11-30 没删；它的未提交文件已备份到本机 Archive/magic-engine-old-windows-2026-11-30。
按 §11：频率低 / IMPACT 低 / 收入低 → P3。
