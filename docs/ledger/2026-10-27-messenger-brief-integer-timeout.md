---
id: 2026-10-27-messenger-brief-integer-timeout
title: 每小时客户简报不再因为等待时间带小数而整轮失败
status: expired
owner: agent
decided_on: 2026-10-27
source: session:bc-858810c3-f38e-51a6-be67-08d90241fb7e
verify_by: 2026-10-28
verify_how: 这张卡对应的改动合并并部署之后，看下一次每小时简报任务的运行记录。不能再出现「delay 不是整数」；AI 正常时应有写出的卡。还没合并部署就只盖章，不要判失败。
done_on: 2026-10-27
done_ref: commit:5293b2efc988e72e7d29d9ef416fcc74c284ac3b
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
每小时简报从今天凌晨起每条都失败，一张卡都没写出来。原因是把 20 秒分给三家 AI 时除出了小数，系统不接受小数的等待时间，直接报错。
已经改成等待时间先收成整数再交给系统。单测用线上那个小数复现过。
没做的：没有改线上配置，也没有手动跑线上简报（那会往客户对话里写卡）。合并部署后看下一轮运行记录。
