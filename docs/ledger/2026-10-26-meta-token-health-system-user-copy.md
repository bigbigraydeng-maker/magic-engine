---
id: 2026-10-26-meta-token-health-system-user-copy
title: 今日待办不再教人用个人账号重做 Meta 钥匙
status: expired
owner: agent
decided_on: 2026-10-26
source: pr:3145
verify_by: 2026-11-02
verify_how: 本跟进 PR 合进主干后，下一次今日待办若出现客户钥匙作废，说明里要有合作伙伴共享和分配给系统用户，且没有个人账号生成钥匙的步骤
done_on: 2026-10-26
done_ref: pr:3152
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
Ray 2026-10-26 决定保留 #3145，并先把健康检查待办改成 #3092 的系统用户方向。
客户在自己的商务管理平台把广告账户和主页共享给 Magic Engine；共享之后还要由管理员把资产分配给系统用户。
管理员链接上的企业编号从环境变量读。还没配时链接不带编号，需要 Ray 自己去配，本卡不写编号。
公共钥匙那条说明不动。判定钥匙死活的规则不动。
ME Facebook 复核后补了权限、Instagram、线索访问权限，以及死钥匙要清掉或换掉后第二天待办才消失。选钥匙顺序没改。
