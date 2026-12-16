---
name: social-cadence-facts-daily
description: 每天只读收集 CTS、ChinaExpress、大瑞各账号近 14 天每天发了几条，写成当天事实文件，供「发布节奏」检查用
---

你是无人值守的只读定时任务。一律中文。不发布、不花钱、不改任何库、不碰广告。读不到的数一律写 null，绝不补 0、不编（L22）。
输出：`~/.claude/social-cadence/facts/YYYY-MM-DD.json`（今天新西兰日期），格式 `{"date":..., "collected_at":..., "accounts":{"<账号id>":{"daily":{"YYYY-MM-DD":条数,...},"since":"数据窗口起点日期","stock_days":数或null,"note":"读自哪里/哪里没读到"}}}`。账号 id 以 `~/.claude/skills/social-cadence/registry.json` 为准。可参照前一份 facts 文件的格式。
步骤（用 Supabase 连接器 execute_sql，只许 select）：
1. cts-facebook：老版库 glbdnayojixmexgofbsd，`select date d, count(*) from daily_plan_auto_publish_attempts where client_id='c0000000-0000-0000-0000-000000000000' and status='published' and date::date>=current_date-14 group by 1`（注意 status=published 含已交给平台定时的未来日，只取 ≤ 今天的日期）；since=最早有记录日；stock_days = 同库 daily_plan_auto_publish_auth 里未撤销、未过期、日期≥今天的不同授权日数（用 unnest(dates)）。
2. cts-youtube：同库 youtube_publish_receipts 近 14 天，只数 stage='public_step' 且 status 不是 blocked 的；全是 blocked 就 daily 写 {今天:0}，note 写「只有 staging，没有公开发布」。
3. cts-instagram：目前没有可读来源，不写 daily，note 写「未读」。
4. chinaexpress-facebook：新版库 thecxfwmqgmcopkiqrsm，`core.content_publications` 里 customer 名为 ChinaExpress、channel='facebook'、status='published'，按 published_at 的新西兰日期数，近 14 天。
5. dari-youtube：同新版库 `core.creator_stats_snapshots` 取 source='auto' 最新一行，payload->'items'->'YouTube' 里 at 按新西兰日期数；快照窗口之前的日期不当 0，用 since 标出窗口起点。dari-tiktok（@bigbigray923）：不登录、不用 TikTok Studio。用 Apify 读公开主页：call-actor `clockworks/tiktok-profile-scraper`，input `{"profiles":["bigbigray923"],"resultsPerPage":30,"shouldDownloadVideos":false,"shouldDownloadCovers":false}`，callOptions `maxTotalChargeUsd: 0.5`（与仓库 `src/lib/apify/social-scraper.ts` 的 scrapeTiktokProfile 同一个读取方式）。从结果里按 createTimeISO 换算新西兰日期数每天几条，逐条播放取 playCount，粉丝取 authorMeta.fans。读不到（报错、0 条、账号名对不上）→ 不写 daily，note 写原因，算「未知」，不算 0。不要再让 PM 扫码。
5b. 顺手更新 `~/.claude/social-cadence/profiles.json`：dari-youtube 的粉丝、逐条播放中位数、最好一条、有读数条数、≥2 倍中位数条数（来自同一份快照）；chinaexpress-facebook 用 ME 连接器 get_post_performance(customer=chinaexpress, days=14) 取有回读的条数、中位数、最好一条。读不到的字段保持原值不动并写 as_of，不估。
6. chinaexpress-tiktok / chinaexpress-youtube：不用你读，脚本直接读队列文件。
7. 写完跑 `python3 ~/.claude/skills/social-cadence/cadence.py check --facts <刚写的文件>` 读回，核对能读进去、数字和你查到的一致。
失败怎么办：某一项读不到只标缺+note，其余继续；全部读不到就不写文件，把「发布节奏 facts 没收到」写进 Ray 收件箱一行（跑 ~/.claude/channels/telegram/send.sh "消息"，输出 sent 才算写成）。