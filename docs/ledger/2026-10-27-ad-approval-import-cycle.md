---
id: 2026-10-27-ad-approval-import-cycle
title: 广告审批接口的构建被两份草稿文件互相引用卡住，已经解开
status: expired
owner: agent
decided_on: 2026-10-27
source: pr:3257
verify_by: 2026-11-03
verify_how: 这条修复的构建检查通过，部署不再在收集页面数据时停在广告审批接口。
done_on: 2026-10-27
done_ref: pr:3278
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
广告草稿和它的扩展检查互相引用。扩展文件一加载就去读还没赋上值的按钮常量，生产构建因此中断。
草稿文件不再直接引用扩展文件，改由扩展文件加载完自己登记检查。
校验结果、审批、预算和是否去写广告都没有改。
