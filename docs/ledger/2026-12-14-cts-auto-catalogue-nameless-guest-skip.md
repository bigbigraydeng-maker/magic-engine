---
id: 2026-12-14-cts-auto-catalogue-nameless-guest-skip
title: 自动目录信遇到没名字的客人只跳过这一位，不再停掉整轮
status: decided
owner: agent
decided_on: 2026-12-14
source: session:96dc6edf
verify_by: 2026-12-15
verify_how: 12-15 上午只读查 cron_run_logs 里 crm-auto-catalogue 合并上线后的各轮：有选中客人的那一轮 stoppedBy 不是 catalogue_render_failed；没名字的那位记成 refused、原因 guest_name_missing，排在他后面的客人是 sent 而不是 not_tried。
---
12-14 早 8:20 那轮选中 25 位，第 5 位没有可用的名字，信的称呼填不出来；这封被拦是对的，但整轮因此停下，后面 20 位没发。
- 改法：只缺客人名字时，记成「这位客人的问题」（guest_name_missing），跳过他继续发；模板本身缺别的内容或没过文字检查，仍然整轮停。
- 没名字的客人不会收到自动目录信，留在员工名单上；手动点「发目录」时会提示先补名字。
- 只读复核：用生产数据重建这位客人的信，缺的只有名字一项；同批另一位能正常生成。
- 搬新版时带走：「单个客人的资料问题不停整批、发信通道或模板问题才停」这条分法。
