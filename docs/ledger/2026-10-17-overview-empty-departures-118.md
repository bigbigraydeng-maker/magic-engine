---
id: 2026-10-17-overview-empty-departures-118
title: 付款总览补出没有订单的未来出发日（如 Natural China 3/26），订单显示 0
status: expired
owner: agent
decided_on: 2026-10-17
source: pr:2764
verify_by: 2026-10-20
verify_how: 合并上线后打开 CTS 收款进度页，应看到 Natural China 2027-03-26 一行，订单 0、人数 0、定金/尾款为「—」；Best of China 2027-03-11 仍是 9 单、15（另 1 单未填）
done_on: 2026-10-17
done_ref: pr:2764
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：空出发日测试过；生产库 Natural China 2027-03-26 出发日现为 cancelled、0 单，按代码只显示 open/limited，故该行现在本就不该出现；判据已过时，判不了
---
PM 10-17 指出付款总览缺 Natural China；统筹 18 号转述并确认判级 B、范围 12 个月、不加座位上限。
座位上限/剩座口径未定，留作后续事项（见 PR 正文）。
