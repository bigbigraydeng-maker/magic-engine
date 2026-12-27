---
id: 2026-12-14-facebook-error-but-public-readback
title: 转公开时 Facebook 报错，要先回读再记账：已公开就按已公开收尾，读不到就说「结果不明」，不许说「仍是草稿」
status: done
owner: agent
decided_on: 2026-12-14
source: session:2567514d
verify_by: 2026-12-21
verify_how: 查流量记录（action_type=factory_reel_publish）里上线后新出的每一条：①有 recovered_from_error 的，video_state 必须是 PUBLISHED、首评编号有值，再未登录打开那条看是公开的。②授权状态是 failed 的，未登录打开必须真的看不到。到期前一次报错都没遇到，就记「还没遇到过真报错」，不算验过，改期再看。
done_on: 2026-12-14
done_ref: pr:4255
check_note: 2026-12-27 读 flywheel_actions（factory_reel_publish）：共 77 条，12-14 之后 19 条，最近一条 12-20，含 recovered_from_error 的 0 条；还没遇到过真报错，不算验过，继续等
last_checked: 2026-12-27
---
起因：12-14 18:02 工单 29154c26 在 Facebook 已公开，Meta 却回了 500（is_transient），系统一律当失败：首评没发、记录仍是草稿。
按 §11：频率 低（第一次见）/ IMPACT 高（给错信号）/ 收入 中 → P2。
当晚那一条的记录另行补救，要 PM 本人的话才动生产库，本卡不含。
没做（后续）：确认仍是草稿的临时报错，眼下仍要人重批，可以改成下一个整点自动再试；讲课片那条发布路径（lecture-publish）报错后不回读，重点一次会自己对上。
