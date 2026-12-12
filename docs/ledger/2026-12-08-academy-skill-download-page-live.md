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
done_ref: doc:docs/ledger/notes/2026-12-08-academy-skill-download-page-live.md
last_checked: 2026-12-11
check_note: 判不了：公开页 /skills 能打开(200)；判据要查学院线上库里的文件分块，夜巡可用的取数方式够不到
---
PM 12-08 回「上线」：公开页 /skills 只放介绍，学员中心可下载，后台新增上传页（Academy 仓库 24aeff5）。
压缩包已写进线上并读回逐字节核对一致；还没用真学员账号下载过一次。
通知学员的邮件 PM 已取消，草稿留在 hello@ 不发。细节见 done_ref 笔记。
