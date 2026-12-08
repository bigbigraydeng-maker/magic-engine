---
id: 2026-12-08-academy-skill-download-page-live
title: Academy「Skill 下载」页已上线，「小红书账号拆解」压缩包已传上去，学员可以下载
status: done
owner: pm
decided_on: 2026-12-08
source: session:6310fdee
verify_by: 2026-12-10
verify_how: 线上只读查 stored_files 里 kind='skill' 的文件，大小 3235792 字节且分块齐全，才算学员能下载；查不到就提醒 PM 到后台「Skill 下载」页上传
done_on: 2026-12-08
done_ref: doc:docs/ledger/2026-12-08-academy-skill-download-page-live.md
---

- PM 12-08 在「小红书爆款笔记结构 Skill」窗口亲口回「上线」（已在该窗口原始记录核到）。
- 上线内容：公开页 /skills、/skills/xhs-account-teardown，只放介绍和示例图；学员中心 /me#skills 可下载，只有已确认的学员能下；后台新增「Skill 下载」页用来上传压缩包。
- 部署的代码是 e0cff5f 加 Skill 页这一个改动（release/skills-only 分支，线上版本 d9793462）。新考题（4be63b1 / bbe9d2a）还没获准上线，这次故意没带上。谷歌统计 GTM-WBRV45WX 还在。
- 线上已核：两个页面都能打开（200），没登录点下载会跳到登录页（303），后台不带密码打开会被拦（401）。
- 压缩包：我先想用 Chrome 替 PM 上传，被系统拦下。PM 后来回「你自己来执行」，我改成用部署工具直接写进线上数据库（54 块，共 3,235,792 字节）。写完从线上读回来拼起来，跟原文件逐字节相同；没登录的人点下载仍然跳到登录页（303）。还没用真学员账号在线上下载过一次，到期由夜巡复核。
- 通知学员的邮件 PM 已取消（原话「那就不需要发了，太麻烦了」）。草稿留在 hello@，不发。
