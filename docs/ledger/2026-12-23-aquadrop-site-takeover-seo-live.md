---
id: 2026-12-23-aquadrop-site-takeover-seo-live
title: Aquadrop 官网改由 Claude 维护，首轮 SEO 修改和饮水机租用页已上线，四周后看效果
status: decided
owner: agent
decided_on: 2026-12-23
source: session:cddfbca9
verify_by: 2027-01-20
verify_how: 读新版 ME 里 Aquadrop 的谷歌搜索数据和 10 个关注词名次：/en/water-dispenser 有没有被谷歌展示；hbay water 有没有进前 30；英文首页展示比上线前多还是少。数据不够就写样本太小，不下结论
---
PM 12-23 让 Claude 接手网站，看过预览后回「上线」。代码在私有仓库 aquadrop-site，退回点是标记 live-2026-12-23-v56。
已读回：13 项修改都在线上，26 个页面和文件与代码一致，六项设置（含收款）发布前后相同，240 种下单组合金额不变。没测：真订单、真付款。
上线只用仓库里的 scripts/deploy.sh，普通发布命令会清掉收款设置。
待定：1 月 1 日后单次订单恢不恢复收配送费，网站不会自动变，等 PM 定。
