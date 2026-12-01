---
id: 2026-12-01-tailor-made-fee-lines-crash
title: 定制行程填「另需自理的费用」整页崩溃已修
status: done
owner: agent
decided_on: 2026-12-01
source: session:60e54fba
verify_by: 2026-12-02
verify_how: 上线后打开 CTS 那份重庆加北京的草稿，费用两行能看到文字、能修改且页面不报错，右侧预览费用行不是空白；三条都满足算成
done_on: 2026-12-01
done_ref: commit:f40181f93
---
原因：AI 导入有时把可选费用存成整句文字，编辑器写入时抛错白屏，打印出来是空行。
修法：读出、AI 回写、渲染三处统一成「名目 + 金额」。查库时有若干草稿受影响，打开即自动修复，不批量改库。
