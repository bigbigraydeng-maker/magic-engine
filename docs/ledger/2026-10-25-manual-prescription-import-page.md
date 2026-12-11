---
id: 2026-10-25-manual-prescription-import-page
title: 贴入处方前先预览，批准和退回都要再确认
status: expired
owner: agent
decided_on: 2026-10-25
source: issue:3127
verify_by: 2026-10-27
verify_how: 合并部署后，在客户处方页贴入一份 JSON，先看到预览再保存；处方页能看见开方人和「人工执行」；点批准或要求修改之前都会再问一次。
done_on: 2026-10-25
done_ref: commit:6c6b9703db22ec294127dde054f83a6535ae4152
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：本机相关测试和类型检查已过。页面还没在登录后的浏览器里点过。
last_checked: 2026-12-11
---
贴入页只往手工处方接口提交，不带批准。人工动作显示「人工执行」。要求修改会标成已拒绝。
