---
id: 2026-10-28-crm-new-lead-stage-and-email-followup
title: CRM 阶段两处补丁：表单新线索建档即标「新线索」、同事回过邮件的新线索自动改为「已联系」
status: expired
owner: pm
decided_on: 2026-10-28
source: session:96dc6edf
verify_by: 2026-10-30
verify_how: 合并后等每小时那一轮跑完，打开 CTS 客人 Yvonne McDiarmid 的抽屉：阶段应是「已联系」、时间线里有一条「系统按已跟进判的」；再等一位新的 Facebook 或官网表单客人进来，列表里应直接显示「新线索」而不是「还没标」
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
问题：新建的表单线索要等每小时任务才补成「新线索」，期间显示「还没标」；系统自动填的「新线索」之后不会随同事回邮件而更新（Yvonne McDiarmid）。
修法：Facebook 表单、官网表单新建的人当下就标「新线索」；每小时那一轮把「系统放进新线索、之后有人发过邮件（群发和自动回执不算）或打通过电话」的人改成「已联系」，人手标过的不碰。
当场试跑：生产只读查询，合并后第一轮约会改 87 位 CTS 客人；真正写库尚未跑。
