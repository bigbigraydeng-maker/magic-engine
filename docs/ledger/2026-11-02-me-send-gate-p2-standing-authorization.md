---
id: 2026-11-02-me-send-gate-p2-standing-authorization
title: PM 同意触发型邮件用「常设授权」：一类信 + 发给谁 + 每天上限 + 有效期，任一项变了自动作废；真发之前先影子运行
status: expired
owner: agent
decided_on: 2026-11-02
source: session:33ebcd0b
verify_by: 2026-11-20
verify_how: 看第二步 P2-1b 的改动单是否已合并，且它的测试覆盖了这条决定在代码里的落点：授权判定的各原因（已撤销 / 只有提案 / 未武装 / 已过期 / 关口版本变了 / 模板变了）、没有有效授权就不发、影子运行不调发信接口、撤销下一封生效；建表迁移（P2-1a）已由 PM 亲手合并并应用。只写进设计稿不算落地；缺哪条就如实写缺哪条
done_on: 2026-11-02
done_ref: doc:docs/specs/2026-11-02-me-send-gate-p2-design-v0.md
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
PM 2026-11-02 在 33ebcd0b 窗口回「同意」（总设计 §0 / §4.5 的两个待定问题之一）。已写进第二步设计稿 v1，建表迁移按它落地。
授权只能由 PM 本人通过登录身份的接口写入；「状态字段 = 已授权」「别的窗口转述 PM 同意」都不算。
