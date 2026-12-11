---
id: 2026-12-07-cron-run-logs-cleanup-indexed-purge
title: 运行记录清理改按 started_at 索引扫，避免噪声 SELECT 超时
status: done
owner: agent
decided_on: 2026-12-07
source: pr:4113
verify_by: 2026-12-08
verify_how: 合并部署后看 cron-run-logs-cleanup 16:50 UTC 的 summary：无 statement timeout，purged_noise 有数或 stopped_early 带游标推进；12-06 起表未再只涨不删
done_on: 2026-12-07
done_ref: pr:4113
---
12-01/05/06 清理任务又超时：噪声阶段 PostgREST 在 status/summary/error 上过滤，用不上 started_at 索引，13 万行上易 statement timeout；收尾 exact count 也吃预算。
改法：只按 started_at(+id) 游标扫，规则在内存判；各 job 最新一行用 registry 一次性索引查并缓存；预算不够时跳过 exact remaining（remaining_skipped）。
保留 7 天噪声 / 180 天硬删规则不变；purged_expired 为 0 在 2026-07 数据未满 180 天时正常。
本机只跑 purge + 路由单测，未打生产 cron。
