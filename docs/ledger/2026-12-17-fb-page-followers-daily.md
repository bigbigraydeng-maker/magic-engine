---
id: 2026-12-17-fb-page-followers-daily
title: 每天给 Facebook 主页记一行粉丝数（social.fb.followers），搭在每天 17:00 的主页同步上，只读
status: decided
owner: agent
decided_on: 2026-12-17
source: session:2567514d
verify_by: 2026-12-18
verify_how: ①读老版 ME 库 flywheel_metrics，metric_key 等于 social.fb.followers，12-17 17:00 以后要有一行，source_ref 带 field 为 followers_count，数是正整数。②同一轮 social.fb.posts_7d 等 6 项照常都有，cron_run_logs 里 social-engagement-pullback 那次是 completed。③要是没有这一行，看那次运行记录里 page_metrics 结果的 followers_error，原文里不许有钥匙。
---
起因：12-17 起社媒互动试验要两周，01-05 拿粉丝数比，系统以前从没记过粉丝数（库里实查只有 6 项 social.fb，没有粉丝）。
做法：每天那次主页同步多问一次主页的 followers_count（Meta 官方 Page 文档 v27.0 列了这一项，不问 fan_count），读出整数才写，读不到不写、不当 0，也不影响其他 6 项。
没做到的：本机不碰主页钥匙，没法当场真读，第一行真数等线上 12-17 17:00 那次同步。试验卡 2026-12-17-cts-social-engagement-trial 在仓库里没找到，这里只按卡号提一下。
谁定的：169 号窗口按 B 级派的活，代码按 PM 12-10 常设授权。
