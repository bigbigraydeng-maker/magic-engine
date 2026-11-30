# 证据 · 2026-10-11-crm-conversation-facts-pr1 · 2026-11-30
fetched_at: 2026-11-30T22:57:00+13:00
查了什么：事实表行数与归属、每小时任务回执、读取方、相关测试、改动单状态。
数字（带样本量、两边取数状态）：conversation_facts 全表 218 行，全部属于 NAL 且 status=ready（10-10 60 行、10-11 30 行、10-13 5 行、10-14 115 行、10-15 8 行），累计花费约 0.91 美元。cron_run_logs 带 conversationFacts 回执 881 次（10-10 起），其中 43 次写入大于 0，写入合计 213，失败合计 14。近 7 天 134 次写入 0、失败 0；抽看最近 4 次均 enabled=true、candidates=0，表内最新客户消息时间为 10-09。改动单 2440 已合并(10-10 UTC)。
名单不变：主干代码里引用 conversation_facts 表的只有 src/lib/crm/facts/io.ts；引用 crm/facts 模块的外部文件只有 src/lib/messenger/brief-cycle.ts（写入任务）。没有名单页或今天要联系的读取方。上线当时的人数前后对比没有历史快照，本条按代码结构判。
来源/命令：Supabase 只读 SQL（生产库）；gh pr view 2440；grep src；npx vitest run src/lib/tour-catalog src/lib/crm/facts src/app/dashboard/factory（54 文件 1145 条全过）。
结论：成，NAL 事实行已写入且超过几十行，失败占少数，只写不读成立。附注：10-15 之后没有新写入，原因是任务查不到待处理对话。
