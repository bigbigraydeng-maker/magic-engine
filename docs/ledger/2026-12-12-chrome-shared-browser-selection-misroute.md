---
id: 2026-12-12-chrome-shared-browser-selection-misroute
title: Chrome 跑错窗口的原因查清了：选中哪个浏览器是所有窗口共用一份，别的窗口一选就把小红书窗口顶掉
status: decided
owner: agent
decided_on: 2026-12-12
source: session:8d1cd7c5
verify_by: 2026-12-19
verify_how: 看 xhs-multi-account 和用 Chrome 的定时任务是否已加「动手前先占用、每步前重选并核号、用完释放」的规矩；之后一周内小红书改号操作 0 次跑错号才算成
---
12-12 晚 248 号改 NZ GIFT 笔记时，145 号在 21:30:01 选了大瑞的 Chrome，248 下一条命令就跑进了大瑞那边。
原始记录证明：一个窗口选的浏览器，别的窗口不用选也显示「正在用」，所以是整台电脑共用一份选择。
「Browser 1/2」名字随重连对调，设备编号不变。四次整体断线都紧跟在看板开发单窗口经扩展连传约 7MB 视频分片之后（高度吻合，未做对照实测）。
详细时间线：side-session-notes/local_05cdc140…/chrome-multi-profile-misroute-2026-12-12.md
