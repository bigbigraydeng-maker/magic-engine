---
id: 2026-12-17-new-me-fde-live-academy-staff
title: 新版 ME 的 FDE 权限已上线；Simon、Mia、Cari 三人开成 FDE，只负责 Magic Academy
status: verified
owner: agent
decided_on: 2026-12-17
source: session:1366953e
done_on: 2026-12-17
done_ref: pr:4317
verify_by: 2026-12-24
verify_how: 只读查新版 ME 正式库：三人的账号都是 member 角色、fde_assignments 里各只有 Magic Academy 一行；三人中至少一人已完成邮箱验证（email_verified_at 有值）说明真登录过。三项都对算成；三人一周内都没登录过算「未用」，要问 PM 是否已把密码转给他们
last_checked: 2026-12-24
check_note: 三人都是 member、各只有 Magic Academy 一行、邮箱都已验证
verified_ref: doc:docs/ledger/evidence/2026-12-17-new-me-fde-live-academy-staff--2026-12-24.md
---
PM 12-17 回「上线」，并要求「分配 Simon，Mia 和 Cari 三名新员工作为 Magic Academy 这个客户的 FDE」。
上线：只带了改动单 magic-engine-dev/magic-engine-platform 第 254 号一个提交（d34dc20），手动部署成功，正式库新表已建（版本 0174）。
开号：三人用公司邮箱开号，初始密码只存在 PM 电脑的私密文件里，没发任何邀请或邮件；首次登录会往本人邮箱发验证码。每个账号有一条审计记录（via agent-sql，因为后台按钮要管理员登录，照按钮同样的写法写库）。
线上实测（测试账号）：密码登录成功；只看到 Magic Academy；换成别家客户编号和随机编号都被拒（403）；后台全客户页面一律被拒。测试账号待 PM 确认后删除。
