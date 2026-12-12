---
id: 2026-10-20-oztop-wp-app-password-rotate
title: Oztop 官网应用密码在一个窗口的输出里露过一次，建议换新，并给本机配置那一行加引号
status: expired
owner: pm
decided_on: 2026-10-20
source: session:ec90bb17
verify_by: 2026-10-23
verify_how: Oztop 官网管理后台里旧的应用密码已撤销、换了新的并更新到本机配置；本机主目录配置文件里那一行已加引号，用命令行读取不再报语法错
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：PM 12-10 Oztop 已不是客户，这张卡不再做；剩下要 PM 拍板的事并到 2026-12-10-oztop-offboarding-stop-all
---
122 号窗口读本机配置文件时，那一行含没加引号的特殊字符，命令行报错并把整行打印到了自己的窗口输出（只在本机会话里，已从它保存的日志中删除）。风险低，但密码建议方便时换掉。
怎么做：登录 Oztop 官网管理后台 → 用户 → 个人资料 → 应用密码，撤销旧的、新建一个，再把新值写进本机配置并加上引号。
